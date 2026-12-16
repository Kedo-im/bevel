import { SERVICES, estimateCost, type Service, type ServiceId } from './catalog.ts';

/** What a question needs. Decided on the Bevel, with fixed rules the owner can predict. */
export type Need = 'general' | 'web' | 'hard';

const CURRENT = /\b(today|tonight|tomorrow|yesterday|this (week|month|year)|right now|latest|newest|recent(ly)?|current(ly)?|news|weather|forecast|score|schedule|upcoming|deadline|20(2[4-9]|3\d))\b/i;
const SHOPPING = /\b(price|prices|pricing|how much (is|are|does|do)|cost of|buy|cheap(er|est)?|deal|discount|for sale|in stock|salary|rates?|fees?|stock|exchange rate)\b/i;
const FINDING = /\b(best|top \d*|recommend(ed|ation)?s?|reviews?|near me|nearby|near|in my area|find (me )?(a|an|the|some)|where (can|do) (i|we)|who (can|should)|hire|lawyers?|attorneys?|doctors?|dentists?|accountants?|contractors?|plumbers?|restaurants?|hotels?|manufacturers?|suppliers?|vendors?|agency|agencies|companies|jobs?|website|phone number|opening hours|contact details)\b/i;
const HARD = /\b(compare|comparison|versus|vs\.?|pros and cons|trade-?offs?|analy[sz]e|analysis|evaluate|strategy|business plan|draft|write (me )?(a|an)|step by step|in depth|in detail|implications|legal(ly)?|regulations?|compliance|negotiate)\b/i;

export function needOf(question: string): Need {
  if (CURRENT.test(question) || SHOPPING.test(question) || FINDING.test(question)) return HARD.test(question) && question.length > 60 ? 'hard' : 'web';
  if (HARD.test(question) || question.length > 220) return 'hard';
  return 'general';
}

export interface Route {
  service: Service;
  tier: 'quick' | 'strong' | null;
  /** Estimated dollars. 0 is free. */
  cost: number;
}

/**
 * Everything that can do the job, best value first: the cheapest that's good enough, and
 * never an encyclopedia for something it can't know. `connected` are services with a key.
 */
/** Free ones in this order: an encyclopedia for general knowledge, then search, then AI. */
const ORDER = { encyclopedia: 0, search: 1, ai: 2 } as const;

export function routesFor(need: Need, connected: ReadonlySet<ServiceId>, tried: readonly string[] = []): Route[] {
  const out: Route[] = [];
  for (const s of SERVICES) {
    if (tried.includes(s.id) || (s.keyUrl && !connected.has(s.id)) || (s.included && !connected.has(s.id))) continue;
    // Someone who connected their own service wants it used, not Bevel's.
    if (s.included && SERVICES.some((o) => o.kind === s.kind && o.keyUrl && connected.has(o.id))) continue;
    if (s.kind === 'encyclopedia' && need === 'general') out.push({ service: s, tier: null, cost: 0 });
    if (s.kind === 'search') out.push({ service: s, tier: null, cost: s.perSearch });
    if (s.kind === 'ai' && s.included) {
      out.push({ service: s, tier: need === 'hard' ? 'strong' : 'quick', cost: 0 });
      continue;
    }
    if (s.kind === 'ai') {
      const tier = need === 'hard' ? 'strong' : 'quick';
      out.push({ service: s, tier, cost: estimateCost(s, tier) });
    }
  }
  // Hard questions need a stronger model than the Bevel's own, so AI services come first there.
  return out.sort((a, b) => (need === 'hard' ? Number(b.service.kind === 'ai') - Number(a.service.kind === 'ai') : 0) || a.cost - b.cost || ORDER[a.service.kind] - ORDER[b.service.kind]);
}
