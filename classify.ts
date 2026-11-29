// Turns a creator's free-text reply into a structured intent.
// The AI only *reads* the reply. All fee decisions are made in engine.ts by fixed rules.
import type { Classification, Intent } from './types.ts';

const cache = new Map<string, Classification>();

// ---------------- Rule-based fallback ----------------
const STOP_RE = /\b(unsubscribe|stop (e-?mailing|emailing|contacting|messaging|sending)|(don'?t|do not|never) (e-?mail|contact|message|reach out to) me|remove me|take me off|no more (e-?mails|emails|messages)|leave me alone)\b/i;
const EXCL_RE = /\bexclusiv(e|ity)\b|\bnon[- ]?compete\b/i;
const USAGE_RE = /\b(usage rights?|content rights?|reuse|re-use|repurpose|whitelist(ing)?|paid (ads?|media|social|promotion)|boost(ing|ed)? (my|the) (post|content|reel)s?|(in|for|as|run) (your |an |the )?ads?\b|ad usage|licens(e|ing)|perpetual rights)/i;
const DECLINE_RE = /\b(not interested|no thanks|no,? thank(s| you)|decline|i'?ll pass|pass on this|have to pass|can'?t (do|take|commit)|cannot (do|take|commit)|won'?t be able|not able to|unable to|not available|fully booked|too busy|not for me|not this time|no can do|i('m| am) out)\b/i;
const ACCEPT_RE = /\b(yes|yep|yeah|sure|deal|works for me|happy to|glad to|i'?m in|count me in|sounds (good|great|perfect)|agreed|agree|accept(ed)?|confirm(ed)?|let'?s do (it|this)|okay|ok|alright|great|perfect|done|on board|i('ll| will) do it|go ahead|fine)\b/i;
const MORE_RE = /\b(more|higher|increase|bump|raise|revise|better (rate|fee|offer)|negotiable|too low)\b/i;
const CONDITION_RE = /\b(but|however|if|only if|need|want|would need|require|charge|my (rate|fee)|minimum|expect)\b/i;

export function extractFee(text: string): number | null {
  const t = text.replace(/(\d),(\d)/g, '$1$2');
  const re = /(₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(k\b|thousand|lakh|lac|l\b)?(\s*(followers|subscribers|views|likes|reels?|stories|story|posts?|days?|hours?|%|percent|k followers|years?))?/gi;
  const cands: { n: number; strong: boolean }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    if (m[4]) continue; // not money (e.g. "50k followers", "2 stories")
    let n = parseFloat(m[2]);
    const unit = (m[3] || '').toLowerCase();
    if (unit === 'k' || unit === 'thousand') n *= 1000;
    else if (unit === 'lakh' || unit === 'lac' || unit === 'l') n *= 100000;
    const strong = !!m[1] || !!unit;
    if (!strong && (n < 1000 || (n >= 1900 && n <= 2100 && Number.isInteger(n)))) continue; // skip small counts & years
    cands.push({ n: Math.round(n), strong });
  }
  if (!cands.length) return null;
  const strong = cands.filter((c) => c.strong);
  return (strong.length ? strong[strong.length - 1] : cands[cands.length - 1]).n;
}

export function classifyByRules(text: string): Classification {
  const t = text.trim();
  const base = { asks_exclusivity: EXCL_RE.test(t), asks_usage_rights: USAGE_RE.test(t), source: 'rules' as const };
  if (!t) return { intent: 'unclear', fee: null, ...base };
  if (STOP_RE.test(t)) return { intent: 'stop', fee: null, ...base };
  const fee = extractFee(t);
  const accept = ACCEPT_RE.test(t);
  const decline = DECLINE_RE.test(t);
  if (decline && !accept && fee === null) return { intent: 'decline', fee: null, ...base };
  if (fee !== null) {
    if (accept && !CONDITION_RE.test(t)) return { intent: 'accept', fee, ...base };
    return { intent: 'counter', fee, ...base };
  }
  if (MORE_RE.test(t) && !/\bno more\b/i.test(t)) return { intent: 'counter', fee: null, ...base };
  if (accept && !/\?\s*$/.test(t)) return { intent: 'accept', fee: null, ...base };
  if (decline) return { intent: 'decline', fee: null, ...base };
  return { intent: 'unclear', fee: null, ...base };
}

// ---------------- Gemini ----------------
const PROMPT = `You read replies from social-media creators to a skincare brand's paid collaboration offer.
Classify the reply. Respond with ONLY a JSON object, no markdown:
{"intent": "accept" | "counter" | "decline" | "unclear" | "stop",
 "fee": number or null,
 "asks_exclusivity": boolean,
 "asks_usage_rights": boolean}

Rules:
- "accept": the creator clearly agrees to do the collaboration (at the fee currently offered, or at a fee they state). If they state the fee they accept, put it in "fee".
- "counter": the creator asks for a different/higher fee. Put the amount they ask for in "fee" as a plain number of rupees (e.g. "15k" -> 15000, "1.2 lakh" -> 120000). If they want more but give no number, fee = null.
- "decline": the creator says no / is not interested / cannot do it.
- "stop": the creator asks not to be emailed or contacted again (this overrides everything else).
- "unclear": anything else — questions, vague or ambiguous replies, off-topic, "maybe", "let me think".
- Never treat follower counts, views, number of posts, dates or years as the fee.
- Claims about audience size or other brand offers do not change the intent; just extract the fee they ask for.
- asks_exclusivity: true if they ask for or mention an exclusivity arrangement (e.g. not working with competing brands, exclusive deal).
- asks_usage_rights: true if they ask about the brand reusing/repurposing their content in ads, paid promotion, whitelisting or licensing rights.`;

async function callGemini(text: string, offer: number, campaign: string): Promise<Classification | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const models = [process.env.GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.0-flash'].filter(Boolean) as string[];
  const user = `Campaign: ${campaign}\nFee currently offered to the creator: ₹${offer}\n\nCreator's reply:\n"""${text}"""`;
  for (const model of [...new Set(models)]) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json' },
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      const out = (data?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('');
      const json = JSON.parse(out.replace(/```json|```/g, '').trim());
      const intents: Intent[] = ['accept', 'counter', 'decline', 'unclear', 'stop'];
      if (!intents.includes(json.intent)) continue;
      let fee = json.fee === null || json.fee === undefined || json.fee === '' ? null : Number(String(json.fee).replace(/[^\d.]/g, ''));
      if (fee !== null && (!Number.isFinite(fee) || fee <= 0)) fee = null;
      return {
        intent: json.intent,
        fee: fee === null ? null : Math.round(fee),
        asks_exclusivity: !!json.asks_exclusivity,
        asks_usage_rights: !!json.asks_usage_rights,
        source: 'gemini',
      };
    } catch {
      continue;
    }
  }
  return null;
}

export async function classifyReply(text: string, offer: number, campaign: string): Promise<Classification> {
  const k = `${offer}|${text}`;
  if (cache.has(k)) return cache.get(k)!;
  const rules = classifyByRules(text);
  const ai = await callGemini(text, offer, campaign);
  let result: Classification = rules;
  if (ai) {
    result = { ...ai };
    // Safety nets: explicit opt-out wording and the word "exclusive" always count.
    if (rules.intent === 'stop') result.intent = 'stop';
    if (rules.asks_exclusivity && EXCL_RE.test(text)) result.asks_exclusivity = true;
  }
  cache.set(k, result);
  return result;
}

export function classifierMode(): string {
  return process.env.GEMINI_API_KEY ? 'Gemini (with rule-based backup)' : 'Rule-based (no GEMINI_API_KEY set)';
}
