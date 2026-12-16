import type { Turn } from '../assistant.ts';
import { tokenize } from '../knowledge/text.ts';

/**
 * Fitting an outside answer into the conversation, on the Bevel, so the conversation goes nowhere.
 * The small model never rewords what came back: asked to, gemma3:4b turned "mostly in people who
 * rarely drink it" into "mostly in you", and invented judgements and sources (30 Nov 2026,
 * docs/DELEGATION.md). It only works out what a question refers to, checked by fixed rules.
 */

const REFERS = /\b(it|its|that|this|those|these|they|them|their|theirs|there|he|she|him|his|her|hers|ones?|same|instead)\b/i;
const REFUSAL = /\b(isn['’]t|not|don['’]t have|doesn['’]t)\b[^.]{0,60}\b(library|knowledge pack|information|notes)\b/i;
const WEB_MARK = '(From the web) ';

const stem = (w: string) => (/\d/.test(w) ? w : w.replace(/(ing|ed|er|ies|es|s|e|y)$/, ''));
const words = (t: string) => new Set(tokenize(t).map(stem));
const plain = (t: string) => t.replace(/\s?\[\d+(?:\s*,\s*\d+)*\]/g, '').replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim();

/** Earlier turns without the question itself, or "it isn't in your library" replies (the model copies those). */
export function earlier(history: Turn[], question: string): Turn[] {
  const kept = history
    // A refusal and a web answer can share a turn, so it's dropped by the paragraph.
    .map((t) => (t.role === 'assistant' ? { ...t, text: t.text.split(/\n{2,}/).filter((p) => p.length >= 200 || p.startsWith(WEB_MARK) || !REFUSAL.test(p)).join('\n\n') } : t))
    .filter((t) => t.text.trim());
  while (kept.length && kept[kept.length - 1].role === 'user' && kept[kept.length - 1].text.trim() === question.trim()) kept.pop();
  return kept.slice(-6);
}

/** Only a question that leans on the chat is touched: "How much is it?", "And Texas?" */
export const leansOnChat = (question: string): boolean => REFERS.test(question) || question.trim().split(/\s+/).length <= 3;

export const RESOLVE_PROMPT = [
  'Replace words like "it", "that", "they" or "there" in the last question with the full name of what they mean in the conversation, and name the topic if it is missing.',
  'Change nothing else. Add no facts, numbers, reasons or names of people. If nothing needs replacing, repeat the question exactly. Reply with the question only.',
  'Example',
  "Owner: What is my dentist's name?",
  'Bevel: Dr. Park, at Lakeside Dental.',
  'Last question: How much do they charge for a cleaning?',
  'Reply: How much do dentists charge for a cleaning?',
  'Example',
  'Owner: What did the roofer quote for the roof?',
  'Bevel: $6,000.',
  'Last question: Is that normal?',
  'Reply: Is that quote for a roof normal?',
  'Example',
  'Owner: When is my car inspection sticker due?',
  'Bevel: It is due in June.',
  'Last question: What happens if I forget it?',
  'Reply: What happens if I forget my car inspection sticker?',
  'Example',
  'Owner: When does my lease end?',
  'Bevel: Your lease ends in June.',
  'Last question: What is the tallest mountain?',
  'Reply: What is the tallest mountain?',
].join('\n');

export const resolveInput = (turns: Turn[], question: string): string =>
  `${turns.map((t) => `${t.role === 'user' ? 'Owner' : 'Bevel'}: ${plain(t.text.replaceAll(WEB_MARK, '')).slice(0, 400)}`).join('\n')}\nLast question: ${question}`;

/** The model's version if it kept every word that matters and added only words from the chat; else the question as it was. */
export function checkResolved(question: string, out: string, turns: Turn[]): string {
  const line = (out.split('\n').map((l) => l.trim()).find(Boolean) ?? '').replace(/^(reply|question)\s*:\s*/i, '').replace(/^["“*]+|["”*]+$/g, '').trim();
  if (!line || line.length > question.length + 90) return question;
  const [q, r] = [words(question), words(line)];
  const chat = words(turns.map((t) => t.text).join(' '));
  const references = words('it its that this those these they them their theirs there he she him his her hers one ones same instead');
  if ([...q].some((w) => !r.has(w) && !references.has(w))) return question;
  if ([...r].some((w) => !q.has(w) && !chat.has(w))) return question;
  // An amount from the owner's notes is never needed to look something up.
  if ([...r].some((w) => /^\d+$/.test(w) && !q.has(w))) return question;
  return line;
}

/** Words the fuller question took from the library's answers: not the owner's own words, and not from the web. */
export function fromLibrary(resolved: string, question: string, turns: Turn[]): string[] {
  const open = words(
    [question, ...turns.flatMap((t) => (t.role === 'user' ? [t.text] : t.text.split(WEB_MARK).slice(1)))].join(' '),
  );
  return [...new Set((resolved.match(/[\p{L}\p{N}][\p{L}\p{N}'’&-]*/gu) ?? []).filter((w) => [...words(w)].some((x) => !open.has(x))))];
}

/** Words that came from web answers in the chat: public already. */
export const fromWeb = (turns: Turn[]): Set<string> => new Set(turns.flatMap((t) => (t.role === 'assistant' ? t.text.split(WEB_MARK).slice(1) : [])).join(' ').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’&-]*/gu) ?? []);

/** Sentences Bevel said earlier that can stand alone, newest first. */
export function saidBefore(turns: Turn[]): string[] {
  return turns
    .filter((t) => t.role === 'assistant')
    .reverse()
    .flatMap((t) => plain(t.text.replaceAll(WEB_MARK, '')).split(/(?<=[.!?])\s+(?=\p{Lu})/u))
    .map((s) => s.trim())
    .filter((s) => s.length >= 20 && s.length <= 180 && /[.!]$/.test(s) && !/^(it|that|this|they|these|those|he|she|here|there|yes|no|so|but|and|however|earlier)\b/i.test(s) && !REFUSAL.test(s))
    .slice(0, 12);
}

/** Below this, an earlier sentence isn't about the question (unrelated pairs measured 0.30; real ones 0.44 and up). */
export const LEAD_MIN = 0.43;

export function similarity(v: number[], w: number[]): number {
  let [d, a, b] = [0, 0, 0];
  v.forEach((x, k) => {
    d += x * w[k];
    a += x * x;
    b += w[k] * w[k];
  });
  return d / Math.sqrt(a * b || 1);
}

export function bestLead(sentences: string[], question: number[], vectors: number[][]): string | null {
  let best: string | null = null;
  let top = LEAD_MIN;
  vectors.forEach((v, i) => {
    const sim = similarity(v, question);
    if (sim > top) [top, best] = [sim, sentences[i]];
  });
  return best;
}

/** Not when the answer says it already. */
export function leadFor(answer: string, lead: string | null): string | null {
  if (!lead) return null;
  const [l, a] = [words(lead), words(answer)];
  return [...l].filter((w) => a.has(w)).length / (l.size || 1) > 0.75 ? null : lead;
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const PHONE = /\+?\d[\d\s().-]{6,}\d/g;
/** Never offered, however close: what opens things, or identifies someone. */
const SECRET = /\b(passwords?|passcodes?|passphrase|pin( code| number)?|(gate|door|alarm|safe|entry|access|security|verification|wi-?fi|recovery|backup) (codes?|keys?|password)|api keys?|secret keys?|private keys?|seed phrase|cvv|cvc|ssn|social security|passport (no|number)|licen[cs]e (no|number)|(account|routing|card|policy|member|iban|sort code) (no|number|#)|iban|swift code)\b/i;

/** Email addresses and phone numbers, or other long numbers. A date isn't one. */
export function contactsIn(text: string, phones = true): string[] {
  const t = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  return [...new Set([...(t.match(EMAIL) ?? []), ...(phones ? (t.match(PHONE) ?? []) : [])])];
}

export const unsendable = (text: string) => contactsIn(text).length > 0 || SECRET.test(text);

const ASKS = /\?$|^(what|when|where|which|who|whose|why|how|is|are|was|were|do|does|did|can|could|should|would|will|am|have|has|best|compare|find|search|look)\b/i;

/** Something stated in the chat. */
export interface Said {
  text: string;
  from: 'you' | 'bevel' | 'web';
}

/** Everything stated in the chat, oldest first, as it was said. */
export function contextLines(turns: Turn[], question: string): Said[] {
  const asked = words(question);
  const out: Said[] = [];
  const add = (text: string, from: Said['from']) => {
    const w = words(text);
    // Not contact details or a secret, and nothing the question or another line says already.
    if (text.length < 12 || text.length > 300 || unsendable(text) || !w.size || covered(w, asked) || out.some((l) => covered(w, words(l.text)))) return;
    out.push({ text, from });
  };
  for (const t of turns) {
    if (t.role === 'user') {
      // A question says nothing to pass on; what the owner stated does.
      if (!ASKS.test(t.text.trim())) add(plain(t.text), 'you');
      continue;
    }
    const [own, ...web] = t.text.split(WEB_MARK);
    for (const s of sentencesOf(own)) add(s, 'bevel');
    for (const s of sentencesOf(web.join('\n'))) add(s, 'web');
  }
  return out;
}

const covered = (w: Set<string>, by: Set<string>) => [...w].every((x) => by.has(x));

/** Sentences and list items that mean something without the one before. */
export const sentencesOf = (text: string): string[] =>
  text
    .split('\n')
    .flatMap((l) => plain(l.replace(/^\s*([-*•]|\d{1,2}[.)])\s+/, '')).split(/(?<=[.!?])\s+(?=\p{Lu})/u))
    .map((s) => s.trim())
    .filter((s) => s.length >= 20 && !s.endsWith(':') && !s.endsWith('?') && !/^(it|that|this|they|these|those|he|she|here|there|yes|no|so|but|and|however|earlier)\b/i.test(s) && !REFUSAL.test(s));
