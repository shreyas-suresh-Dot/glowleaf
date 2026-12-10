import { NextResponse } from 'next/server';
import { startLive } from '../../../../lib/live.ts';
import { dbConfigured } from '../../../../lib/db.ts';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    if (!dbConfigured()) return NextResponse.json({ ok: false, error: 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set on the server.' }, { status: 500 });
    const form = await req.formData();
    let file: File | null = null;
    for (const [, v] of form.entries()) if (typeof v === 'object' && v && 'arrayBuffer' in v) { file = v as File; break; }
    if (!file || file.size === 0) return NextResponse.json({ ok: false, error: 'No file was uploaded.' }, { status: 400 });
    if (file.size > 10 * 1024 * 1024) return NextResponse.json({ ok: false, error: 'The file is larger than 10 MB.' }, { status: 413 });
    const partial = /^(1|true|on|yes)$/i.test(String(form.get('partial') || ''));
    const result = await startLive(Buffer.from(await file.arrayBuffer()), file.name || 'upload.xlsx', partial);
    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || 'Something went wrong.' }, { status: 500 });
  }
}
