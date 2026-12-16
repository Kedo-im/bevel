/**
 * Services Bevel can ask outside the device (docs/DELEGATION.md). Prices and privacy terms
 * were read from each provider's own pages on `checked`; they change, so this becomes a
 * signed update later. Services that train on what's sent aren't listed (the founder's
 * privacy rule): the free tiers of Gemini, Tavily and Exa allow it.
 */
export type ServiceId = 'wikipedia' | 'bevel-search' | 'bevel-ai' | 'brave' | 'openai' | 'anthropic';

export interface AiModel {
  id: string;
  /** Dollars per million tokens. */
  input: number;
  output: number;
  /** A fixed block of input tokens billed for each search, instead of what the search returned. */
  searchTokens?: number;
}

export interface Service {
  id: ServiceId;
  name: string;
  kind: 'encyclopedia' | 'search' | 'ai';
  host: string;
  /** Where the owner gets a key. Null when none is needed. */
  keyUrl: string | null;
  price: string;
  privacy: string;
  /** Dollars per search. */
  perSearch: number;
  /** The monthly limit to start with, in dollars. */
  defaultLimit: number;
  /** Searches a month the provider doesn't charge for. Shown instead of dollars. */
  freeSearches?: number;
  models?: { quick: AiModel; strong: AiModel };
  /** Through Bevel Cloud: nothing for the owner to set up or pay per use. */
  included?: boolean;
}

export const CHECKED = '2026-11-30';

export const SERVICES: Service[] = [
  { id: 'wikipedia', name: 'Wikipedia', kind: 'encyclopedia', host: 'wikipedia.org', keyUrl: null, price: 'Free', privacy: 'Wikipedia sees the search words.', perSearch: 0, defaultLimit: 0 },
  {
    id: 'bevel-search',
    name: 'Bevel Search',
    kind: 'search',
    host: 'Bevel Cloud',
    keyUrl: null,
    price: 'Included',
    privacy: 'Search words go through Bevel’s server to Brave. Bevel’s server keeps counts, not words. Brave keeps searches up to 90 days.',
    perSearch: 0,
    defaultLimit: 0,
    included: true,
  },
  {
    id: 'bevel-ai',
    name: 'Bevel AI',
    kind: 'ai',
    host: 'Bevel Cloud',
    keyUrl: null,
    price: 'Part of Bevel Plus',
    privacy: 'Questions go through Bevel’s server to OpenAI or Claude, which don’t train on them by default. Bevel’s server keeps counts, not words.',
    perSearch: 0,
    defaultLimit: 0,
    included: true,
  },
  {
    id: 'brave',
    name: 'Brave Search',
    kind: 'search',
    host: 'api.search.brave.com',
    keyUrl: 'https://api-dashboard.search.brave.com',
    price: 'Free for about 1,000 searches a month. Brave asks for a card when you sign up.',
    privacy: 'Keeps searches up to 90 days. Doesn’t say whether it trains on them.',
    perSearch: 0.005,
    // 900 searches: stops before the free ones run out.
    defaultLimit: 4.5,
    freeSearches: 1000,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'ai',
    host: 'api.openai.com',
    keyUrl: 'https://platform.openai.com/api-keys',
    price: 'Pay per answer: about 1¢ for a quick one, more for a hard one. Separate from a ChatGPT plan.',
    privacy: 'Not used for training by default. Abuse logs kept up to 30 days.',
    perSearch: 0.01,
    defaultLimit: 5,
    models: { quick: { id: 'gpt-4o-mini', input: 0.15, output: 0.6, searchTokens: 8000 }, strong: { id: 'gpt-6.2-astra', input: 8, output: 40 } },
  },
  {
    id: 'anthropic',
    name: 'Claude',
    kind: 'ai',
    host: 'api.anthropic.com',
    keyUrl: 'https://platform.claude.com/settings/keys',
    price: 'Pay per answer: about 1–3¢ for a quick one, more for a hard one. Separate from a Claude plan.',
    privacy: 'Not used for training without permission. Not kept by default, except when flagged for safety.',
    perSearch: 0.01,
    defaultLimit: 5,
    models: { quick: { id: 'claude-haiku-5-5', input: 0.1, output: 0.5 }, strong: { id: 'claude-opus-5-5', input: 4, output: 20 } },
  },
];

export const serviceById = (id: string): Service | undefined => SERVICES.find((s) => s.id === id);

/** What an AI answer usually costs: two searches' worth of reading and one written answer. A guess, shown as one. */
export function estimateCost(s: Service, tier: 'quick' | 'strong'): number {
  const m = s.models?.[tier];
  if (!m) return s.perSearch;
  const read = m.searchTokens ? m.searchTokens * 2 : 25_000;
  return s.perSearch * 2 + (read * m.input + 1500 * m.output) / 1_000_000;
}
