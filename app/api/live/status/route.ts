import { NextResponse } from 'next/server';
import { tick } from '../../../../lib/live.ts';
import { dbConfigured, dbSelect } from '../../../../lib/db.ts';
import { getAuth, googleConfigured } from '../../../../lib/gmail.ts';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

// GET /api/live/status            -> is Gmail connected?
// GET /api/live/status?id=<uuid>  -> checks the inbox, sends anything due, returns the campaign state
export async function GET(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get('id');
    if (!id) {
      let gmail: string | null = null;
      if (dbConfigured()) gmail = (await getAuth())?.email || null;
      return NextResponse.json({ configured: googleConfigured() && dbConfigured(), google: googleConfigured(), database: dbConfigured(), gmail });
    }
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, error: 'Bad campaign id.' }, { status: 400 });
    return NextResponse.json(await tick(id));
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || 'Something went wrong.' }, { status: 500 });
  }
}
