import ExcelJS from 'exceljs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// GET /api/template          -> blank roster template (same layout as the course template)
// GET /api/template?demo=1   -> demo roster with sample creator replies covering every outcome
const CREATOR_HEAD = ['creator_id', 'name', 'email', 'niche', 'standard_fee', 'max_fee'];
const INVITE_HEAD = ['invite_id', 'creator_id', 'campaign', 'deliverables', 'post_deadline', 'manager_email'];

const DEMO_CREATORS = [
  ['C001', 'Riya Kapoor', 'riya.kapoor@example.com', 'Skincare', 10000, 14000],
  ['C002', 'Arjun Mehta', 'arjun.mehta@example.com', 'Grooming', 8000, 11000],
  ['C003', 'Sana Iqbal', 'sana.iqbal@example.com', 'Beauty', 12000, 15000],
  ['C004', 'Kabir Rao', 'kabir.rao@example.com', 'Lifestyle', 9000, 12000],
  ['C005', 'Meera Nair', 'meera.nair@example.com', 'Skincare', 15000, 18000],
  ['C006', 'Dev Malhotra', 'dev.malhotra@example.com', 'Fitness', 7000, 9000],
  ['C007', 'Ananya Shah', 'ananya.shah@example.com', 'Wellness', 11000, 13000],
  ['C008', 'Rohan Gupta', 'rohan.gupta@example.com', 'Beauty', 6000, 8000],
];
const CAMPAIGN = 'Glow Serum Launch';
const DEMO_INVITES: [string, string, string, string, string][] = [
  ['INV-001', 'C001', '1 Reel and 2 Stories', 'Yes, happy to do this! Count me in.', ''],
  ['INV-002', 'C002', '1 Reel', 'I can do it for 10,000.', ''],
  ['INV-003', 'C003', '1 Reel and 1 Story', 'My rate is 20k. I have 300k followers and another brand offering more.', 'Okay, 15000 works for me.'],
  ['INV-004', 'C004', '2 Stories', 'I need at least ₹16,000 for this.', 'Sorry, still need 16k. Can you stretch?'],
  ['INV-005', 'C005', '1 Reel', '', ''],
  ['INV-006', 'C006', '1 Reel and 2 Stories', 'Sure, but I would want exclusivity for 3 months.', ''],
  ['INV-007', 'C007', '1 Reel', 'Hmm, what is this about?', 'Maybe, let me see.'],
  ['INV-008', 'C008', '2 Stories', 'Please stop emailing me.', ''],
];

function sheet(wb: ExcelJS.Workbook, name: string, head: string[], rows: any[][]) {
  const ws = wb.addWorksheet(name);
  ws.addRow(head);
  rows.forEach((r) => ws.addRow(r));
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((col) => { col.width = 24; });
  return ws;
}

export async function GET(req: Request) {
  const demo = new URL(req.url).searchParams.get('demo');
  const wb = new ExcelJS.Workbook();
  if (demo) {
    sheet(wb, 'Creators', CREATOR_HEAD, DEMO_CREATORS);
    sheet(wb, 'Invitations', [...INVITE_HEAD, 'reply_1', 'reply_2'],
      DEMO_INVITES.map(([id, c, del, r1, r2]) => [id, c, CAMPAIGN, del, '2026-12-20', 'manager@glowleaf.in', r1, r2]));
  } else {
    sheet(wb, 'Creators', CREATOR_HEAD, [['C001', 'Riya Kapoor', 'riya.kapoor@example.com', 'Skincare', 10000, 14000]]);
    sheet(wb, 'Invitations', INVITE_HEAD, [['INV-001', 'C001', CAMPAIGN, '1 Reel and 2 Stories', '2026-12-15', 'manager@example.com']]);
  }
  const buf = await wb.xlsx.writeBuffer();
  const name = demo ? 'Glowleaf_Demo_Roster.xlsx' : 'Glowleaf_Input_Template.xlsx';
  return new Response(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
