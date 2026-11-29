// Reads the Glowleaf roster workbook and validates it.
// If anything is wrong, the run is blocked and nothing goes to creators.
import ExcelJS from 'exceljs';
import type { Creator, Invitation, Issue, ParsedRoster, RowCheck, SheetReply } from './types.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CREATOR_COLS: Record<string, string[]> = {
  creator_id: ['creator_id', 'id', 'creatorid', 'creator'],
  name: ['name', 'creator_name', 'full_name'],
  email: ['email', 'creator_email', 'email_address', 'e_mail'],
  niche: ['niche', 'category'],
  standard_fee: ['standard_fee', 'standardfee', 'fee', 'standard_rate'],
  max_fee: ['max_fee', 'maxfee', 'maximum_fee', 'approved_max', 'max_approved_fee'],
};
const INVITE_COLS: Record<string, string[]> = {
  invite_id: ['invite_id', 'inviteid', 'invitation_id', 'id'],
  creator_id: ['creator_id', 'creatorid', 'creator'],
  campaign: ['campaign', 'campaign_name', 'campaign_and_product', 'product'],
  deliverables: ['deliverables', 'deliverable'],
  post_deadline: ['post_deadline', 'posting_deadline', 'deadline'],
  manager_email: ['manager_email', 'brand_manager_email', 'manager'],
};
const REQUIRED_CREATOR = ['creator_id', 'name', 'email', 'standard_fee', 'max_fee'];
const REQUIRED_INVITE = ['invite_id', 'creator_id', 'campaign', 'deliverables', 'post_deadline', 'manager_email'];

function normHeader(h: unknown): string {
  return String(h ?? '').trim().toLowerCase().replace(/[\s\-./]+/g, '_').replace(/[^a-z0-9_]/g, '');
}

// ExcelJS cells can be rich text, hyperlinks, formulas, dates...
function cellText(v: any): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result);
    if ('text' in v && typeof v.text === 'string') return v.text.trim();
    if ('text' in v) return cellText(v.text);
    if ('richText' in v) return v.richText.map((r: any) => r.text).join('').trim();
    if ('hyperlink' in v) return String(v.hyperlink).replace(/^mailto:/i, '').trim();
    if ('error' in v) return '';
    return String(v).trim();
  }
  return String(v).trim();
}

function rawValue(v: any): any {
  if (v && typeof v === 'object' && !(v instanceof Date) && 'result' in v) return v.result;
  return v;
}

export function parseMoney(v: any): number | null {
  v = rawValue(v);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = cellText(v).toLowerCase().replace(/₹|rs\.?|inr|,|\s/g, '');
  if (!s) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)(k|l|lakh)?$/);
  if (!m) return null;
  let n = parseFloat(m[1]);
  if (m[2] === 'k') n *= 1000;
  if (m[2] === 'l' || m[2] === 'lakh') n *= 100000;
  return n;
}

function parseDate(v: any): string | null {
  v = rawValue(v);
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // Excel serial date
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  const s = cellText(v);
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const d = new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
    if (d.getUTCMonth() === +iso[2] - 1) return d.toISOString().slice(0, 10);
    return null;
  }
  const dmy = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (dmy) {
    const d = new Date(Date.UTC(+dmy[3], +dmy[2] - 1, +dmy[1]));
    if (d.getUTCMonth() === +dmy[2] - 1) return d.toISOString().slice(0, 10);
    return null;
  }
  const t = Date.parse(s);
  if (!isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  return null;
}

type SheetRows = { headers: string[]; rows: { rowNum: number; values: Record<string, any> }[]; missing: string[] };

function readSheet(ws: ExcelJS.Worksheet, colMap: Record<string, string[]>, required: string[]): SheetRows {
  // Find header row: first row with at least 2 non-empty cells
  let headerRowNum = 0;
  let headerCells: string[] = [];
  for (let r = 1; r <= Math.min(ws.rowCount, 10); r++) {
    const row = ws.getRow(r);
    const vals: string[] = [];
    row.eachCell({ includeEmpty: true }, (c, col) => { vals[col] = normHeader(cellText(c.value)); });
    if (vals.filter(Boolean).length >= 2) { headerRowNum = r; headerCells = vals; break; }
  }
  const colIndex: Record<string, number> = {};
  const extra: Record<string, number> = {};
  headerCells.forEach((h, idx) => {
    if (!h) return;
    for (const [key, aliases] of Object.entries(colMap)) {
      if (colIndex[key] === undefined && aliases.includes(h)) { colIndex[key] = idx; return; }
    }
    extra[h] = idx;
  });
  // Optional simulated replies: reply_1, reply_2, ... (or creator_reply)
  const missing = required.filter((k) => colIndex[k] === undefined);
  const rows: SheetRows['rows'] = [];
  if (headerRowNum) {
    for (let r = headerRowNum + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const values: Record<string, any> = {};
      let any = false;
      for (const [key, idx] of Object.entries(colIndex)) {
        const v = row.getCell(idx).value;
        values[key] = v;
        if (cellText(v)) any = true;
      }
      for (const [key, idx] of Object.entries(extra)) {
        const v = row.getCell(idx).value;
        values['__' + key] = v;
        if (cellText(v)) any = true;
      }
      if (any) rows.push({ rowNum: r, values });
    }
  }
  return { headers: Object.keys(colIndex), rows, missing };
}

function findSheet(wb: ExcelJS.Workbook, name: string): ExcelJS.Worksheet | undefined {
  const target = name.toLowerCase();
  return wb.worksheets.find((w) => w.name.trim().toLowerCase() === target)
    || wb.worksheets.find((w) => w.name.trim().toLowerCase().startsWith(target.slice(0, -1)));
}

export async function parseRoster(buf: Buffer | ArrayBuffer, filename = 'upload.xlsx'): Promise<ParsedRoster> {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const creators: Creator[] = [];
  const invitations: Invitation[] = [];
  const managerEmails = new Set<string>();
  const seenRows: { sheet: string; row: number; label: string }[] = [];
  const done = (): ParsedRoster => {
    const rowChecks: RowCheck[] = seenRows.map((r) => {
      const problems = errors.filter((e) => e.sheet === r.sheet && e.row === r.row).map((e) => e.message);
      return { ...r, ok: problems.length === 0, problems };
    });
    return { ok: errors.length === 0, errors, warnings, rowChecks, creators, invitations, managerEmails: [...managerEmails] };
  };

  if (!/\.xlsx$/i.test(filename)) {
    errors.push({ sheet: '-', row: null, field: 'file', message: `"${filename}" is not an Excel .xlsx file. Upload the roster using the Glowleaf template (.xlsx).` });
    return done();
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as any);
  } catch {
    errors.push({ sheet: '-', row: null, field: 'file', message: 'The file could not be opened as an Excel workbook. It may be corrupted or saved in another format.' });
    return done();
  }

  const cWs = findSheet(wb, 'Creators');
  const iWs = findSheet(wb, 'Invitations');
  if (!cWs) errors.push({ sheet: 'Creators', row: null, field: 'sheet', message: 'The "Creators" sheet is missing.' });
  if (!iWs) errors.push({ sheet: 'Invitations', row: null, field: 'sheet', message: 'The "Invitations" sheet is missing.' });

  // ---- Creators ----
  const creatorById = new Map<string, Creator>();
  const badCreators = new Set<string>();
  if (cWs) {
    const s = readSheet(cWs, CREATOR_COLS, REQUIRED_CREATOR);
    for (const m of s.missing) errors.push({ sheet: 'Creators', row: null, field: m, message: `Column "${m}" is missing from the Creators sheet.` });
    if (s.rows.length === 0) errors.push({ sheet: 'Creators', row: null, field: '-', message: 'The Creators sheet has no creators listed.' });
    if (s.missing.length === 0) {
      for (const { rowNum, values } of s.rows) {
        const id = cellText(values.creator_id);
        const name = cellText(values.name);
        const email = cellText(values.email).toLowerCase();
        const std = parseMoney(values.standard_fee);
        const max = parseMoney(values.max_fee);
        const label = id || `row ${rowNum}`;
        seenRows.push({ sheet: 'Creators', row: rowNum, label: id ? `${id}${name ? ` (${name})` : ''}` : name || '(no ID)' });
        let bad = false;
        const err = (field: string, message: string) => { errors.push({ sheet: 'Creators', row: rowNum, field, message }); bad = true; };
        if (!id) err('creator_id', 'Creator has no ID.');
        else if (creatorById.has(id) || badCreators.has(id)) err('creator_id', `Creator ID ${id} appears more than once.`);
        if (!name) err('name', `Creator ${label} has no name.`);
        if (!email) err('email', `Creator ${label}${name ? ` (${name})` : ''} has no email address.`);
        else if (!EMAIL_RE.test(email)) err('email', `Creator ${label} has an invalid email address "${email}".`);
        if (std === null) err('standard_fee', `Creator ${label} has a missing or non-numeric standard fee ("${cellText(values.standard_fee)}").`);
        else if (std <= 0) err('standard_fee', `Creator ${label} has a standard fee of ${std}; it must be more than 0.`);
        if (max === null) err('max_fee', `Creator ${label} has a missing or non-numeric maximum fee ("${cellText(values.max_fee)}").`);
        else if (std !== null && max < std) err('max_fee', `Creator ${label} has a maximum fee (${max}) lower than the standard fee (${std}).`);
        if (bad) { if (id) badCreators.add(id); continue; }
        const c: Creator = { creator_id: id, name, email, niche: cellText(values.niche), standard_fee: Math.round(std!), max_fee: Math.round(max!), row: rowNum };
        creatorById.set(id, c);
        creators.push(c);
      }
    }
  }

  // ---- Invitations ----
  if (iWs) {
    const s = readSheet(iWs, INVITE_COLS, REQUIRED_INVITE);
    for (const m of s.missing) errors.push({ sheet: 'Invitations', row: null, field: m, message: `Column "${m}" is missing from the Invitations sheet.` });
    if (s.rows.length === 0) errors.push({ sheet: 'Invitations', row: null, field: '-', message: 'The Invitations sheet has no invitations listed.' });
    if (s.missing.length === 0) {
      const seen = new Set<string>();
      const creatorInvites = new Map<string, string>();
      const today = new Date().toISOString().slice(0, 10);
      for (const { rowNum, values } of s.rows) {
        const inviteId = cellText(values.invite_id);
        const creatorId = cellText(values.creator_id);
        const campaign = cellText(values.campaign);
        const deliverables = cellText(values.deliverables);
        const deadlineRaw = cellText(values.post_deadline);
        const deadline = parseDate(values.post_deadline);
        const mgr = cellText(values.manager_email).toLowerCase();
        const label = inviteId || `row ${rowNum}`;
        seenRows.push({ sheet: 'Invitations', row: rowNum, label: inviteId ? `${inviteId}${creatorId ? ` → ${creatorId}` : ''}` : '(no invite ID)' });
        let bad = false;
        const err = (field: string, message: string) => { errors.push({ sheet: 'Invitations', row: rowNum, field, message }); bad = true; };
        if (!inviteId) err('invite_id', 'Invitation has no invite ID.');
        else if (seen.has(inviteId)) err('invite_id', `Invite ID ${inviteId} appears more than once.`);
        if (inviteId) seen.add(inviteId);
        if (!creatorId) err('creator_id', `Invitation ${label} has no creator ID.`);
        else if (!creatorById.has(creatorId)) {
          if (badCreators.has(creatorId)) err('creator_id', `Invitation ${label} is for creator ${creatorId}, whose roster entry has errors (see Creators sheet).`);
          else err('creator_id', `Invitation ${label} is for creator ${creatorId}, who is not on the Creators sheet.`);
        }
        if (!campaign) err('campaign', `Invitation ${label} has no campaign / product.`);
        if (!deliverables) err('deliverables', `Invitation ${label} has no deliverables.`);
        if (!deadlineRaw) err('post_deadline', `Invitation ${label} has no posting deadline.`);
        else if (!deadline) err('post_deadline', `Invitation ${label} has an invalid posting deadline "${deadlineRaw}".`);
        if (!mgr) err('manager_email', `Invitation ${label} has no manager email.`);
        else if (!EMAIL_RE.test(mgr)) err('manager_email', `Invitation ${label} has an invalid manager email "${mgr}".`);
        else managerEmails.add(mgr);
        if (bad) continue;
        if (deadline! < today) warnings.push({ sheet: 'Invitations', row: rowNum, field: 'post_deadline', message: `Invitation ${inviteId} has a posting deadline (${deadline}) that is already in the past.` });
        const key = `${creatorId}|${campaign.toLowerCase()}`;
        if (creatorInvites.has(key)) warnings.push({ sheet: 'Invitations', row: rowNum, field: 'creator_id', message: `Creator ${creatorId} is invited to "${campaign}" more than once (${creatorInvites.get(key)} and ${inviteId}).` });
        creatorInvites.set(key, inviteId);

        // Optional simulated creator replies (reply_1, reply_2, reply_3 ...)
        const replies: SheetReply[] = Object.entries(values)
          .filter(([k]) => /^__(creator_)?reply(_?\d+)?$/.test(k))
          .sort(([a], [b]) => (parseInt(a.replace(/\D/g, '') || '1') - parseInt(b.replace(/\D/g, '') || '1')))
          .map(([, v]) => cellText(v))
          .filter(Boolean)
          .map((text) => ({ text, at: 0 }));

        invitations.push({ invite_id: inviteId, creator_id: creatorId, campaign, deliverables, post_deadline: deadline!, manager_email: mgr, row: rowNum, sheetReplies: replies });
      }
    }
  }

  return done();
}
