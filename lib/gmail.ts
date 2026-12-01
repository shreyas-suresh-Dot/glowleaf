// Gmail API over plain fetch: send mail and read replies from the connected Google account.
import { dbSelect, dbUpsert } from './db.ts';

export const SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly', 'openid', 'email'];

export function googleConfigured(): boolean { return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET); }

export function redirectUri(origin: string): string {
  return process.env.GOOGLE_REDIRECT_URI || `${origin}/api/auth/callback`;
}

export function authUrl(origin: string, state: string): string {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || '', redirect_uri: redirectUri(origin), response_type: 'code',
    scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function exchangeCode(code: string, origin: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: process.env.GOOGLE_CLIENT_ID || '', client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      redirect_uri: redirectUri(origin), grant_type: 'authorization_code',
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description || j.error || 'Google rejected the sign-in.');
  return j as { access_token: string; refresh_token?: string; id_token?: string };
}

export function emailFromIdToken(idToken?: string): string {
  try { return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString()).email || ''; } catch { return ''; }
}

export async function saveAuth(email: string, refreshToken: string) {
  await dbUpsert('gmail_auth', { id: 1, email, refresh_token: refreshToken, updated_at: new Date().toISOString() });
}

export async function getAuth(): Promise<{ email: string; refresh_token: string } | null> {
  const rows = await dbSelect('gmail_auth', 'id=eq.1&select=email,refresh_token');
  return rows?.[0] || null;
}

let cached: { token: string; exp: number } | null = null;
async function accessToken(): Promise<string> {
  if (cached && cached.exp > Date.now() + 30_000) return cached.token;
  const auth = await getAuth();
  if (!auth) throw new Error('Gmail is not connected. Click "Connect Gmail" first.');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || '', client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      refresh_token: auth.refresh_token, grant_type: 'refresh_token',
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Gmail login expired or was revoked (${j.error || res.status}). Click "Connect Gmail" again.`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000 };
  return cached.token;
}

const b64u = (s: string | Buffer) => Buffer.from(s).toString('base64url');
const encSubject = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

// The RFC Message-ID of the newest message in a thread, so the next email can reply to it.
export async function lastMessageId(threadId: string): Promise<string | null> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${threadId}?format=metadata&metadataHeaders=Message-ID`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (!res.ok) return null;
  const j = await res.json();
  const last = (j.messages || []).slice(-1)[0];
  return header(last || {}, 'Message-ID') || null;
}

export async function sendMail(opts: { to: string; subject: string; body: string; fromName?: string; threadId?: string }) {
  const auth = await getAuth();
  const from = opts.fromName && auth ? `${opts.fromName.replace(/[<>"\r\n]/g, '')} <${auth.email}>` : auth?.email || '';
  const inReplyTo = opts.threadId ? await lastMessageId(opts.threadId) : null;
  const lines = [
    `From: ${from}`, `To: ${opts.to.replace(/[\r\n]/g, '')}`, `Subject: ${encSubject(opts.subject.replace(/[\r\n]/g, ' '))}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64',
    '', Buffer.from(opts.body).toString('base64'),
  ];
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST', headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64u(lines.join('\r\n')), ...(opts.threadId ? { threadId: opts.threadId } : {}) }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Gmail could not send to ${opts.to}: ${j.error?.message || res.status}`);
  return j as { id: string; threadId: string };
}

export type Inbound = { id: string; threadId: string; from: string; subject: string; text: string; at: number };

function header(msg: any, name: string): string {
  return (msg.payload?.headers || []).find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
}
function findPart(part: any, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data) return Buffer.from(part.body.data, 'base64url').toString('utf8');
  for (const p of part.parts || []) { const r = findPart(p, mime); if (r) return r; }
  return null;
}
// Keep only what the creator wrote, dropping quoted history.
export function stripQuoted(t: string): string {
  // Gmail wraps the "On <date>, <name> wrote:" header across lines, so cut it as one block.
  const cut = t.replace(/\r/g, '').split(/\n\s*On [^\n]{0,200}(?:\n[^\n]{0,200})?\s*wrote:/i)[0].split(/\n\s*-{2,}\s*Original Message/i)[0];
  return cut.split('\n').filter((l) => !/^\s*>/.test(l)).join('\n').trim();
}

export async function fetchReplies(afterEpochSec: number): Promise<Inbound[]> {
  const tok = await accessToken();
  const q = encodeURIComponent(`in:inbox after:${Math.floor(afterEpochSec)} subject:INV-`);
  const list = await (await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=100`, { headers: { Authorization: `Bearer ${tok}` } })).json();
  const out: Inbound[] = [];
  for (const m of list.messages || []) {
    const msg = await (await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`, { headers: { Authorization: `Bearer ${tok}` } })).json();
    let text = findPart(msg.payload, 'text/plain');
    if (!text) { const html = findPart(msg.payload, 'text/html'); text = html ? html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ') : msg.snippet || ''; }
    const fromRaw = header(msg, 'From');
    const addr = (fromRaw.match(/<([^>]+)>/)?.[1] || fromRaw).trim().toLowerCase();
    out.push({ id: msg.id, threadId: msg.threadId, from: addr, subject: header(msg, 'Subject'), text: stripQuoted(text), at: Number(msg.internalDate) || Date.now() });
  }
  return out.sort((a, b) => a.at - b.at);
}
