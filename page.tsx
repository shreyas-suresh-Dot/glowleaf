'use client';
import { useMemo, useRef, useState } from 'react';

type Issue = { sheet: string; row: number | null; field: string; message: string };
type Email = { id: string; at: number; from: string; to: string; subject: string; body: string; invite_id: string | null; kind: string; direction: 'in' | 'out' };
type Thread = { invite_id: string; creator_id: string; creator_name: string; creator_email: string; campaign: string; status: string; final_fee: number | null; reason: string; standard_fee: number; max_fee: number; current_offer: number; emails: Email[]; log: string[] };
type Result = { ok: boolean; stage: 'rejected' | 'in_progress' | 'complete'; clock: number; errors: Issue[]; warnings: Issue[]; threads: Thread[]; manager_emails: Email[]; outbox: Email[]; summary_text: string | null; counts: Record<string, number>; creator_emails_sent: number; classifier: string };
type Replies = Record<string, { text: string; at: number }[]>;

const STATUS_LABEL: Record<string, string> = { CONFIRMED: 'Confirmed', DECLINED: 'Declined', NO_RESPONSE: 'No response', ESCALATED: 'Escalated', AWAITING_REPLY: 'Awaiting reply' };
const ORDER = ['CONFIRMED', 'ESCALATED', 'DECLINED', 'NO_RESPONSE', 'AWAITING_REPLY'];
const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const clockLabel = (h: number) => `T+${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<'auto' | 'interactive'>('auto');
  const [clock, setClock] = useState(0);
  const [replies, setReplies] = useState<Replies>({});
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [netError, setNetError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function run(f: File, m: 'auto' | 'interactive', c: number, r: Replies) {
    setBusy(true); setNetError(null);
    try {
      const fd = new FormData();
      fd.append('file', f, f.name);
      fd.append('mode', m);
      fd.append('clock', String(m === 'auto' ? 2 : c));
      fd.append('replies', JSON.stringify(r));
      const res = await fetch('/api/run', { method: 'POST', body: fd });
      const data = await res.json();
      setResult(data);
    } catch {
      setNetError('The server could not be reached. Check your connection and run it again.');
    } finally {
      setBusy(false);
    }
  }

  function start(f: File | null) {
    if (!f) return;
    setFile(f); setReplies({}); setOpen(null); setDraft('');
    const c = 0; setClock(c);
    run(f, mode, c, {});
  }

  function advance(to: number) {
    if (!file) return;
    setClock(to);
    run(file, 'interactive', to, replies);
  }

  function sendReply(inviteId: string) {
    if (!file || !draft.trim()) return;
    const next = { ...replies, [inviteId]: [...(replies[inviteId] || []), { text: draft.trim(), at: clock }] };
    setReplies(next); setDraft('');
    run(file, 'interactive', clock, next);
  }

  const threads = result?.threads || [];
  const openThread = threads.find((t) => t.invite_id === open) || null;
  const escalations = (result?.manager_emails || []).filter((e) => e.kind === 'escalation');
  const summaryEmail = (result?.manager_emails || []).find((e) => e.kind === 'summary');
  const errorEmail = (result?.manager_emails || []).find((e) => e.kind === 'upload_error');
  const interactive = mode === 'interactive' && result?.ok;

  const grouped = useMemo(() => {
    const g: Record<string, Issue[]> = {};
    (result?.errors || []).forEach((e) => { (g[e.sheet] ||= []).push(e); });
    return g;
  }, [result]);

  return (
    <main className="page">
      <header className="masthead">
        <div className="brand">
          <svg viewBox="0 0 32 32" aria-hidden="true" className="leaf"><path d="M27 5C14 5 6 11 6 21c0 2 .5 4 1.4 5.6C9 18 15 13 22 11c-6 3.5-10.5 9-12.4 16.4C11 28.5 13 29 15 29c9 0 13-9 12-24z" /></svg>
          <span>Glowleaf</span>
        </div>
        <p className="tag">Creator outreach</p>
      </header>

      <section className="intro">
        <h1>Upload the roster. Hear back once.</h1>
        <p>Glowleaf invites every creator at their standard fee, negotiates within the approved maximum, chases non-replies once, and sends you one summary when every invitation is settled.</p>
      </section>

      <section className="upload">
        <div
          className={`drop ${drag ? 'drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); start(e.dataTransfer.files?.[0] || null); }}
        >
          <input ref={inputRef} id="file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr" onChange={(e) => { start(e.target.files?.[0] || null); e.target.value = ''; }} />
          <p className="drop-title">{file ? file.name : 'Drop the roster here'}</p>
          <p className="drop-sub">Excel (.xlsx) with a Creators sheet and an Invitations sheet</p>
          <button className="btn primary" onClick={() => inputRef.current?.click()} disabled={busy}>{busy ? 'Processing…' : file ? 'Upload another roster' : 'Choose roster file'}</button>
        </div>
        <div className="options">
          <fieldset>
            <legend>How should this run go?</legend>
            <label className={mode === 'auto' ? 'on' : ''}>
              <input type="radio" name="mode" checked={mode === 'auto'} onChange={() => setMode('auto')} />
              <span><b>Full run</b>Runs the whole two-hour window at once, using any replies in the sheet, and sends the summary.</span>
            </label>
            <label className={mode === 'interactive' ? 'on' : ''}>
              <input type="radio" name="mode" checked={mode === 'interactive'} onChange={() => setMode('interactive')} />
              <span><b>Step through</b>Type creator replies yourself and move the clock forward hour by hour.</span>
            </label>
          </fieldset>
          <a className="template" href="/api/template">Download the roster template</a>
          {file && <button className="btn ghost" disabled={busy} onClick={() => start(file)}>Run this file again</button>}
        </div>
      </section>

      {netError && <div className="banner bad" role="alert">{netError}</div>}

      {result && !result.ok && (
        <section className="rejected" role="alert" id="validation-errors">
          <h2>This roster can’t be sent</h2>
          <p className="lead">{result.errors.length} problem{result.errors.length === 1 ? '' : 's'} found. <b>No emails went to any creator.</b> Fix these in the Excel file and upload it again.</p>
          {Object.entries(grouped).map(([sheet, list]) => (
            <div key={sheet} className="err-group">
              <h3>{sheet === '-' ? 'File' : `${sheet} sheet`}</h3>
              <ul>{list.map((e, i) => <li key={i} data-field={e.field}>{e.row ? <span className="row">Row {e.row}</span> : null}{e.message}</li>)}</ul>
            </div>
          ))}
          {errorEmail ? (
            <p className="note">The manager was notified at {result.manager_emails.filter((e) => e.kind === 'upload_error').map((e) => e.to).join(', ')}.</p>
          ) : (
            <p className="note">No valid manager email was found in the file, so this report is shown here only.</p>
          )}
        </section>
      )}

      {result && result.ok && (
        <>
          <section className="status">
            <div className="status-head">
              <h2>{result.stage === 'complete' ? 'Every invitation is accounted for' : 'Outreach in progress'}</h2>
              <p>{threads.length} invitation{threads.length === 1 ? '' : 's'}, {result.creator_emails_sent} email{result.creator_emails_sent === 1 ? '' : 's'} sent to creators, clock at {clockLabel(result.clock)}</p>
            </div>
            <div className="strip" role="img" aria-label={ORDER.filter((s) => result.counts[s]).map((s) => `${result.counts[s]} ${STATUS_LABEL[s]}`).join(', ')}>
              {[...threads].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)).map((t) => (
                <button key={t.invite_id} className={`seg s-${t.status}`} title={`${t.invite_id}: ${STATUS_LABEL[t.status]}`} onClick={() => setOpen(t.invite_id)} />
              ))}
            </div>
            <ul className="legend">
              {ORDER.filter((s) => result.counts[s]).map((s) => <li key={s}><i className={`dot s-${s}`} />{result.counts[s]} {STATUS_LABEL[s].toLowerCase()}</li>)}
            </ul>
            {interactive && (
              <div className="clock">
                <p>Simulated clock: <b>{clockLabel(clock)}</b></p>
                <button className="btn" disabled={busy || clock >= 1} onClick={() => advance(1)}>Move to T+1:00 and send reminders</button>
                <button className="btn" disabled={busy || clock >= 2} onClick={() => advance(2)}>Move to T+2:00 and close the window</button>
              </div>
            )}
            {result.warnings.length > 0 && (
              <div className="banner warn"><b>Worth checking:</b><ul>{result.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul></div>
            )}
          </section>

          <section className="grid">
            <div className="list">
              <h2>Invitations</h2>
              <table>
                <thead><tr><th>Invite</th><th>Creator</th><th>Status</th><th className="num">Fee</th></tr></thead>
                <tbody>
                  {threads.map((t) => (
                    <tr key={t.invite_id} className={open === t.invite_id ? 'sel' : ''} onClick={() => { setOpen(t.invite_id); setDraft(''); }} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(t.invite_id); }}>
                      <td className="id">{t.invite_id}</td>
                      <td><span className="nm">{t.creator_name}</span><span className="why">{t.reason || `Offer on the table: ${inr(t.current_offer)}`}</span></td>
                      <td><span className={`chip s-${t.status}`}>{STATUS_LABEL[t.status]}</span></td>
                      <td className="num">{t.final_fee !== null ? inr(t.final_fee) : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <aside className="panel">
              {openThread ? (
                <div className="thread">
                  <div className="thread-head">
                    <h2>{openThread.invite_id} with {openThread.creator_name}</h2>
                    <p>{openThread.campaign}. Standard {inr(openThread.standard_fee)}, approved max {inr(openThread.max_fee)}.</p>
                  </div>
                  <ol className="mails">
                    {openThread.emails.map((e) => (
                      <li key={e.id} className={e.direction}>
                        <div className="meta"><span>{e.direction === 'in' ? openThread.creator_name : 'Glowleaf'}</span><span>{clockLabel(e.at)}</span></div>
                        <p className="subj">{e.subject}</p>
                        <pre>{e.body}</pre>
                      </li>
                    ))}
                  </ol>
                  {interactive && openThread.status === 'AWAITING_REPLY' && (
                    <div className="compose">
                      <label htmlFor="reply">Reply as {openThread.creator_name}</label>
                      <textarea id="reply" rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. I'd love to, but my rate is ₹15,000" />
                      <button className="btn primary" disabled={busy || !draft.trim()} onClick={() => sendReply(openThread.invite_id)}>Send creator reply</button>
                    </div>
                  )}
                  {openThread.status !== 'AWAITING_REPLY' && <p className="closed">{openThread.reason}</p>}
                </div>
              ) : (
                <div className="empty"><p>Select an invitation to read the full email thread.</p></div>
              )}
            </aside>
          </section>

          <section className="inbox">
            <h2>Manager’s inbox</h2>
            {escalations.length === 0 && !summaryEmail && <p className="muted">Nothing yet. The summary arrives once every invitation is settled.</p>}
            {escalations.map((e) => (
              <article key={e.id} className="mail esc">
                <div className="meta"><span>To {e.to}</span><span>{clockLabel(e.at)}</span></div>
                <p className="subj">{e.subject}</p>
                <pre>{e.body}</pre>
              </article>
            ))}
            {summaryEmail && (
              <article className="mail sum" id="summary">
                <div className="meta"><span>To {summaryEmail.to}</span><span>{clockLabel(summaryEmail.at)}</span></div>
                <p className="subj">{summaryEmail.subject}</p>
                <pre id="summary-text">{summaryEmail.body}</pre>
                <button className="btn ghost small" onClick={() => navigator.clipboard?.writeText(summaryEmail.body)}>Copy summary</button>
              </article>
            )}
          </section>
          <p className="foot">Replies are read by {result.classifier}. Fee limits are enforced by fixed rules, never by the AI. All email is simulated.</p>
        </>
      )}
    </main>
  );
}
