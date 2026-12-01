import { NextResponse } from 'next/server';
import { emailFromIdToken, exchangeCode, saveAuth } from '../../../../lib/gmail.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const u = new URL(req.url);
  const back = (q: string) => NextResponse.redirect(`${u.origin}/?${q}`);
  const cookie = (req.headers.get('cookie') || '').match(/gl_oauth_state=([^;]+)/)?.[1];
  if (u.searchParams.get('error')) return back('gmail=denied');
  if (!cookie || cookie !== u.searchParams.get('state')) return back('gmail=badstate');
  try {
    const tokens = await exchangeCode(u.searchParams.get('code') || '', u.origin);
    if (!tokens.refresh_token) return back('gmail=norefresh');
    await saveAuth(emailFromIdToken(tokens.id_token), tokens.refresh_token);
    const res = back('gmail=connected');
    res.cookies.delete('gl_oauth_state');
    return res;
  } catch {
    return back('gmail=failed');
  }
}
