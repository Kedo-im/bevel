import type { ProviderKind } from '../../../shared/protocol.ts';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ProviderHealth {
  ready: boolean;
  detail: string | null;
}

export interface ChatOptions {
  signal?: AbortSignal;
  temperature?: number;
}

/** A local model runtime. Bevel Core talks to the model only through this interface. */
export interface LlmProvider {
  readonly kind: ProviderKind;
  readonly chatModel: string;
  readonly embedModel: string | null;
  /** Streams the answer as text pieces. Throws ProviderError, or an AbortError when cancelled. */
  chat(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<string>;
  /** One vector per input text. Throws ProviderError when there's no embedding model. */
  embed(texts: string[]): Promise<number[][]>;
  health(): Promise<ProviderHealth>;
}

/** The model runtime can't be reached or refused the request. */
export class ProviderError extends Error {
  override name = 'ProviderError';
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

export function abortError(): Error {
  const err = new Error('Stopped');
  err.name = 'AbortError';
  return err;
}

/** Reads a fetch body as lines (NDJSON and server-sent events both arrive this way). */
export async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        yield buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
      }
    }
    buf += decoder.decode();
    if (buf) yield buf;
  } finally {
    // Stopping early must stop the model too, or it goes on generating and holds up the next call.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function responseError(res: Response, who: string): Promise<ProviderError> {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const data = JSON.parse(text) as { error?: string | { message?: string } };
      detail = typeof data.error === 'string' ? data.error : (data.error?.message ?? text);
    } catch {
      detail = text;
    }
  } catch {
    // ignore unreadable bodies
  }
  return new ProviderError(`${who} answered ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
}
