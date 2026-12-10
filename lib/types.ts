export type Issue = { sheet: string; row: number | null; field: string; message: string };

export type Creator = {
  creator_id: string; name: string; email: string; niche: string;
  standard_fee: number; max_fee: number; row: number;
};

export type SheetReply = { text: string; at: number };

export type Invitation = {
  invite_id: string; creator_id: string; campaign: string; deliverables: string;
  post_deadline: string; manager_email: string; row: number; sheetReplies: SheetReply[];
};

export type RowCheck = { sheet: string; row: number; label: string; ok: boolean; problems: string[] };

export type ParsedRoster = {
  ok: boolean; errors: Issue[]; warnings: Issue[]; rowChecks: RowCheck[];
  partial?: boolean; // set when the run goes ahead for the valid rows only
  creators: Creator[]; invitations: Invitation[]; managerEmails: string[];
};

export type Intent = 'accept' | 'counter' | 'decline' | 'unclear' | 'stop';

export type Classification = {
  intent: Intent;
  fee: number | null;
  asks_exclusivity: boolean;
  asks_usage_rights: boolean;
  source: 'gemini' | 'rules';
  note?: string;
};

export type Status = 'CONFIRMED' | 'DECLINED' | 'NO_RESPONSE' | 'ESCALATED' | 'AWAITING_REPLY';

export type Email = {
  id: string;
  at: number; // simulated hours since upload
  from: string;
  to: string;
  subject: string;
  body: string;
  invite_id: string | null;
  kind: 'invite' | 'reminder' | 'counter' | 'clarify' | 'confirm' | 'decline' | 'hold' | 'ack'
      | 'creator_reply' | 'escalation' | 'summary' | 'upload_error';
  direction: 'out' | 'in';
};

export type ThreadResult = {
  invite_id: string;
  creator_id: string;
  creator_name: string;
  creator_email: string;
  campaign: string;
  status: Status;
  final_fee: number | null;
  reason: string;
  standard_fee: number;
  max_fee: number;
  current_offer: number;
  emails: Email[];
  log: string[];
};

export type RunResult = {
  ok: boolean;
  stage: 'rejected' | 'in_progress' | 'complete';
  clock: number;
  errors: Issue[];
  warnings: Issue[];
  row_checks: RowCheck[];
  partial?: boolean;
  threads: ThreadResult[];
  manager_emails: Email[];
  outbox: Email[];
  summary_text: string | null;
  counts: Record<string, number>;
  creator_emails_sent: number;
  classifier: string;
};
