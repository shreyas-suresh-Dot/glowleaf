// Quick engine tests (rule-based classifier, no API key needed): npm test
import ExcelJS from 'exceljs';
import { parseRoster } from '../lib/parse.ts';
import { runCampaign } from '../lib/engine.ts';

async function book(creators: any[][], invites: any[][], opts: { noInvSheet?: boolean } = {}) {
  const wb = new ExcelJS.Workbook();
  const c = wb.addWorksheet('Creators');
  c.addRow(['creator_id', 'name', 'email', 'niche', 'standard_fee', 'max_fee']);
  creators.forEach((r) => c.addRow(r));
  if (!opts.noInvSheet) {
    const i = wb.addWorksheet('Invitations');
    i.addRow(['invite_id', 'creator_id', 'campaign', 'deliverables', 'post_deadline', 'manager_email', 'reply_1', 'reply_2', 'reply_3']);
    invites.forEach((r) => i.addRow(r));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const C = [['C001', 'Riya Kapoor', 'riya@example.com', 'Skincare', 10000, 14000]];
const inv = (id: string, ...replies: string[]) => [id, 'C001', 'Glow Serum Launch', '1 Reel and 2 Stories', '2026-12-15', 'manager@example.com', ...replies];

const cases: [string, any[], string][] = [
  ['accept standard', inv('INV-001', 'Yes, happy to do it!'), 'INV-001 | CONFIRMED | 10000'],
  ['ask within max', inv('INV-002', 'I can do it for 12000'), 'INV-002 | CONFIRMED | 12000'],
  ['above max then accept', inv('INV-003', 'My rate is 20k, I have 300k followers', 'Okay, that works'), 'INV-003 | CONFIRMED | 14000'],
  ['above max twice', inv('INV-004', 'I need ₹18,000', 'Still need 16000, I have another offer'), 'INV-004 | DECLINED | -'],
  ['no reply', inv('INV-005'), 'INV-005 | NO_RESPONSE | -'],
  ['exclusivity', inv('INV-006', 'Sure, but I want exclusivity for 3 months'), 'INV-006 | ESCALATED | -'],
  ['usage rights', inv('INV-007', 'Yes! Will you reuse my content in paid ads?'), 'INV-007 | ESCALATED | -'],
  ['unclear twice', inv('INV-008', 'Hmm what is this about?', 'maybe later idk'), 'INV-008 | DECLINED | -'],
  ['unclear then yes', inv('INV-009', 'Tell me more?', 'Yes, I am in'), 'INV-009 | CONFIRMED | 10000'],
  ['stop', inv('INV-010', 'Please stop emailing me'), 'INV-010 | DECLINED | -'],
  ['decline', inv('INV-011', 'Not interested, thanks'), 'INV-011 | DECLINED | -'],
  ['counter then silent', inv('INV-012', 'I want 25000'), 'INV-012 | NO_RESPONSE | -'],
];

let fail = 0;
for (const [name, row, want] of cases) {
  const r = await runCampaign(await parseRoster(await book(C, [row]), 't.xlsx'), { clock: 2 });
  const got = r.summary_text;
  const ok = got === want;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(22)} ${got}${ok ? '' : `   (wanted ${want})`}`);
}

// Validation
const bad = await parseRoster(await book(
  [['C001', 'Riya', '', 'x', 10000, 14000], ['C002', 'Arjun', 'arjun@ex.com', 'x', 12000, 9000], ['C002', 'Dup', 'd@ex.com', 'x', 1, 2]],
  [['INV-001', 'C009', 'Camp', 'Reel', '2026-12-15', 'manager@example.com'], ['INV-002', 'C001', 'Camp', 'Reel', '2026-12-15', ''], ['INV-002', 'C001', 'Camp', 'Reel', 'soon', 'bad-email']],
), 't.xlsx');
const rr = await runCampaign(bad, { clock: 2 });
console.log(`\nValidation: ok=${rr.ok}, creator emails sent=${rr.creator_emails_sent}, errors=${rr.errors.length}, manager notified=${rr.manager_emails.map((e) => e.to).join(',')}`);
rr.errors.forEach((e) => console.log('  -', e.sheet, e.row, e.message));
if (rr.ok || rr.creator_emails_sent !== 0) fail++;
const missing = await parseRoster(await book(C, [], { noInvSheet: true }), 't.xlsx');
console.log('Missing sheet:', missing.errors.map((e) => e.message));
const notx = await parseRoster(Buffer.from('a,b'), 'roster.csv');
console.log('CSV:', notx.errors.map((e) => e.message));
const garbage = await parseRoster(Buffer.from('garbage'), 'x.xlsx');
console.log('Corrupt:', garbage.errors.map((e) => e.message));

// Interactive clock
const ia = await parseRoster(await book(C, [inv('INV-001'), inv('INV-002', 'yes')]), 't.xlsx');
for (const clock of [0, 1, 2]) {
  const r = await runCampaign(ia, { clock });
  console.log(`clock ${clock}: stage=${r.stage} statuses=${r.threads.map((t) => t.status).join(',')} kinds=${r.threads[0].emails.map((e) => e.kind).join('>')}`);
}
console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED');
process.exit(fail ? 1 : 0);
