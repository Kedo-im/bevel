import type { HiddenName } from '../../../shared/protocol.ts';
import { unsendable } from './context.ts';
import { EVERYDAY } from './words.ts';
import type { DataCategory } from '../../../shared/protocol.ts';
import { privacyOf } from '../knowledge/categories.ts';

/**
 * Bevel stands between its owner and an advanced model. The model says what it needs to know;
 * Bevel finds the passages that answer it, asks the owner for what isn't there, and hides who it's
 * about. The small model only says yes or no to a passage. Single lines failed on real documents
 * (PDF text is fragments), and answers in its own words invented facts ("you have 200 pre-orders").
 */
export interface Need {
  question: string;
  /** Likely answers, for when Bevel has to ask the owner. */
  options: string[];
}

export const NEEDS_MAX = 7;

/** Sent with the request alone, before anything from the library. */
export const NEEDS_INSTRUCTIONS = [
  'A private assistant called Bevel will ask you to do the request below for its owner. You know nothing about the owner; Bevel can look things up for you.',
  `List the facts you need so the result is specific to them and not generic: at most ${NEEDS_MAX}, most important first. Include what it is about, who it is for, the stage, the constraints and what is already decided, where they matter.`,
  'Each is one short, plain question to the owner, about one thing ("What are you launching?"), with 2 to 4 short likely answers.',
  'Never ask for a name, contact details, an address, an account or identity number, or a birth date. Do not ask what the request already says. If nothing more is needed, give an empty list.',
  'Reply with JSON only: {"needs":[{"question":"...","options":["...","..."]}]}',
].join('\n');

/** What the model said it needs. Anything malformed, or asking who the owner is, is dropped. */
export function parseNeeds(text: string): Need[] {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return [];
  let list: unknown;
  try {
    list = (JSON.parse(json) as { needs?: unknown }).needs;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: Need[] = [];
  for (const n of list as { question?: unknown; options?: unknown }[]) {
    const question = typeof n?.question === 'string' ? n.question.replace(/\s+/g, ' ').trim() : '';
    if (question.length < 8 || question.length > 140 || !question.endsWith('?') || IDENTITY.test(question) || out.some((o) => o.question.toLowerCase() === question.toLowerCase())) continue;
    const options = Array.isArray(n.options) ? [...new Set(n.options.filter((o): o is string => typeof o === 'string').map((o) => o.replace(/\s+/g, ' ').trim()))].filter((o) => o && o.length <= 60 && !/^(other|not sure|none of)/i.test(o)).slice(0, 4) : [];
    out.push({ question, options });
  }
  return out.slice(0, NEEDS_MAX);
}

const IDENTITY = /\b(your (full |legal |real |first |last )?name|phone number|e-?mail|home address|street address|password|account number|social security|passport|date of birth|birth ?date|ssn)\b/i;

/** "What are you launching?" → "What am I launching?", to ask the library. */
export function firstPerson(question: string): string {
  return question
    .replace(/\b(are) you\b/gi, 'am I')
    .replace(/\b(do|did|have|will|would|can|should|could|were) you\b/gi, (_, v: string) => `${v === 'were' ? 'was' : v} I`)
    .replace(/\byour\b/gi, 'my')
    .replace(/\byours\b/gi, 'mine')
    .replace(/\byou\b/gi, 'I');
}

/** The need that says what the request is about, which the others depend on. */
export const asksWhat = (need: string): boolean => /^what (are|is|were|do|does|will) (you|your|it|this|the)\b.{0,30}?\b(launch\w*|sell\w*|products?|company|business|startup|services?|project|offer\w*|build\w*|mak(e|ing)|working on|about|topic|subject|idea|pitch\w*|do)\b/i.test(need) && !/\b(stage|price|pric\w*|budget|goal|deadline|status|cost|date|target|audience|value|margin|plan|timeline|current\w*)\b/i.test(need);

/**
 * A passage as written, without lines that mustn't leave; the private ones apart. Every passage
 * from a sensitive category (Identity, Money, Health) is private; so is a note whose title
 * says it's private, for notes not yet sorted out of Knowledge. Secret ones (passwords) give nothing.
 */
export function passage(chunk: { title: string; heading: string | null; text: string; category?: DataCategory }): { text: string; secret: string } {
  const keep: string[] = [];
  const secret: string[] = [];
  const level = privacyOf(chunk.category);
  if (level === 'secret') return { text: '', secret: '' };
  const all = level === 'sensitive' || PRIVATE_NOTE.test(`${chunk.title} ${chunk.heading ?? ''}`);
  // Text from a PDF is broken into short lines mid-sentence: joined, it reads as written.
  const lines = chunk.text.split('\n');
  const wrapped = lines.length > 4 && lines.filter((l) => l.trim().length < 60 && !/[.!?:]$/.test(l.trim())).length > lines.length / 2;
  const body = wrapped ? chunk.text.replace(/\s*\n\s*/g, ' ') : chunk.text;
  for (const line of body.split('\n')) {
    const parts = line.split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter((p) => p.trim() && !unsendable(p));
    const open = all ? [] : parts.filter((p) => !SENSITIVE.test(p));
    if (open.length) keep.push(open.join(' ').trim());
    secret.push(...parts.filter((p) => !open.includes(p)).map((p) => p.trim()));
  }
  const head = chunk.heading ? `${chunk.heading}: ` : '';
  return { text: keep.length ? `${head}${keep.join('\n')}`.slice(0, PASSAGE_MAX) : '', secret: secret.length ? `${head}${secret.join(' ')}`.slice(0, PASSAGE_MAX) : '' };
}

const PRIVATE_NOTE = /\b(finances?|financial|personal|health|medical|allerg\w*|symptoms?|runway|savings|tax(es)?|salary|family|diary|journal|therapy|legal case)\b/i;

/** For "what is it about?": the passage that describes the thing itself. */
export const WHAT_CHECK_PROMPT = 'A request and a passage from the owner’s notes. Does the passage say what the owner’s own product, company or project is: what kind of thing it is, or what it does? A price, a decision, a call or someone else’s product does not count. Reply YES or NO only.';

export const PASSAGE_MAX = 900;
/** About a page and a half in all. */
export const PASSAGES_MAX = 7;

/** When the model can't be asked, what any request like this needs. Never asked of the owner. */
export function defaultNeeds(task?: string): Need[] {
  const base = ['What is it about: what is the product, project or situation?', 'Who is it for?', 'What stage is it at now?', 'What has already been decided?', 'What are the constraints: budget, time, rules?'];
  const more = task === 'write' ? ['Who is it written to, and what should it achieve?'] : task === 'plan' ? ['When should it happen?'] : [];
  return [...base, ...more].map((question) => ({ question, options: [] }));
}

/** Needs asked the owner first, since the rest is found by them. */
export const orderNeeds = <T extends { question: string }>(needs: T[]): T[] => [...needs.filter((n) => asksWhat(n.question)).slice(0, 1), ...needs.filter((n, i) => i !== needs.findIndex((x) => asksWhat(x.question)))];

/** Of every way tried, the small model is best at this: one passage, one question, yes or no. */
export const BRIEF_CHECK_PROMPT = 'A request, one question it depends on, and a passage from the owner’s notes. Does the passage tell you the answer to the question, for this request and not for something else? Think about meaning, not matching words. Reply YES or NO only.';

// ---- hiding who it's about

export const NAMES_PROMPT = [
  'List every name in the text of a person, a company or organisation, a named product, project or brand, and a public technology, standard, place or medicine. One per line, in this form, copied exactly. Ordinary words are not names.',
  'Example text: Ada Mensah from Northfold tested the Brightleaf Mini over Zigbee in Lagos. Price set at $20.',
  'PERSON: Ada Mensah',
  'COMPANY: Northfold',
  'PRODUCT: Brightleaf Mini',
  'PUBLIC: Zigbee',
  'PUBLIC: Lagos',
  'If there are none, reply NONE.',
].join('\n');

/** Set apart, or the small model does what the text asks instead of listing its names. */
export const namesInput = (text: string): string => `Text:\n"""\n${text}\n"""\nList its names only:`;

const KINDS = { person: 'Person', company: 'Company', product: 'Product' } as const;

/** Capitalised words inside a sentence, and runs of two or more anywhere. Words the notes also write small are ordinary. */
function capitalised(text: string, small: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  const ordinary = (w: string): boolean => (w.includes('-') && ordinary(w.split('-')[0])) || small.has(w.toLowerCase()) || ORDINARY.test(w) || STARTERS.test(w) || EVERYDAY.has(w.toLowerCase()) || /^\p{Lu}{2,5}s$/u.test(w);
  for (const m of text.matchAll(/\p{Lu}[\p{L}\p{N}’'&-]+(?:\s+\p{Lu}[\p{L}\p{N}’'&-]+)*/gu)) {
    const before = text.slice(0, m.index).trimEnd();
    const starts = !before || (/[.!?:;•“"|*#>-]$/.test(before) && !/\b(Dr|Mr|Ms|Mrs|Prof|St)\.$/.test(before)) || /\n\s*$/.test(text.slice(0, m.index));
    // A unit or a code isn't part of a name beside it: "GB Radxa CM5".
    let words = m[0].split(/\s+/);
    while (words.length > 1 && TECHNICAL.test(words[0])) words = words.slice(1);
    while (words.length > 1 && TECHNICAL.test(words[words.length - 1])) words = words.slice(0, -1);
    while (words.length && ordinary(words[0])) words = words.slice(1);
    while (words.length && ordinary(words[words.length - 1])) words = words.slice(0, -1);
    // "Uses LoRaWAN": the first word of a sentence is only capitalised by its place.
    if (starts && words.length > 1 && words.slice(1).every((w) => TECHNICAL.test(w) || ORDINARY.test(w))) words = words.slice(1);
    // A sentence's first word counts as well: the model misses firms ("; Peakingtech production"). Everyday words don't.
    if (!words.length || (starts && words.length === 1 && EVERYDAY.has(words[0].toLowerCase()))) continue;
    out.add(words.join(' '));
  }
  return [...out];
}

const STARTERS = /^(the|what|who|why|how|when|where|which|a|an|and|or|but|no|not|don['’]t|it|this|that|these|those|we|you|they|he|she|my|our|your|first|second|third|next|last|only|about|after|before|for|from|in|on|at|to|with|so|if|also|all|each|every|some|any|more|most|one|two|three|compare|plan|write|draft|create|make|build|help|give|find|design|prepare|analy[sz]e|evaluate|explain|review|suggest|outline|organi[sz]e|order|approve|run|check|send|call|ask|use|keep|get|put|chose|choose|needs?|wants?|works?)$/i;

const ORDINARY = /^(jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|week|day|month|year|january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|christmas|easter|wi-?fi|bluetooth|usb(-c)?|api|app|ios|android|ceo|cto|llc|inc|usa?|uk|eu|safe|aa|ai|pdf|csv|english|french|spanish|american|european|african|chinese|japanese|korean|german|indian|british|canadian|mexican|nigerian|ghanaian|liberian|asian|western|eastern|northern|southern|library|notes?|location|connect|contact|summary|overview|scenario|research|estimates?|volume|total|source|status|phase|step|table|figure|section|appendix|draft|version|v\d+|i|i['’](m|ve|d|ll))$/i;
/** Standards, codes and units are written like this; people and firms rarely are. */
const TECHNICAL = /^(?=.*(\p{Lu}.*\p{Lu}|\d))(?!.*\s)(?=.*(\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}|\d|-))[\p{L}\p{N}.-]+$|^\p{Lu}{1,5}$/u;

/** The names to hide. The model's word is needed to leave a capitalised name in; when unsure, it's hidden. */
/** `typed`: the owner's own request, where a technology they named ("LoRaWAN") stays if the model says it's public. */
export function namesToHide(text: string, modelSaid: string, keep: string, places: ReadonlySet<string>, notes = text, typed = false): HiddenName[] {
  // Web addresses don't count as writing a name small: "peakingtech.com" is still Peakingtech.
  const prose = notes.replace(/\S+@\S+|\b(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:\/\S*)?/g, ' ');
  const small = new Set(prose.match(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}’'-]*/gu) ?? []);
  const said = new Map<string, keyof typeof KINDS | 'public'>();
  for (const l of modelSaid.split('\n')) {
    const m = l.match(/^\W*(person|company|product|public)\W+(.+?)\W*$/i);
    if (m && text.includes(m[2])) said.set(m[2], m[1].toLowerCase() as keyof typeof KINDS | 'public');
  }
  const asked = keep.toLowerCase();
  const found = new Map<string, string>();
  const consider = (name: string, kind?: string) => {
    const clean = name.replace(/['’]s$/, '').trim();
    // The model calls ordinary things names too: "sensor board".
    if (!/^\p{Lu}/u.test(clean) || clean.split(/\s+/).every((w) => small.has(w.toLowerCase()) || STARTERS.test(w))) return;
    if (clean.length < 2 || ORDINARY.test(clean) || places.has(clean.toLowerCase()) || (!said.has(clean) && [...found.keys()].some((k) => k.includes(clean)))) return;
    // The model calls firms PUBLIC too, so that counts only for what's written like a standard, or was asked about.
    if (typed && kind === 'public' && clean.split(/\s+/).every((w) => TECHNICAL.test(w))) return;
    // A code ("RK3588S", "NB-IoT") is public; a brand written like one ("AndroidSBC") only if it was asked about.
    if (clean.split(/\s+/).every((w) => TECHNICAL.test(w) && (/[\d-]/.test(w) || /^\p{Lu}{1,5}$/u.test(w))) && kind !== 'person' && kind !== 'company') return;
    // The owner's own words in the request stay; names the library knows there are hidden separately (`ownNames`).
    if (asked.includes(clean.toLowerCase())) return;
    if ((clean.match(/\p{L}/gu) ?? []).length < 3) return;
    kind = kind === 'public' ? undefined : kind;
    found.set(clean, kind ?? 'name');
  };
  for (const [n, k] of [...said].sort((a, b) => b[0].length - a[0].length)) consider(n, k);
  // Names are learned from all the notes: "Sprout sensor" hides what "The Quillmoss Sprout" gave away.
  for (const n of capitalised(`${text}\n${notes}`, small).sort((a, b) => b.length - a.length)) consider(n, said.get(n));
  return numbered([...found].map(([name, kind]) => ({ token: `[${KINDS[kind as keyof typeof KINDS] ?? 'Name'} 1]`, name })));
}

/** One token for each name, counted by kind. */
export function numbered(names: HiddenName[]): HiddenName[] {
  const counts: Record<string, number> = {};
  const out: HiddenName[] = [];
  for (const { token, name } of names) {
    if (out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    const label = token.slice(1, token.indexOf(' '));
    counts[label] = (counts[label] ?? 0) + 1;
    out.push({ token: `[${label} ${counts[label]}]`, name });
  }
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Rowan offered" → "[Person 1] offered". Longest first, so a full name goes before a first name. */
export function hide(text: string, names: HiddenName[]): string {
  let out = text;
  for (const { token, name } of [...names].sort((a, b) => b.name.length - a.name.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}\\[])${escape(name)}(?![\\p{L}\\p{N}])`, 'giu'), token);
    // Part of a name is still the name: "Rowan" for "Rowan Achebe".
    for (const part of name.split(/\s+/)) if (name.includes(' ') && !names.some((n) => n.name.toLowerCase() === part.toLowerCase()) && /^\p{Lu}[\p{L}’'-]{3,}$/u.test(part)) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}\\[])${escape(part)}(?![\\p{L}\\p{N}])`, 'gu'), token);
  }
  return out;
}

/** The real names back in, on the Bevel. */
export function restore(text: string, names: HiddenName[]): string {
  let out = text;
  for (const { token, name } of names) {
    const inner = escape(token.slice(1, -1)).replace(/ /g, '[ _-]?');
    out = out.replace(new RegExp(`\\\\?\\[${inner}\\\\?\\]`, 'gi'), () => name);
    // Some models drop the brackets.
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${inner}(?![\\p{L}\\p{N}])`, 'gu'), () => name);
  }
  return out;
}

/** Health, personal money and family: used only when the owner says so. */
export const SENSITIVE = /\b(allerg\w*|medicat\w*|prescri\w*|diagnos\w*|surgery|therap\w*|doctor|blood pressure|insulin|pregnan\w*|disab\w*|divorc\w*|my (wife|husband|partner|son|daughter|kids?|mother|father|parents)|salary|savings|debt|loan|mortgage|rent|owe|net worth|bank|tax(es)?|lawsuit|arrest\w*|immigration|visa|religio\w*)\b/i;

