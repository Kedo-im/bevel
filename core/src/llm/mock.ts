import { hashEmbed, tokenize } from '../knowledge/text.ts';
import { abortError, type ChatMessage, type ChatOptions, type LlmProvider, type ProviderHealth } from './types.ts';

/**
 * Demo mode: no AI model needed. It answers by quoting the best-matching knowledge
 * excerpt, so the whole app flow (pairing, streaming, sources, history) can be tried
 * and tested before a model is installed. Not a real assistant.
 */
export class MockProvider implements LlmProvider {
  readonly kind = 'mock' as const;
  readonly chatModel = 'demo';
  readonly embedModel = 'demo-embed';
  readonly delayMs: number;

  constructor(delayMs = 18) {
    this.delayMs = delayMs;
  }

  async *chat(messages: ChatMessage[], opts: ChatOptions = {}): AsyncIterable<string> {
    const system = messages.find((m) => m.role === 'system')?.content ?? '';
    const question = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const answer = demoAnswer(system, question);
    for (const piece of answer.split(/(?<=\s)/)) {
      if (opts.signal?.aborted) throw abortError();
      yield piece;
      if (this.delayMs) await sleep(this.delayMs, opts.signal);
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => hashEmbed(t));
  }

  async health(): Promise<ProviderHealth> {
    return { ready: true, detail: 'Demo mode: answers quote your knowledge pack. No AI model is running.' };
  }
}

interface Excerpt {
  n: number;
  title: string;
  text: string;
}

/** Reads the numbered excerpts that assistant.ts puts in the system prompt. */
export function parseExcerpts(system: string): Excerpt[] {
  const out: Excerpt[] = [];
  const re = /^\[(\d+)\] (.+)$/gm;
  const heads = [...system.matchAll(re)];
  heads.forEach((m, i) => {
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < heads.length ? (heads[i + 1].index ?? system.length) : system.length;
    out.push({ n: Number(m[1]), title: m[2].trim(), text: system.slice(start, end).trim() });
  });
  return out;
}

function demoAnswer(system: string, question: string): string {
  const q = new Set(tokenize(question));
  let best: Excerpt | null = null;
  let bestScore = 0;
  for (const ex of parseExcerpts(system)) {
    const score = tokenize(ex.title + ' ' + ex.text).filter((t) => q.has(t)).length;
    if (score > bestScore) {
      best = ex;
      bestScore = score;
    }
  }
  if (!best) {
    return "I don't have that in this knowledge pack yet. (Demo mode: no AI model is running, so I can only quote the pack.)";
  }
  const sentences = best.text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+/g) ?? [best.text];
  const quote = sentences
    .slice(0, 3)
    .map((s) => s.trim())
    .join(' ')
    .slice(0, 420);
  return `From "${best.title}": ${quote} [${best.n}]`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(abortError());
      },
      { once: true },
    );
  });
}
