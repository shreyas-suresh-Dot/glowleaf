import { NextResponse } from 'next/server';
import { parseRoster } from '../../../lib/parse.ts';
import { runCampaign, WINDOW_CLOSES_AT } from '../../../lib/engine.ts';
import { classifierMode } from '../../../lib/classify.ts';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const MAX_BYTES = 10 * 1024 * 1024;

function reject(message: string, status = 400) {
  return NextResponse.json({
    ok: false, stage: 'rejected', clock: 0,
    errors: [{ sheet: '-', row: null, field: 'file', message }],
    warnings: [], row_checks: [], threads: [], manager_emails: [], outbox: [], summary_text: null, counts: {}, creator_emails_sent: 0,
    classifier: classifierMode(),
  }, { status });
}

export async function GET() {
  return NextResponse.json({
    service: 'Glowleaf creator outreach',
    usage: 'POST multipart/form-data with an .xlsx file (any field name, e.g. "file"). Optional fields: mode = "auto" (default, runs the full two-hour window and returns the summary) or "interactive"; clock = 0..2 simulated hours; replies = JSON {"INV-001":[{"text":"yes","at":0}]}.',
    classifier: classifierMode(),
  });
}

export async function POST(req: Request) {
  try {
    const ct = req.headers.get('content-type') || '';
    let buf: Buffer | null = null;
    let filename = 'upload.xlsx';
    let mode = 'auto';
    let clockRaw: string | null = null;
    let replies: Record<string, { text: string; at: number }[]> = {};
    let partial = false;

    if (ct.includes('multipart/form-data')) {
      const form = await req.formData();
      for (const [, v] of form.entries()) {
        if (typeof v === 'object' && v && 'arrayBuffer' in v) {
          const f = v as File;
          if (f.size > MAX_BYTES) return reject('The file is larger than 10 MB.', 413);
          buf = Buffer.from(await f.arrayBuffer());
          filename = f.name || filename;
          break;
        }
      }
      mode = String(form.get('mode') || 'auto');
      partial = /^(1|true|on|yes)$/i.test(String(form.get('partial') || ''));
      clockRaw = form.get('clock') ? String(form.get('clock')) : null;
      const r = form.get('replies');
      if (r) {
        try { replies = JSON.parse(String(r)) || {}; } catch { return reject('The "replies" field is not valid JSON.'); }
      }
    } else {
      const ab = await req.arrayBuffer();
      if (ab.byteLength) buf = Buffer.from(ab);
      filename = new URL(req.url).searchParams.get('filename') || req.headers.get('x-filename') || filename;
    }

    if (!buf || buf.length === 0) return reject('No file was uploaded. Choose the roster .xlsx file and try again.');

    const roster = await parseRoster(buf, filename);
    let clock = mode === 'interactive' ? 0 : WINDOW_CLOSES_AT;
    if (clockRaw !== null && clockRaw !== '' && !isNaN(Number(clockRaw))) clock = Number(clockRaw);
    const result = await runCampaign(roster, { clock, replies, partial });
    return NextResponse.json(result, { status: 200 });
  } catch (e: any) {
    return reject('Something went wrong while processing the file: ' + (e?.message || 'unknown error'), 500);
  }
}
