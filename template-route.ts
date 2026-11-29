import ExcelJS from 'exceljs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Serves the Glowleaf roster template (same layout as the course template).
export async function GET() {
  const wb = new ExcelJS.Workbook();
  const c = wb.addWorksheet('Creators');
  c.addRow(['creator_id', 'name', 'email', 'niche', 'standard_fee', 'max_fee']);
  c.addRow(['C001', 'Riya Kapoor', 'riya.kapoor@example.com', 'Skincare', 10000, 14000]);
  const i = wb.addWorksheet('Invitations');
  i.addRow(['invite_id', 'creator_id', 'campaign', 'deliverables', 'post_deadline', 'manager_email']);
  i.addRow(['INV-001', 'C001', 'Glow Serum Launch', '1 Reel and 2 Stories', '2026-12-15', 'manager@example.com']);
  [c, i].forEach((ws) => { ws.getRow(1).font = { bold: true }; ws.columns.forEach((col) => { col.width = 22; }); });
  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="Glowleaf_Input_Template.xlsx"',
    },
  });
}
