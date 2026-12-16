import type { Source } from '../../shared/protocol.ts';
import type { CoreConfig } from './config.ts';
import type { PackManifest } from './knowledge/pack.ts';
import { COVERS_PROMPT, doubtOf, invented, madeUpFigures, madeUpNames } from './knowledge/grounding.ts';
import type { Hit, SearchIndex } from './knowledge/search.ts';
import type { ChatMessage, LlmProvider } from './llm/types.ts';
import { helpful, taskIn, taskPrompt } from './delegate/tasks.ts';

export type AnswerEvent = { type: 'sources'; sources: Source[] } | { type: 'token'; text: string };

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Answers one question: find the best knowledge excerpts, then stream the model's
 * answer. Sources come first so the app can show them while the answer streams.
 */
export async function* answerQuestion(opts: {
  question: string;
  history: Turn[];
  /** The installed pack's manifest, or the personal default when there's no pack. */
  manifest: PackManifest;
  /** The whole library: the pack plus the owner's notes and files. */
  index: SearchIndex;
  provider: LlmProvider;
  cfg: CoreConfig;
  signal: AbortSignal;
}): AsyncGenerator<AnswerEvent> {
  const { question, history, manifest, index, provider, cfg, signal } = opts;

  // Short follow-ups ("and for tools?") search better with the previous question attached.
  const lastUser = [...history].reverse().find((t) => t.role === 'user');
  const query = lastUser && question.split(/\s+/).length < 6 ? `${lastUser.text} ${question}` : question;

  let queryVector: number[] | null = null;
  if (index.hasVectors) {
    try {
      [queryVector] = await provider.embed([query]);
    } catch {
      queryVector = null; // fall back to keyword search for this question
    }
  }
  const hits = index.search(query, queryVector, cfg.topK);
  const past = history.slice(-cfg.historyTurns * 2);
  const task = provider.kind === 'mock' ? null : taskIn(question, history);
  if (task) {
    // Something to make: the notes help, but don't have to hold the answer.
    const used = helpful(hits, question);
    yield { type: 'sources', sources: sourcesOf(used) };
    const messages: ChatMessage[] = [
      { role: 'system', content: taskPrompt(task, manifest.business, used, manifest.instructions, question) },
      ...past.map((t) => ({ role: t.role, content: t.text.replaceAll('(From the web) ', '') })),
      { role: 'user', content: question },
    ];
    for await (const text of provider.chat(messages, { signal })) yield { type: 'token', text };
    return;
  }
  const doubt = provider.kind === 'mock' ? 'none' : doubtOf(query, hits, history.length > 0);
  if (doubt === 'absent') {
    yield { type: 'sources', sources: [] };
    yield { type: 'token', text: notHere(manifest) };
    return;
  }
  const sources: AnswerEvent = { type: 'sources', sources: sourcesOf(hits) };
  if (doubt === 'none') yield sources;

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt(manifest, hits) },
    ...history.slice(-cfg.historyTurns * 2).map((t) => ({ role: t.role, content: t.text })),
    { role: 'user', content: question },
  ];
  // A doubtful answer is held until it's checked against the notes (about a second).
  let held = '';
  for await (const text of provider.chat(messages, { signal })) {
    if (doubt === 'none') yield { type: 'token', text };
    else held += text;
  }
  if (doubt === 'none') return;
  const said = past.map((t) => t.text).join('\n');
  if (invented(query, held, hits, said, doubt === 'far') || (EXAMPLE.test(held) && !hits.some((h) => EXAMPLE.test(h.chunk.text))) || (!declines(held) && (madeUpFigures(query, held, hits, said) || (doubt === 'far' && madeUpNames(query, held, hits))))) {
    yield { type: 'sources', sources: [] };
    yield { type: 'token', text: notHere(manifest) };
    return;
  }
  // Nothing matched well: is the note it used about this at all? If not, the note's own words, not the model's.
  if (doubt === 'far' && !declines(held)) {
    const cited = [...held.matchAll(/\[(\d+)/g)].map((m) => hits[Number(m[1]) - 1]).filter((h): h is Hit => !!h);
    const used = cited.length ? [...new Set(cited)] : hits.slice(0, 1);
    let verdict = '';
    for await (const x of provider.chat([{ role: 'system', content: COVERS_PROMPT }, { role: 'user', content: `Note: ${used.map((h) => `${h.chunk.title}: ${h.chunk.text}`).join('\n')}\nQuestion: ${question}` }], { signal, temperature: 0 })) {
      verdict += x;
      if (verdict.length > 20) break;
    }
    if (/^\W*no\b/i.test(verdict)) {
      yield { type: 'sources', sources: sourcesOf(used.slice(0, 1)) };
      yield { type: 'token', text: `I’m not sure this answers it. The closest note says: “${snippet(used[0].chunk.text)}” [1]` };
      return;
    }
  }
  yield sources;
  yield { type: 'token', text: held };
}

/** The prompt's own example, coming back as an answer. */
const EXAMPLE = /green lantern|left hook|blue one is lit/i;

/** Says it doesn't know. */
export const declines = (t: string) => /\b(isn['’]t|aren['’]t|not|don['’]t (have|know)|doesn['’]t)\b[^.]{0,60}\b(library|information|notes?|recorded|that|access|yet|sure|you|your)\b/i.test(t.slice(0, 160));

const sourcesOf = (hits: Hit[]): Source[] =>
  hits.map((h, i) => ({ n: i + 1, title: h.chunk.title, file: h.chunk.file, heading: h.chunk.heading, snippet: snippet(h.chunk.text), sourceId: h.chunk.id.split('-')[0] }));

const notHere = (m: PackManifest) => (m.kind === 'personal' ? 'That isn’t in your library yet.' : 'That isn’t in your knowledge pack.');

/** Who Bevel works for when no pack is installed: a personal library that starts blank. */
export const PERSONAL_DEFAULT: PackManifest = { id: 'library', name: 'Library', business: 'its owner', version: '0', kind: 'personal' };

export function systemPrompt(manifest: PackManifest, hits: Hit[]): string {
  const excerpts = hits.length
    ? hits
        .map((h, i) => `[${i + 1}] ${h.chunk.title}${h.chunk.heading ? ` — ${h.chunk.heading}` : ''}\n${h.chunk.text}`)
        .join('\n\n')
    : '(No excerpts matched this question.)';
  const personal = manifest.kind === 'personal';
  return [
    personal
      ? `You are Bevel, a private AI assistant for ${manifest.business}. You run on a small device they own, and everything in their library stays on it. You help them with questions about their own notes, ideas, plans, meetings, health and money. Speak to them as "you".`
      : `You are Bevel, a private AI assistant for ${manifest.business}. You run on a small device that the business owns, and you help its team with questions about the business.`,
    '',
    'How to answer:',
    '- Base your answer only on the knowledge excerpts below.',
    '- Every fact you take from an excerpt gets its number at the end of the sentence or list item, like this [1]. Use only the numbers shown below.',
    '- The person asking can\'t see the excerpts, so never write "according to [1]", "excerpt 2" or "the excerpts". Just state the facts and add the number.',
    personal
      ? "- If the excerpts don't cover the question, say it isn't in your library yet. Don't guess. Never invent numbers, dates, names, phone numbers or decisions."
      : "- If the excerpts don't cover the question, say it isn't in your knowledge pack and suggest who in the business might know. Don't guess. Never invent prices, policies, dates, phone numbers, names or where things are kept.",
    '- Lead with the answer, then the key details. Keep it short. Use a short list only for steps or options.',
    // No figures, and nothing an owner would ask: with nothing to go on, the small model repeats this as fact.
    '- Example of the style only: "Yes, the green lantern goes on the left hook [2]. After dusk, only the blue one is lit [2][4]."',
    '- Reply in the same language as the question.',
    ...(manifest.instructions ? ['', personal ? 'Notes from the owner:' : 'Instructions from the business:', manifest.instructions.trim()] : []),
    '',
    'Knowledge excerpts:',
    excerpts,
  ].join('\n');
}

export function snippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 280 ? `${flat.slice(0, 277).trimEnd()}…` : flat;
}
