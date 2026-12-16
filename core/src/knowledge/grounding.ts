import type { Hit } from './search.ts';
import { tokenize } from './text.ts';

/**
 * Keeps a small model from answering out of its own head and citing a note that says nothing
 * of the sort. It compares words, not meaning, and never asks the model: gemma3:4b's own
 * YES/NO judgement refused real questions (docs/LIBRARY.md has the measurements).
 */

const stem = (w: string) => (/\d/.test(w) ? w : w.replace(/(ational|ations?|ings?|edly|ed|ers?|ies|ment|ic|y|es|s|e)$/, '').slice(0, 7));
const words = (text: string) => new Set(tokenize(text).map(stem).filter((w) => w.length > 1));
/** The word checks only make sense within one language; the notes' language is unknown, so English only. */
const english = (text: string) => (text.match(/\b(the|is|are|was|what|when|where|who|why|how|do|does|did|of|to|for|and|with|in|on|a|an)\b/gi) ?? []).length > 0;

const evidenceOf = (hits: Hit[]) => words(hits.map((h) => `${h.chunk.title} ${h.chunk.heading ?? ''} ${h.chunk.text}`).join(' '));

export type Doubt = 'none' | 'check' | 'far' | 'absent';

/** From the question and what was found: answer as usual, check the answer first, check it hard, or nothing here is about it. */
export function doubtOf(question: string, hits: Hit[], hasHistory: boolean): Doubt {
  const q = words(question);
  if (!q.size || !english(question)) return 'none';
  const found = evidenceOf(hits);
  const covered = [...q].filter((w) => found.has(w)).length / q.size;
  const sims = hits.map((h) => h.similarity).filter((s): s is number => s !== undefined);
  const sim = sims.length ? Math.max(...sims) : null;
  // The owner's own affairs are often worded differently from the note, and a follow-up leans on the chat.
  const own = /\b(i|me|my|mine|we|our|ours|us)\b/i.test(question);
  if (!own && !hasHistory && sim !== null && sim < 0.54 && covered === 0) return 'absent';
  if (!hasHistory && sim !== null && sim < 0.55 && covered === 0) return 'far';
  return covered < 0.4 || (sim !== null && sim < 0.6) ? 'check' : 'none';
}

/** An answer whose own words are hardly in the notes (or the chat so far) was made up. */
export function invented(question: string, answer: string, hits: Hit[], history: string, far = false): boolean {
  if (!english(answer)) return false;
  const known = new Set([...evidenceOf(hits), ...words(history)]);
  const q = words(question);
  const own = [...words(answer.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ' '))].filter((w) => !q.has(w));
  // Nothing matched well, and not one word of it is from a note: "The doctor said you need to take a statin".
  if (far && own.length && !own.some((w) => known.has(w))) return true;
  return own.length >= 6 && own.filter((w) => known.has(w)).length / own.length < 0.25;
}

const MONTH = /\b(january|february|march|april|june|july|august|september|october|november|december|may(?= \d)|(?<=\d )may)\b/gi;
const numbersIn = (t: string) => new Set((t.replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(\.\d+)?/g) ?? []).map(Number));

/** A date the notes never mention, or figures of which none is in them: gemma3:4b gave "July 26th" for a flight no note has. */
export function madeUpFigures(question: string, answer: string, hits: Hit[], history: string): boolean {
  const known = `${hits.map((h) => `${h.chunk.title} ${h.chunk.heading ?? ''} ${h.chunk.text}`).join(' ')} ${question} ${history}`;
  const said = answer.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, ' ').replace(/^\s*\d+[.)]\s/gm, ' ');
  // Notes may write a date in figures, so a month is judged only by name against notes that have no figures for it.
  const months = (t: string) => new Set((t.match(MONTH) ?? []).map((m) => m.toLowerCase().slice(0, 3)));
  const inNotes = months(known);
  for (const [i, m] of ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].entries()) {
    if (new RegExp(`\\b${m}\\b|\\d[-/.]0?${i + 1}[-/.]|\\b0?${i + 1}[-/.]\\d`, 'i').test(known)) inNotes.add(m);
  }
  if ([...months(said)].some((m) => !inNotes.has(m))) return true;
  const figures = numbersIn(said);
  const from = numbersIn(known);
  return figures.size > 0 && ![...figures].some((n) => from.has(n));
}

/**
 * Asked of the note, not the answer: on 110 cases it caught 17 of 20 wrong answers and doubted 1 of 12 real ones
 * (judging the answer instead: 13 and 3). It still refuses nothing: the note itself is shown.
 */
export const COVERS_PROMPT = 'Does the note tell you the answer to the question? Think about meaning, not matching words. Reply YES or NO only.';

/** A name, or a day like "tomorrow", that no note mentions. Only for answers nothing matched well: "Your dentist is Dr. Ramirez". */
export function madeUpNames(question: string, answer: string, hits: Hit[]): boolean {
  if (!english(answer)) return false;
  const known = `${hits.map((h) => `${h.chunk.title} ${h.chunk.heading ?? ''} ${h.chunk.text}`).join(' ')} ${question}`.toLowerCase();
  const said = answer.replace(/\[\d+(?:\s*,\s*\d+)*\]/g, '');
  if ((said.match(/\b(today|tonight|tomorrow|yesterday|next (week|month|year))\b/gi) ?? []).some((w) => !known.includes(w.toLowerCase()) && !/as of today/i.test(said))) return true;
  // Capitalised inside a sentence. Months are judged with the figures.
  const names = [...said.matchAll(/(?<=[\p{Ll}\d,;]\s|\b(?:Dr|Mr|Ms|Mrs)\.\s)\p{Lu}[\p{L}'’-]{2,}/gu)].map((m) => m[0].toLowerCase().replace(/['’]s$/, ''));
  return names.some((n) => !known.includes(n) && !n.match(/^(january|february|march|april|may|june|july|august|september|october|november|december|bevel|you|your)$/));
}
