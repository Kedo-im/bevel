import {
  ProviderError,
  isAbortError,
  readLines,
  responseError,
  type ChatMessage,
  type ChatOptions,
  type LlmProvider,
  type ProviderHealth,
} from './types.ts';

/**
 * Any OpenAI-compatible local server: LM Studio (default http://127.0.0.1:1234/v1),
 * llama.cpp's llama-server (http://127.0.0.1:8080/v1), vLLM and others.
 * On Bevel hardware this is the likely path, with llama-server running on the device.
 */
export class OpenAICompatibleProvider implements LlmProvider {
  readonly kind = 'openai' as const;
  readonly url: string;
  readonly key: string | null;
  readonly chatModel: string;
  readonly embedModel: string | null;

  constructor(url: string, key: string | null, chatModel: string, embedModel: string | null) {
    this.url = url.replace(/\/+$/, '');
    this.key = key;
    this.chatModel = chatModel;
    this.embedModel = embedModel;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'content-type': 'application/json' };
    if (this.key) h.authorization = `Bearer ${this.key}`;
    return h;
  }

  async *chat(messages: ChatMessage[], opts: ChatOptions = {}): AsyncIterable<string> {
    let res: Response;
    try {
      res = await fetch(`${this.url}/chat/completions`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ model: this.chatModel, messages, stream: true, temperature: opts.temperature ?? 0.2 }),
        signal: opts.signal,
      });
    } catch (err) {
      if (isAbortError(err)) throw err;
      throw new ProviderError(`Can't reach the model server at ${this.url}. Is it running?`);
    }
    if (!res.ok || !res.body) throw await responseError(res, 'The model server');
    for await (const line of readLines(res.body)) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (payload === '[DONE]') return;
      const data = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[]; error?: { message?: string } };
      if (data.error) throw new ProviderError(data.error.message ?? 'The model server reported an error.');
      const piece = data.choices?.[0]?.delta?.content;
      if (piece) yield piece;
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!this.embedModel) throw new ProviderError('No embedding model is set.');
    let res: Response;
    try {
      res = await fetch(`${this.url}/embeddings`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ model: this.embedModel, input: texts }),
      });
    } catch {
      throw new ProviderError(`Can't reach the model server at ${this.url}.`);
    }
    if (!res.ok) throw await responseError(res, 'The model server');
    const data = (await res.json()) as { data: { embedding: number[]; index: number }[] };
    return [...data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }

  async health(): Promise<ProviderHealth> {
    try {
      const res = await fetch(`${this.url}/models`, { headers: this.headers(), signal: AbortSignal.timeout(3000) });
      if (!res.ok) return { ready: false, detail: `The model server answered ${res.status}.` };
      const data = (await res.json()) as { data?: { id: string }[] };
      const ids = (data.data ?? []).map((m) => m.id);
      if (ids.length && !ids.includes(this.chatModel)) {
        return { ready: true, detail: `"${this.chatModel}" isn't listed by the server (it lists ${ids.slice(0, 3).join(', ')}). Set BEVEL_CHAT_MODEL if answers fail.` };
      }
      return { ready: true, detail: null };
    } catch {
      return { ready: false, detail: `Can't reach the model server at ${this.url}. Start LM Studio's server or llama-server.` };
    }
  }
}
