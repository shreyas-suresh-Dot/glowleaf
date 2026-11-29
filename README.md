# Glowleaf creator outreach

Upload a campaign roster (Excel) and the app invites every creator, negotiates fees within the approved limits, chases non-replies once, escalates out-of-brief requests to the brand manager, and sends one **Creator outreach summary** when every invitation is settled. Email is simulated inside the app.

## Using it
1. Open the app and upload the roster `.xlsx` (download the template from the link on the page).
2. **Full run** (default) runs the whole two-hour window at once and shows the summary.
   **Step through** lets you type creator replies yourself and move the clock to T+1:00 (reminders) and T+2:00 (window closes).

### Roster format
- `Creators`: `creator_id, name, email, niche, standard_fee, max_fee`
- `Invitations`: `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email`
- Optional for testing: `reply_1`, `reply_2`, `reply_3` columns on Invitations hold simulated creator replies, used in order.

## Rules enforced
- Offer the standard fee. Agree to any ask up to the approved maximum.
- Ask above the maximum: counter once at the maximum, never higher. Still too high: polite no.
- A deal exists only when the creator clearly says yes to a specific fee.
- Exclusivity or ad-usage requests the brief doesn't mention: neither agree nor refuse; email the manager `ESCALATION [INV-xxx]`.
- Unclear reply: ask once; still unclear = no. No reply: one reminder, then `NO_RESPONSE`. "Stop emailing me": never emailed again.
- Every creator email subject starts with `[INV-xxx]`.
- Invalid file (missing sheet, unknown creator, creator with no email, no manager email, bad fees, duplicates, bad dates): the manager is told exactly what is wrong and **nothing goes to creators**.

Summary format:
```
INV-001 | CONFIRMED | 12000
INV-002 | DECLINED | -
INV-003 | NO_RESPONSE | -
INV-004 | ESCALATED | -
```

## API
`POST /api/run` with `multipart/form-data`, the `.xlsx` in a field such as `file`. Optional fields: `mode` (`auto` default, or `interactive`), `clock` (0 to 2), `replies` (JSON `{"INV-001":[{"text":"yes","at":0}]}`). Returns JSON with `ok`, `stage`, `errors`, `threads`, `manager_emails`, `outbox` and `summary_text`.

## AI
Creator replies are read by Gemini (`GEMINI_API_KEY` environment variable). If the key is missing or the call fails, a rule-based reader takes over so the app keeps working. The AI only reads replies; all fee decisions are fixed code in `lib/engine.ts`.

## Project layout
All source files sit at the top level of the repo (GitHub web uploads stay flat). `organize.mjs` runs before every build, dev or test command and copies them into the folders Next.js expects: `app/` (page, layout, styles, API routes) and `lib/` (parser, negotiation engine, reply classifier).

## Run locally
```
npm install
cp .env.example .env.local   # add your Gemini key
npm run dev
npm test                     # engine scenario tests
```
