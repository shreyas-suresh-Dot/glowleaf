import { NextResponse } from 'next/server';
import { authUrl, googleConfigured } from '../../../../lib/gmail.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!googleConfigured()) return NextResponse.json({ ok: false, error: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set on the server.' }, { status: 500 });
  const origin = new URL(req.url).origin;
  const state = crypto.randomUUID();
  const res = NextResponse.redirect(authUrl(origin, state));
  res.cookies.set('gl_oauth_state', state, { httpOnly: true, secure: origin.startsWith('https'), sameSite: 'lax', maxAge: 600, path: '/' });
  return res;
}
