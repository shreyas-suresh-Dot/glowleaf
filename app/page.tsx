'use client';
import { useEffect, useMemo, useRef, useState } from 'react';

type Issue = { sheet: string; row: number | null; field: string; message: string };
type Email = { id: string; at: number; from: string; to: string; subject: string; body: string; invite_id: string | null; kind: string; direction: 'in' | 'out' };
type Thread = { invite_id: string; creator_id: string; creator_name: string; creator_email: string; campaign: string; status: string; final_fee: number | null; reason: string; standard_fee: number; max_fee: number; current_offer: number; emails: Email[]; log: string[] };
type RowCheck = { sheet: string; row: number; label: string; ok: boolean; problems: string[] };
type Result = { ok: boolean; stage: 'rejected' | 'in_progress' | 'complete'; clock: number; errors: Issue[]; warnings: Issue[]; row_checks?: RowCheck[]; partial?: boolean; threads: Thread[]; manager_emails: Email[]; outbox: Email[]; summary_text: string | null; counts: Record<string, number>; creator_emails_sent: number; classifier: string };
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
  const [demo, setDemo] = useState(false);
  const [practice, setPractice] = useState(false);
  const [sendValid, setSendValid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const liveInputRef = useRef<HTMLInputElement>(null);
  const [liveInfo, setLiveInfo] = useState<{ configured: boolean; gmail: string | null } | null>(null);
  const [liveId, setLiveId] = useState<string | null>(null);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const [liveMeta, setLiveMeta] = useState<{ elapsed_hours: number; sent_count: number; last_error: string | null; time_scale: number } | null>(null);

  useEffect(() => {
    fetch('/api/live/status', { cache: 'no-store' }).then((r) => r.json()).then(setLiveInfo).catch(() => setLiveInfo(null));
    const g = new URLSearchParams(window.location.search).get('gmail');
    if (g) {
      const msg: Record<string, string> = { connected: 'Gmail connected.', denied: 'Gmail sign-in was cancelled.', badstate: 'Sign-in could not be verified. Try again.', norefresh: 'Google did not return a long-lived login. Remove Glowleaf at myaccount.google.com/permissions and connect again.', failed: 'Gmail sign-in failed. Try again.' };
      setLiveNote(msg[g] || null);
      window.history.replaceState({}, '', '/');
    }
    const saved = window.localStorage.getItem('glowleaf_live_id');
    if (saved) setLiveId(saved);
  }, []);

  useEffect(() => {
    if (!liveId) return;
    let stop = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/live/status?id=${liveId}`, { cache: 'no-store' });
        const data = await res.json();
        if (stop) return;
        if (data.live) { setResult(data); setLiveMeta(data.live); if (data.stage === 'complete') { stop = true; window.clearInterval(t); } }
        else if (data.error) setLiveNote(data.error);
      } catch { /* try again on the next tick */ }
    };
    const t = window.setInterval(poll, 15000);
    poll();
    return () => { stop = true; window.clearInterval(t); };
  }, [liveId]);

  async function startLive(f: File | null) {
    if (!f) return;
    setBusy(true); setNetError(null); setLiveNote(null); setResult(null); setLiveMeta(null);
    try {
      const fd = new FormData(); fd.append('file', f, f.name);
      if (sendValid) fd.append('partial', '1');
      const res = await fetch('/api/live/start', { method: 'POST', body: fd });
      const data = await res.json();
      if (data.live) { setResult(data); setLiveMeta(data.live); setLiveId(data.live.id); window.localStorage.setItem('glowleaf_live_id', data.live.id); }
      else if (data.stage === 'rejected') { setResult(data); setLiveId(null); window.localStorage.removeItem('glowleaf_live_id'); setLiveNote('The roster has problems. The manager has been emailed what is wrong, and nothing went to creators.'); }
      else setLiveNote(data.error || 'Could not start the live run.');
    } catch { setNetError('The server could not be reached. Try again.'); }
    finally { setBusy(false); }
  }

  async function run(f: File, m: 'auto' | 'interactive', c: number, r: Replies) {
    setBusy(true); setNetError(null);
    try {
      const fd = new FormData();
      fd.append('file', f, f.name);
      fd.append('mode', m);
      fd.append('clock', String(m === 'auto' ? 2 : c));
      fd.append('replies', JSON.stringify(r));
      if (sendValid) fd.append('partial', '1');
      const res = await fetch('/api/run', { method: 'POST', body: fd });
      const data = await res.json();
      setResult(data);
    } catch {
      setNetError('The server could not be reached. Check your connection and run it again.');
    } finally {
      setBusy(false);
    }
  }

  function start(f: File | null, isDemo = false) {
    if (!f) return;
    setDemo(isDemo);
    setFile(f); setReplies({}); setOpen(null); setDraft('');
    const c = 0; setClock(c);
    run(f, mode, c, {});
  }

  async function loadDemo() {
    setBusy(true); setNetError(null);
    try {
      const res = await fetch('/api/template?demo=1', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      start(new File([blob], 'Glowleaf_Demo_Roster.xlsx', { type: blob.type }), true);
    } catch {
      setBusy(false);
      setNetError('The demo data could not be loaded. Please try again.');
    }
  }

  function togglePractice(on: boolean) {
    setPractice(on); setMode("auto"); setResult(null); setFile(null); setDemo(false); setLiveNote(null); setNetError(null);
  }

  // Real emails are the default; the practice run is only used when it is switched on.
  function handleFile(f: File | null) {
    if (!f) return;
    if (practice) return start(f);
    if (!liveInfo?.gmail) { setLiveNote("Connect Gmail first, so the emails can be sent."); return; }
    startLive(f);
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

  const fileIssues = (result?.errors || []).filter((e) => e.row === null);
  const checks = result?.row_checks || [];
  const bySheet = useMemo(() => {
    const g: Record<string, RowCheck[]> = {};
    checks.forEach((r) => { (g[r.sheet] ||= []).push(r); });
    return g;
  }, [checks]);
  const okRows = checks.filter((r) => r.ok).length;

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
          onDrop={(e) => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files?.[0] || null); }}
        >
          <input ref={inputRef} id="file" name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr" onChange={(e) => { handleFile(e.target.files?.[0] || null); e.target.value = ''; }} />
          <p className="drop-title">{file && practice ? file.name : 'Drop the roster here'}</p>
          <p className="drop-sub">Excel (.xlsx) with a Creators sheet and an Invitations sheet</p>
          {!practice && (
            <p className="drop-sub" id="live-status">
              {!liveInfo ? 'Checking email connection…'
                : !liveInfo.configured ? 'Email sending is not set up on this server yet. Use the practice run below.'
                : liveInfo.gmail ? <>Real emails will be sent to the creators in the file from <b>{liveInfo.gmail}</b>, and their replies are handled automatically.</>
                : 'Connect the Gmail account that will send the invitations and receive creator replies.'}
            </p>
          )}
          <div className="drop-actions">
            {!practice && liveInfo?.configured && !liveInfo.gmail && <a className="btn primary" href="/api/auth/login">Connect Gmail</a>}
            {(practice || liveInfo?.gmail) && (
              <button className="btn primary" onClick={() => inputRef.current?.click()} disabled={busy}>
                {busy ? 'Working…' : practice ? (file ? 'Upload another roster' : 'Choose roster file') : 'Upload roster and email creators'}
              </button>
            )}
            {practice && <button className="btn" id="demo-button" onClick={loadDemo} disabled={busy}>Try it with demo data</button>}
          </div>
          {!practice && liveInfo?.gmail && <p className="drop-sub"><a href="/api/auth/login">Reconnect Gmail</a></p>}
        </div>
        <div className="options">
          <label className={`practice ${practice ? 'on' : ''}`}>
            <input type="checkbox" checked={practice} onChange={(e) => togglePractice(e.target.checked)} />
            <span><b>Practice run (no emails sent)</b>Simulates the whole negotiation inside the app, for trying the rules out.</span>
          </label>
          {practice && (
            <fieldset>
              <legend>How should the practice run go?</legend>
              <label className={mode === 'auto' ? 'on' : ''}>
                <input type="radio" name="mode" checked={mode === 'auto'} onChange={() => setMode('auto')} />
                <span><b>Full run</b>Runs the whole two-hour window at once, using any replies in the sheet, and shows the summary.</span>
              </label>
              <label className={mode === 'interactive' ? 'on' : ''}>
                <input type="radio" name="mode" checked={mode === 'interactive'} onChange={() => setMode('interactive')} />
                <span><b>Step through</b>Type creator replies yourself and move the clock forward hour by hour.</span>
              </label>
            </fieldset>
          )}
          <label className={`send-valid ${sendValid ? 'on' : ''}`}>
            <input type="checkbox" id="send-valid" checked={sendValid} onChange={(e) => setSendValid(e.target.checked)} />
            <span><b>Send to valid rows anyway <em className="tag-new">New</em></b>Off by default: any mistake in the file stops every email. When on, correct invitations go out and the manager still gets the full list of problems.</span>
          </label>
          <a className="template" href="/api/template">Download the roster template</a>
          {practice && file && <button className="btn ghost" disabled={busy} onClick={() => start(file)}>Run this file again</button>}
          {!practice && liveMeta && <p>Live run: T+{liveMeta.elapsed_hours.toFixed(2)}h of 2h · {liveMeta.sent_count} email{liveMeta.sent_count === 1 ? '' : 's'} sent{liveMeta.time_scale !== 1 ? ` · clock x${liveMeta.time_scale}` : ''}. Checking for replies automatically.</p>}
          {!practice && liveMeta?.last_error && <p role="alert"><b>Problem:</b> {liveMeta.last_error}</p>}
        </div>
      </section>
      {liveNote && <div className="banner demo" role="status">{liveNote}</div>}

      {netError && <div className="banner bad" role="alert">{netError}</div>}

      {demo && result && (
        <div className="banner demo" role="status" id="demo-loaded">
          <b>Demo data loaded.</b> 8 sample creators with replies that cover every outcome: confirmed, negotiated, escalated, declined, opted out and no response. <a href="/api/template?demo=1">Download the demo file</a> to see what was uploaded.
        </div>
      )}

      {result && (!result.ok || result.partial) && (
        <section className={result.partial ? 'rejected partial' : 'rejected'} role="alert" id="validation-errors">
          <h2>{result.partial ? 'Some rows have problems' : 'This roster can’t be sent'}</h2>
          {result.partial
            ? <p className="lead">{result.errors.length} problem{result.errors.length === 1 ? '' : 's'} found. <b>Only the {threads.length} valid invitation{threads.length === 1 ? '' : 's'} went out</b>; rows with problems were not sent. The manager has the full list below.</p>
            : <p className="lead">{result.errors.length} problem{result.errors.length === 1 ? '' : 's'} found. <b>No emails went to any creator.</b> Fix these in the Excel file and upload it again.</p>}
          {fileIssues.length > 0 && (
            <div className="err-group">
              <h3>File problems</h3>
              <ul>{fileIssues.map((e, i) => <li key={i} data-field={e.field}>{e.sheet !== '-' ? <span className="row">{e.sheet}</span> : null}{e.message}</li>)}</ul>
            </div>
          )}
          {checks.length > 0 && <p className="tally"><b>{okRows}</b> of {checks.length} rows are correct, <b>{checks.length - okRows}</b> have problems.</p>}
          {Object.entries(bySheet).map(([sheet, rows]) => (
            <div key={sheet} className="err-group">
              <h3>{sheet} sheet</h3>
              <div className="check-wrap">
                <table className="checks">
                  <thead><tr><th>Row</th><th>Entry</th><th>Result</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.row} className={r.ok ? 'good' : 'badrow'} data-ok={r.ok ? 'true' : 'false'}>
                        <td className="rn">{r.row}</td>
                        <td>{r.label}</td>
                        <td>{r.ok ? <span className="okmark">✓ Correct</span> : (
                          <><span className="badmark">✗ {r.problems.length} problem{r.problems.length === 1 ? '' : 's'}</span><ul className="probs">{r.problems.map((p, i) => <li key={i}>{p}</li>)}</ul></>
                        )}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
              {checks.length > 0 && !result.partial && <p className="allgood" id="file-check">✓ File check passed: all {checks.length} rows are correct.</p>}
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
