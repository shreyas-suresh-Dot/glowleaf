import { NextResponse } from 'next/server';
import { tickAll } from '../../../../lib/live.ts';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

// Called every minute by a scheduler so replies are handled even when nobody has the page open.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true, campaigns: await tickAll() });
}
