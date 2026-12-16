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

/** Ollama (https://ollama.com): the default runtime on a test computer. */
export class OllamaProvider implements LlmProvider {
  readonly kind = 'ollama' as const;
  readonly url: string;
  readonly chatModel: string;
  readonly embedModel: string | null;

  constructor(url: string, chatModel: string, embedModel: string | null) {
    this.url = url.replace(/\/+$/, '');
    this.chatModel = chatModel;
    this.embedModel = embedModel;
  }

  async *chat(messages: ChatMessage[], opts: ChatOptions = {}): AsyncIterable<string> {
    let res: Response;
    try {
      res = await fetch(`${this.url}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.chatModel,
          messages,
          stream: true,
          options: { temperature: opts.temperature ?? 0.2 },
        }),
        signal: opts.signal,
      });
    } catch (err) {
      if (isAbortError(err)) throw err;
      throw new ProviderError(`Can't reach Ollama at ${this.url}. Start the Ollama app, or run "ollama serve".`);
    }
    if (!res.ok || !res.body) throw await responseError(res, 'Ollama');
    for await (const line of readLines(res.body)) {
      if (!line.trim()) continue;
      const data = JSON.parse(line) as { message?: { content?: string }; done?: boolean; error?: string };
      if (data.error) throw new ProviderError(`Ollama: ${data.error}`);
      if (data.message?.content) yield data.message.content;
      if (data.done) return;
    }
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (!this.embedModel) throw new ProviderError('No embedding model is set.');
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 32) {
      let res: Response;
      try {
        res = await fetch(`${this.url}/api/embed`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: this.embedModel, input: texts.slice(i, i + 32) }),
        });
      } catch {
        throw new ProviderError(`Can't reach Ollama at ${this.url}.`);
      }
      if (!res.ok) throw await responseError(res, 'Ollama');
      const data = (await res.json()) as { embeddings: number[][] };
      out.push(...data.embeddings);
    }
    return out;
  }

  async health(): Promise<ProviderHealth> {
    let names: string[];
    try {
      const res = await fetch(`${this.url}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return { ready: false, detail: `Ollama answered ${res.status}.` };
      const data = (await res.json()) as { models?: { name: string }[] };
      names = (data.models ?? []).map((m) => m.name);
    } catch {
      return { ready: false, detail: `Can't reach Ollama at ${this.url}. Start the Ollama app, or run "ollama serve".` };
    }
    const installed = (model: string) =>
      names.includes(model) || (!model.includes(':') && names.includes(`${model}:latest`));
    const missing = [this.chatModel, this.embedModel].filter((m): m is string => !!m && !installed(m));
    if (missing.length) {
      return { ready: false, detail: `Model not installed. Run: ${missing.map((m) => `ollama pull ${m}`).join(' and ')}` };
    }
    return { ready: true, detail: null };
  }
}
