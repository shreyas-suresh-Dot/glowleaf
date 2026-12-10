// The negotiation engine. Every fee decision lives here as plain rules,
// so the approved maximum can never be exceeded whatever the creator says.
import type { Creator, Email, Invitation, ParsedRoster, RunResult, SheetReply, Status, ThreadResult } from './types.ts';
import { classifyReply, classifierMode } from './classify.ts';

export const BRAND_FROM = 'partnerships@glowleaf.in';
// First name for the greeting, skipping titles such as "Dr." or "Ms." ("Dr. Riya Kapoor" -> "Riya").
const TITLES = new Set(['dr', 'mr', 'mrs', 'ms', 'miss', 'mx', 'prof', 'professor', 'shri', 'smt', 'sri', 'er', 'ca', 'cs']);
export function greetingName(full: string): string {
  const parts = full.trim().split(/\s+/);
  const real = parts.filter((p) => !TITLES.has(p.replace(/\./g, '').toLowerCase()));
  return (real[0] || parts[0] || 'there');
}
const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

// Simulated clock (hours after upload): 0 = upload, 1 = reminder round, 2 = two-hour window closes.
export const REMINDER_AT = 1;
export const WINDOW_CLOSES_AT = 2;

export type ReplyInput = { text: string; at: number };

let seq = 0;
function mkEmail(e: Omit<Email, 'id'>): Email {
  seq += 1;
  return { id: `m${seq}`, ...e };
}

function briefCovers(inv: Invitation, what: 'exclusivity' | 'usage'): boolean {
  const t = `${inv.campaign} ${inv.deliverables}`.toLowerCase();
  if (what === 'exclusivity') return /exclusiv/.test(t);
  return /usage|reuse|re-use|whitelist|paid ad|ad rights|licens/.test(t);
}

function sign() {
  return `\n\nWarm regards,\nGlowleaf Partnerships\nGlowleaf Skincare, Mumbai`;
}

async function runThread(c: Creator, inv: Invitation, replies: ReplyInput[], clock: number): Promise<ThreadResult> {
  const id = inv.invite_id;
  const tag = `[${id}]`;
  const emails: Email[] = [];
  const log: string[] = [];
  const toCreator = (at: number, kind: Email['kind'], subject: string, body: string) =>
    emails.push(mkEmail({ at, from: BRAND_FROM, to: c.email, subject: `${tag} ${subject}`, body: `Hi ${greetingName(c.name)},\n\n${body}${sign()}`, invite_id: id, kind, direction: 'out' }));

  let offer = c.standard_fee;
  let countered = false;     // used our single counter at the maximum
  let clarified = false;     // used our single clarification request
  let reminderSent = false;
  let awaitingSince = 0;
  let status: Status = 'AWAITING_REPLY';
  let finalFee: number | null = null;
  let reason = '';
  const subjectBase = `Glowleaf x ${c.name}: ${inv.campaign}`;

  toCreator(0, 'invite', `Collaboration invite: ${inv.campaign}`,
    `We'd love to have you on board for Glowleaf's "${inv.campaign}" campaign.\n\n` +
    `Deliverables: ${inv.deliverables}\nPosting deadline: ${inv.post_deadline}\nFee: ${inr(offer)}\n\n` +
    `Just reply to this email to confirm you're in at ${inr(offer)}, or let us know if you have any questions.`);
  log.push(`T+0:00 Invite sent at standard fee ${inr(offer)}.`);

  let idx = 0;
  while (status === 'AWAITING_REPLY') {
    const next = replies[idx];
    if (next) {
      const at = Math.max(next.at, awaitingSince);
      if (!reminderSent && awaitingSince < REMINDER_AT && next.at >= REMINDER_AT) {
        toCreator(REMINDER_AT, 'reminder', `Reminder: ${subjectBase}`,
          `Just a gentle reminder about our offer for "${inv.campaign}" (${inv.deliverables}, posting by ${inv.post_deadline}) at ${inr(offer)}. Could you let us know if you're in?`);
        reminderSent = true;
        log.push(`T+1:00 Reminder sent.`);
      }
      emails.push(mkEmail({ at, from: c.email, to: BRAND_FROM, subject: `${tag} ${subjectBase}`, body: next.text, invite_id: id, kind: 'creator_reply', direction: 'in' }));
      idx += 1;
      const cl = await classifyReply(next.text, offer, inv.campaign);
      log.push(`Reply read (${cl.source}): intent=${cl.intent}${cl.fee !== null ? `, fee=${cl.fee}` : ''}${cl.asks_exclusivity ? ', asks exclusivity' : ''}${cl.asks_usage_rights ? ', asks usage rights' : ''}.`);

      // 1. Opt-out: never email again.
      if (cl.intent === 'stop') {
        status = 'DECLINED'; reason = 'Asked not to be contacted again. No further emails sent.';
        break;
      }
      // 2. Requests the brief doesn't cover -> manager's call.
      const extra: string[] = [];
      if (cl.asks_exclusivity && !briefCovers(inv, 'exclusivity')) extra.push('exclusivity');
      if (cl.asks_usage_rights && !briefCovers(inv, 'usage')) extra.push('usage rights for ads');
      if (extra.length) {
        status = 'ESCALATED'; reason = `Asked for ${extra.join(' and ')}, which the brief doesn't cover. Needs manager decision.`;
        toCreator(at, 'hold', subjectBase,
          `Thanks for getting back to us. Your request about ${extra.join(' and ')} isn't something I can decide on, so I've passed it to our brand manager, who will get back to you directly.`);
        break;
      }
      // 3. Clear no.
      if (cl.intent === 'decline') {
        status = 'DECLINED'; reason = 'Creator declined.';
        toCreator(at, 'ack', subjectBase, `Thanks for letting us know. We completely understand, and we hope to work together on a future campaign.`);
        break;
      }
      // 4. Unclear (also "wants more" with no number).
      if (cl.intent === 'unclear' || (cl.intent === 'counter' && cl.fee === null)) {
        if (!clarified) {
          clarified = true; awaitingSince = at;
          const ask = cl.intent === 'counter'
            ? `Could you tell us the exact fee you have in mind for ${inv.deliverables}?`
            : `Just to be sure we understand: would you like to go ahead with "${inv.campaign}" (${inv.deliverables}, posting by ${inv.post_deadline}) at ${inr(offer)}? A simple yes or no works.`;
          toCreator(at, 'clarify', `Quick question: ${subjectBase}`, `Thanks for your reply. ${ask}`);
          log.push(`Clarification requested.`);
          continue;
        }
        status = 'DECLINED'; reason = 'Reply still unclear after one clarification; treated as a no.';
        toCreator(at, 'ack', subjectBase, `Thanks for your time. As we couldn't confirm the details, we won't go ahead with this campaign for now, but we hope to work with you in the future.`);
        break;
      }
      // 5. Accept or counter with a fee.
      const asked = cl.fee ?? offer; // "yes" with no number = yes to the fee on the table
      if (asked <= c.max_fee) {
        // Accepting the offer, or asking for something within the approved maximum.
        const fee = asked;
        status = 'CONFIRMED'; finalFee = fee;
        reason = fee === c.standard_fee ? 'Accepted standard fee.' : fee > c.standard_fee ? `Agreed at ${inr(fee)} (within approved maximum ${inr(c.max_fee)}).` : `Agreed at ${inr(fee)}.`;
        toCreator(at, 'confirm', `Confirmed: ${subjectBase}`,
          `Wonderful, you're confirmed for "${inv.campaign}".\n\nFee: ${inr(fee)}\nDeliverables: ${inv.deliverables}\nPosting deadline: ${inv.post_deadline}\n\nOur brand manager will share the product and brief details shortly. Thank you!`);
        break;
      }
      // Asked above the approved maximum.
      if (!countered) {
        countered = true; offer = c.max_fee; awaitingSince = at;
        toCreator(at, 'counter', `Revised offer: ${subjectBase}`,
          `Thank you for coming back to us. The best we can offer for this campaign is ${inr(offer)} for ${inv.deliverables}. If that works for you, just reply "yes" and you're confirmed.`);
        log.push(`Asked ${inr(asked)} (above max). Countered once at maximum ${inr(offer)}.`);
        continue;
      }
      status = 'DECLINED'; reason = `Asked ${inr(asked)} after our final offer of ${inr(c.max_fee)}; politely declined.`;
      toCreator(at, 'decline', subjectBase,
        `Thank you, we really appreciate it. Unfortunately ${inr(c.max_fee)} is the most we can offer for this campaign, so we won't be able to go ahead this time. We'd love to work with you on a future campaign.`);
      break;
    }

    // No reply available yet.
    if (clock >= REMINDER_AT && !reminderSent) {
      const at = Math.max(REMINDER_AT, awaitingSince === 0 ? REMINDER_AT : Math.min(awaitingSince + 0.5, 1.5));
      toCreator(at, 'reminder', `Reminder: ${subjectBase}`,
        `Just a gentle reminder about our offer for "${inv.campaign}" (${inv.deliverables}, posting by ${inv.post_deadline}) at ${inr(offer)}. Could you let us know if you're in?`);
      reminderSent = true;
      log.push(`Reminder sent (no reply).`);
    }
    if (clock >= WINDOW_CLOSES_AT) {
      status = 'NO_RESPONSE'; reason = 'No reply after one reminder. Not contacted again.';
      log.push(`T+2:00 Marked no response.`);
    }
    break;
  }

  return {
    invite_id: id, creator_id: c.creator_id, creator_name: c.name, creator_email: c.email, campaign: inv.campaign,
    status, final_fee: finalFee, reason, standard_fee: c.standard_fee, max_fee: c.max_fee, current_offer: offer,
    emails, log,
  };
}

export function summaryLine(t: ThreadResult): string {
  return `${t.invite_id} | ${t.status} | ${t.status === 'CONFIRMED' && t.final_fee !== null ? t.final_fee : '-'}`;
}

export function errorReport(roster: ParsedRoster, partial = false): string {
  const lines = roster.errors.map((e) => `- ${e.sheet}${e.row ? ` (row ${e.row})` : ''}: ${e.message}`);
  const okRows = roster.rowChecks.filter((r) => r.ok).map((r) => `- ${r.sheet} (row ${r.row}): ${r.label}`);
  const intro = partial
    ? `The roster has problems. The "Send to valid rows anyway" option was switched on, so the ${roster.invitations.length} valid invitation${roster.invitations.length === 1 ? '' : 's'} went ahead and invitations with problems were NOT sent.\n\n`
    : `The roster upload could not be processed, so no emails were sent to any creator.\n\n`;
  return intro +
    `Problems found (${roster.errors.length}):\n${lines.join('\n')}\n\n` +
    (okRows.length ? `Rows with no problems (${okRows.length}):\n${okRows.join('\n')}\n\n` : '') +
    (partial ? `Fix the rows with problems and upload them again to invite those creators.` : `Please fix these in the Excel file and upload it again.`);
}

export async function runCampaign(roster: ParsedRoster, opts: { clock: number; replies?: Record<string, ReplyInput[]>; partial?: boolean }): Promise<RunResult> {
  seq = 0;
  const clock = Math.max(0, Math.min(WINDOW_CLOSES_AT, opts.clock));
  // Default (the brief): any problem in the file blocks every creator email.
  // Opt-in: go ahead with the valid invitations only, and still report every problem to the manager.
  const partial = !roster.ok && !!(opts.partial || roster.partial) && roster.invitations.length > 0;
  if (!roster.ok && !partial) {
    const body = errorReport(roster);
    const manager_emails = (roster.managerEmails.length ? roster.managerEmails : []).map((to) =>
      mkEmail({ at: 0, from: BRAND_FROM, to, subject: `Roster upload rejected: ${roster.errors.length} problem${roster.errors.length === 1 ? '' : 's'} found, nothing sent`, body, invite_id: null, kind: 'upload_error', direction: 'out' }));
    return { ok: false, stage: 'rejected', clock, errors: roster.errors, warnings: roster.warnings, row_checks: roster.rowChecks, threads: [], manager_emails, outbox: manager_emails, summary_text: null, counts: {}, creator_emails_sent: 0, classifier: classifierMode() };
  }

  const byId = new Map(roster.creators.map((c) => [c.creator_id, c]));
  const threads = await Promise.all(roster.invitations.map((inv) => {
    const replies: ReplyInput[] = [...inv.sheetReplies, ...((opts.replies || {})[inv.invite_id] || [])]
      .map((r: SheetReply) => ({ text: String(r.text), at: Number(r.at) || 0 }));
    return runThread(byId.get(inv.creator_id)!, inv, replies, clock);
  }));

  const manager_emails: Email[] = [];
  if (partial) {
    const bad = roster.errors.length;
    for (const to of roster.managerEmails) {
      manager_emails.push(mkEmail({ at: 0, from: BRAND_FROM, to, subject: `Roster upload: ${bad} problem${bad === 1 ? '' : 's'} found, ${roster.invitations.length} valid invitation${roster.invitations.length === 1 ? '' : 's'} sent`, body: errorReport(roster, true), invite_id: null, kind: 'upload_error', direction: 'out' }));
    }
  }
  for (const t of threads) {
    if (t.status !== 'ESCALATED') continue;
    const inv = roster.invitations.find((i) => i.invite_id === t.invite_id)!;
    const lastReply = [...t.emails].reverse().find((e) => e.kind === 'creator_reply');
    manager_emails.push(mkEmail({
      at: lastReply?.at ?? 0, from: BRAND_FROM, to: inv.manager_email, subject: `ESCALATION [${t.invite_id}]`, invite_id: t.invite_id, kind: 'escalation', direction: 'out',
      body: `Invitation ${t.invite_id} needs your decision.\n\nCreator: ${t.creator_name} (${t.creator_id}, ${t.creator_email})\nCampaign: ${inv.campaign}\nDeliverables: ${inv.deliverables}\nCurrent fee on the table: ${inr(t.current_offer)} (standard ${inr(t.standard_fee)}, approved max ${inr(t.max_fee)})\n\nIssue: ${t.reason}\n\nCreator's message:\n"${lastReply?.body ?? ''}"\n\nThe system has neither agreed to nor refused this request. The creator has been told you will get back to them directly.`,
    }));
  }

  const complete = threads.every((t) => t.status !== 'AWAITING_REPLY');
  let summary_text: string | null = null;
  if (complete) {
    summary_text = threads.map(summaryLine).join('\n');
    const managers = [...new Set(roster.invitations.map((i) => i.manager_email))];
    for (const to of managers) {
      const mine = threads.filter((t) => roster.invitations.find((i) => i.invite_id === t.invite_id)!.manager_email === to);
      const at = Math.max(0, ...threads.flatMap((t) => t.emails.map((e) => e.at)), clock >= WINDOW_CLOSES_AT ? WINDOW_CLOSES_AT : 0);
      manager_emails.push(mkEmail({ at, from: BRAND_FROM, to, subject: 'Creator outreach summary', body: mine.map(summaryLine).join('\n'), invite_id: null, kind: 'summary', direction: 'out' }));
    }
  }

  const counts: Record<string, number> = { CONFIRMED: 0, DECLINED: 0, NO_RESPONSE: 0, ESCALATED: 0, AWAITING_REPLY: 0 };
  threads.forEach((t) => { counts[t.status] += 1; });
  const outbox = [...threads.flatMap((t) => t.emails.filter((e) => e.direction === 'out')), ...manager_emails].sort((a, b) => a.at - b.at);
  return {
    ok: true, stage: complete ? 'complete' : 'in_progress', clock, errors: roster.errors, warnings: roster.warnings, row_checks: roster.rowChecks, partial, threads, manager_emails, outbox,
    summary_text, counts, creator_emails_sent: threads.reduce((n, t) => n + t.emails.filter((e) => e.direction === 'out').length, 0), classifier: classifierMode(),
  };
}
