// Live mode: real emails through Gmail. The engine stays a pure function of (roster, clock, replies);
// this file keeps the roster and the replies that really arrived, re-runs the engine, and sends
// only the emails that have not been sent yet.
import { randomUUID } from 'node:crypto';
import { parseRoster } from './parse.ts';
import { runCampaign, WINDOW_CLOSES_AT, BRAND_FROM } from './engine.ts';
import type { Email, ParsedRoster, RunResult } from './types.ts';
import { dbInsert, dbSelect, dbUpdate } from './db.ts';
import { fetchReplies, getAuth, sendMail } from './gmail.ts';

type StoredReply = { text: string; at: number; gmail_id: string };
type Row = {
  id: string; created_at: string; started_at: string; filename: string; status: 'active' | 'complete';
  roster: ParsedRoster; replies: Record<string, StoredReply[]>; sent: string[]; sent_ids: string[]; threads: Record<string, string>; lock_until: string | null; last_error: string | null;
};
export type LiveResult = RunResult & { live: { id: string; status: string; elapsed_hours: number; sent_count: number; last_error: string | null; gmail: string | null; time_scale: number } };

const timeScale = () => Number(process.env.LIVE_TIME_SCALE) > 0 ? Number(process.env.LIVE_TIME_SCALE) : 1;
const FROM_NAME = 'Glowleaf Partnerships';

function emailKeys(r: RunResult): { key: string; e: Email }[] {
  const out: { key: string; e: Email }[] = [];
  for (const t of r.threads) {
    t.emails.filter((e) => e.direction === 'out').forEach((e, i) => out.push({ key: `${t.invite_id}#${i}#${e.kind}`, e }));
  }
  for (const e of r.manager_emails) out.push({ key: `mgr#${e.kind}#${e.invite_id ?? '-'}#${e.to.toLowerCase()}`, e });
  return out;
}

async function deliver(row: Row, result: RunResult): Promise<string | null> {
  let lastError: string | null = null;
  for (const { key, e } of emailKeys(result)) {
    if (row.sent.includes(key)) continue;
    row.sent.push(key); // reserve first so a retry can never send twice
    await dbUpdate('campaigns', `id=eq.${row.id}`, { sent: row.sent });
    try {
      // Emails to a creator all share one subject and one Gmail thread; manager emails stay separate.
      const isCreatorMail = !key.startsWith('mgr#') && !!e.invite_id;
      const inviteSubject = isCreatorMail ? result.threads.find((t) => t.invite_id === e.invite_id)?.emails.find((m) => m.kind === 'invite')?.subject : undefined;
      const threadId = isCreatorMail ? row.threads?.[e.invite_id!] : undefined;
      const sentMsg = await sendMail({ to: e.to, subject: inviteSubject || e.subject, body: e.body, fromName: FROM_NAME, threadId });
      if (isCreatorMail && !threadId) { row.threads = { ...(row.threads || {}), [e.invite_id!]: sentMsg.threadId }; }
      // Remember our own message ids so mail we send to ourselves is never mistaken for a creator reply.
      row.sent_ids = [...(row.sent_ids || []), sentMsg.id];
      await dbUpdate('campaigns', `id=eq.${row.id}`, { sent_ids: row.sent_ids, threads: row.threads || {} });
    } catch (err: any) {
      row.sent = row.sent.filter((k) => k !== key);
      await dbUpdate('campaigns', `id=eq.${row.id}`, { sent: row.sent });
      lastError = err?.message || 'Send failed';
    }
  }
  return lastError;
}

function decorate(row: Row, result: RunResult, elapsed: number, gmail: string | null, err: string | null): LiveResult {
  return { ...result, live: { id: row.id, status: row.status, elapsed_hours: elapsed, sent_count: row.sent.length, last_error: err, gmail, time_scale: timeScale() } };
}

export async function startLive(buf: Buffer, filename: string, partial = false): Promise<LiveResult | RunResult> {
  const auth = await getAuth();
  if (!auth) throw new Error('Gmail is not connected. Click "Connect Gmail" first.');
  const roster = await parseRoster(buf, filename);
  if (!roster.ok && partial && roster.invitations.length > 0) roster.partial = true; // valid rows go ahead; the manager gets the problem list
  if (!roster.ok && !roster.partial) {
    // Bad file: tell the managers what is wrong; nothing goes to creators.
    const result = await runCampaign(roster, { clock: 0 });
    for (const e of result.manager_emails) {
      try { await sendMail({ to: e.to, subject: e.subject, body: e.body, fromName: FROM_NAME }); } catch { /* reported via the result below */ }
    }
    return result;
  }
  roster.invitations = roster.invitations.map((i) => ({ ...i, sheetReplies: [] })); // no simulated replies in live mode
  const row: Row = {
    id: randomUUID(), created_at: new Date().toISOString(), started_at: new Date().toISOString(), filename, status: 'active',
    roster, replies: {}, sent: [], sent_ids: [], threads: {}, lock_until: null, last_error: null,
  };
  await dbInsert('campaigns', row);
  return tick(row.id);
}

export async function tick(id: string): Promise<LiveResult> {
  const rows: Row[] = await dbSelect('campaigns', `id=eq.${id}&select=*`);
  let row = rows[0];
  if (!row) throw new Error('Campaign not found.');
  const auth = await getAuth();
  const gmail = auth?.email || null;
  const startedMs = new Date(row.started_at).getTime();
  const elapsedNow = () => ((Date.now() - startedMs) / 3_600_000) * timeScale();

  if (row.status === 'complete') {
    const finalResult = await runCampaign(row.roster, { clock: WINDOW_CLOSES_AT, replies: row.replies });
    return decorate(row, finalResult, WINDOW_CLOSES_AT, gmail, row.last_error);
  }

  // Claim a short lock so two pollers never send the same email twice.
  const now = new Date().toISOString();
  const lockUntil = new Date(Date.now() + 50_000).toISOString();
  const claimed = await dbUpdate('campaigns', `id=eq.${id}&or=(lock_until.is.null,lock_until.lt.${now})`, { lock_until: lockUntil });
  if (!claimed?.length) {
    const result = await runCampaign(row.roster, { clock: Math.min(WINDOW_CLOSES_AT, elapsedNow()), replies: row.replies });
    return decorate(row, result, elapsedNow(), gmail, row.last_error);
  }
  row = claimed[0];

  let error: string | null = null;
  try {
    // 1. Pull in real replies from the inbox.
    const byInvite = new Map(row.roster.invitations.map((i) => [i.invite_id.toLowerCase(), i]));
    const creators = new Map(row.roster.creators.map((c) => [c.creator_id, c]));
    const seen = new Set(Object.values(row.replies).flat().map((r) => r.gmail_id));
    for (const m of await fetchReplies(startedMs / 1000 - 60)) {
      if (seen.has(m.id) || (row.sent_ids || []).includes(m.id) || m.at < startedMs) continue;
      const tag = m.subject.match(/\[(INV-[^\]]+)\]/i)?.[1]?.toLowerCase();
      const inv = tag ? byInvite.get(tag) : undefined;
      const creator = inv ? creators.get(inv.creator_id) : undefined;
      if (!inv || !creator || creator.email.trim().toLowerCase() !== m.from) continue; // only the invited creator can answer
      const at = Math.min(WINDOW_CLOSES_AT, ((m.at - startedMs) / 3_600_000) * timeScale());
      (row.replies[inv.invite_id] ||= []).push({ text: m.text, at, gmail_id: m.id });
    }
    // 2. Re-run the deterministic engine and send whatever is new.
    const elapsed = elapsedNow();
    const result = await runCampaign(row.roster, { clock: Math.min(WINDOW_CLOSES_AT, elapsed), replies: row.replies });
    error = await deliver(row, result);
    if (result.stage === 'complete' && !error) row.status = 'complete';
    await dbUpdate('campaigns', `id=eq.${id}`, { replies: row.replies, status: row.status, last_error: error, lock_until: null });
    return decorate(row, result, Math.min(WINDOW_CLOSES_AT, elapsed), gmail, error);
  } catch (e: any) {
    error = e?.message || 'Unexpected error';
    await dbUpdate('campaigns', `id=eq.${id}`, { replies: row.replies, last_error: error, lock_until: null });
    const result = await runCampaign(row.roster, { clock: Math.min(WINDOW_CLOSES_AT, elapsedNow()), replies: row.replies });
    return decorate(row, result, elapsedNow(), gmail, error);
  }
}

export async function tickAll(): Promise<{ id: string; stage: string; error: string | null }[]> {
  const rows: { id: string }[] = await dbSelect('campaigns', 'status=eq.active&select=id');
  const out = [];
  for (const r of rows) {
    try { const res = await tick(r.id); out.push({ id: r.id, stage: res.stage, error: res.live.last_error }); }
    catch (e: any) { out.push({ id: r.id, stage: 'error', error: e?.message || 'failed' }); }
  }
  return out;
}

export { BRAND_FROM };
