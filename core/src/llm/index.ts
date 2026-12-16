import type { CoreConfig } from '../config.ts';
import { MockProvider } from './mock.ts';
import { OllamaProvider } from './ollama.ts';
import { OpenAICompatibleProvider } from './openai.ts';
import type { LlmProvider } from './types.ts';

export function createProvider(cfg: CoreConfig): LlmProvider {
  switch (cfg.provider) {
    case 'ollama':
      return new OllamaProvider(cfg.ollamaUrl, cfg.chatModel, cfg.embedModel);
    case 'openai':
      return new OpenAICompatibleProvider(cfg.openaiUrl, cfg.openaiKey, cfg.chatModel, cfg.embedModel);
    case 'mock':
      return new MockProvider(cfg.mockDelayMs);
  }
}

export type { ChatMessage, LlmProvider } from './types.ts';
export { ProviderError, isAbortError } from './types.ts';
