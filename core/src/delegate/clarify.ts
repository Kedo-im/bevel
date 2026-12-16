/**
 * When a question is too open to answer well, and what to ask first. Fixed rules decide when:
 * asked to judge that, gemma3:4b asked about all 24 test questions, 12 already specific.
 * It writes good questions and choices though, so it writes what is asked (30 Nov 2026).
 */
export interface Gaps {
  place: boolean;
  /** The purpose, type, stage or budget. */
  purpose: boolean;
}

const US_STATES =
  'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming';
const COUNTRIES =
  'Argentina|Australia|Austria|Bangladesh|Belgium|Botswana|Brazil|Cameroon|Canada|Chile|China|Colombia|Costa Rica|Croatia|Czech Republic|Denmark|Dominican Republic|Ecuador|Egypt|Estonia|Ethiopia|Finland|France|Germany|Ghana|Greece|Hong Kong|Hungary|Iceland|India|Indonesia|Ireland|Israel|Italy|Ivory Coast|Jamaica|Japan|Kenya|Liberia|Malaysia|Mexico|Morocco|Netherlands|New Zealand|Nigeria|Norway|Pakistan|Panama|Peru|Philippines|Poland|Portugal|Romania|Rwanda|Saudi Arabia|Senegal|Sierra Leone|Singapore|South Africa|South Korea|Spain|Sri Lanka|Sweden|Switzerland|Taiwan|Tanzania|Thailand|Tunisia|Uganda|Ukraine|United Arab Emirates|United Kingdom|United States|Uruguay|Vietnam|Zambia|Zimbabwe';
/** Places Bevel may suggest from the library. Names that are also ordinary words (Turkey, Jordan, Georgia) are left out. */
export const PLACES: readonly string[] = [...COUNTRIES.split('|'), ...US_STATES.split('|')];

const KNOWN = new RegExp(`\\b(${PLACES.join('|')}|Georgia|Turkey|Jordan|Europe|EU|Africa|Asia|America|USA|UK|UAE|worldwide|anywhere|online|remote(ly)?)\\b`, 'i');
const ADJECTIVE = /\b(american|chinese|british|canadian|mexican|indian|german|french|japanese|european|african|nigerian|liberian|federal|international(ly)?)\b/i;
const SHORT_US = /\bU\.?S\.?\b/;
/** "in Austin", "near Hutto", "based in the US". Not "in general", "in stock" or "near me". */
const IN_PLACE = /\b(?:in|near|around|serving)\s+(?:the\s+|downtown\s+)?(?!(?:me|us here|my|our|general|stock|detail|depth|order|tech|law|business|patents?|hardware|software|english|person|terms|case|time|advance|front|a|an|this|that|here|20\d\d)\b)([\p{L}][\p{L}.'’-]{2,})/iu;
const NEAR_ME = /\b(near|around|close to) (me|us|here|my (home|house|office))\b|\bnear ?by\b|\bin my (area|city|state|town|country)\b/i;

/** People and businesses where the place decides who can help. */
const PROVIDER = /\b(lawyers?|attorneys?|law firms?|notar(y|ies)|accountants?|cpas?|bookkeepers?|tax (preparers?|advis[eo]rs?)|doctors?|dentists?|therapists?|clinics?|hospitals?|pediatricians?|specialists?|contractors?|plumbers?|electricians?|mechanics?|realtors?|agents?|brokers?|banks?|insurers?|insurance|manufacturers?|factor(y|ies)|suppliers?|distributors?|machine shops?|schools?|daycares?|gyms?|restaurants?|hotels?|apartments?|co-?working|photographers?|caterers?|movers?|grants?|accelerators?|incubators?|investors?)\b/i;
const SEEKING = /\b(best|top|good|great|cheap(est)?|affordable|reliable|recommend(ed|ation)?s?|find|looking for|look for|suggest|hire|need (a|an|some)|where (can|do) (i|we)|who (can|should)|which|near ?by|near me|options for)\b/i;
/** Rules and official costs that differ by country or state. */
const OFFICIAL = /\b((register|form|start|set ?up|incorporate|open|dissolve|file|renew)\b.{0,20}\b(llc|company|business|corporation|nonprofit|trademark|patent|dba|bank account)|is it (legal|illegal)|(legal|illegal) to|permits?|licen[sc]e (for|to)|licen[sc]ing (rules|requirements)|sales tax|income tax|property tax|vat|import (duty|duties|tax)|minimum wage|(trademark|patent) (cost|fees?|filing)|cost (of|to)\b.{0,15}\b(trademark|patent|incorporat\w+)|how much (is|does|do)\b.{0,15}\b(trademark|patent|lawyer|attorney|llc)|work visa|labor laws?|employment laws?|zoning|warranty law|consumer law)\b/i;

/** Open requests: "best laptop", "recommend a CRM", "help me choose a bank", "plan a trip to Ghana". */
const OPEN = /^(what('s| is| are) )?(the |some |a )?(best|top|good|great)\b|\b(recommend|suggest)\b|\bhelp me (choose|pick|find|decide|plan)\b|\bplan (a|an|some)\b|\bwhich\b.{2,40}\bshould i (buy|get|use|choose|pick)\b|\b(find|looking for) (me )?(a|an|some|good|the best)\b/i;
/** Already narrowed: a budget, a comparison, or what it's for. */
const NARROWED = /\b(under|below|between|with|versus|vs|like|than|or)\b|[$€£]\s?\d|\bfor\b.*\b\w+ing\b|\([^)]+\)/i;
/** "Best" as a fact, not a choice. */
const FACT = /\b(best|top)[ -](selling|known|picture|actor|actress|director|speed|scorer|\d+)\b|\bof all time\b|\bwinner\b/i;

/** The owner's own things ("my lawyer") are in the library, not somewhere to look for. */
const OWN = /\b(my|our|mine|ours)\b|\bdid (i|we)\b|\bwho('s| is) the\b/i;

/** The place a question already names, as written, or null. */
export function placeIn(text: string): string | null {
  return text.match(KNOWN)?.[0] ?? text.match(SHORT_US)?.[0] ?? text.match(ADJECTIVE)?.[0] ?? text.match(IN_PLACE)?.[1] ?? null;
}

/** `earlier` is what the owner asked before in the same chat: a place named there still counts. */
export function gapsIn(question: string, earlier = ''): Gaps {
  const none = { place: false, purpose: false };
  const near = NEAR_ME.test(question);
  if ((!near && OWN.test(question)) || question.length > 200 || FACT.test(question)) return none;
  const placed = !!placeIn(question) || !!placeIn(earlier);
  const seeking = PROVIDER.test(question) && SEEKING.test(question);
  const place = !placed && (seeking || OFFICIAL.test(question) || near);
  const narrowed = NARROWED.test(question);
  const purpose = !narrowed && (place ? seeking || (near && OPEN.test(question)) : !PROVIDER.test(question) && OPEN.test(question));
  return { place, purpose };
}

/** "Where should I look for a lawyer?" */
export function placeQuestion(question: string): string {
  if (OFFICIAL.test(question)) return 'Which country or state is this for?';
  const who = question.match(PROVIDER)?.[0].toLowerCase();
  if (!who) return 'Which area should I look in?';
  const mass = /^(insurance|co-?working)$/.test(who) || (/s$/.test(who) && !/ss$/.test(who));
  return `Where should I look for ${mass ? who : `${/^[aeiou]/.test(who) ? 'an' : 'a'} ${who}`}?`;
}

export const CLARIFY_PROMPT = [
  'You help someone narrow a request before it is searched. Write the ONE question whose answer would most change which results are useful, with 3 or 4 short choices a person would really pick.',
  'Ask about their situation: the purpose, the type, the stage, or the budget. Do not ask where: the place is asked separately. Do not ask anything the request already says. Do not ask for names or private details.',
  'Reply in exactly this form, nothing else:',
  'Question: <a friendly full question, 5 to 12 words, naming what they want>',
  '- <choice, 1 to 5 words>',
  '- <choice>',
  '- <choice>',
  '',
  'Example',
  'Request: good accountant for a restaurant',
  'Question: What do you need the accountant to help with?',
  '- Taxes and filing',
  '- Monthly bookkeeping',
  '- Payroll',
  '- Setting up the business',
].join('\n');

/** What the model wrote, or null when it isn't a usable question with at least two choices. */
export function parseClarify(out: string): { question: string; options: string[] } | null {
  const question = out.match(/^\W*question\W*:\s*(.+)$/im)?.[1].replace(/[*"]/g, '').trim() ?? '';
  const options = [...out.matchAll(/^\s*(?:[-*•]|\d+[.)])\s+(.+)$/gm)].map((m) => m[1].replace(/[*"<>]/g, '').replace(/[.]+$/, '').trim());
  const unique = [...new Map(options.filter((o) => o && o.length <= 45 && !/^(other|something else|none|not sure)\b/i.test(o)).map((o) => [o.toLowerCase(), o])).values()].slice(0, 4);
  if (!question.endsWith('?') || question.length > 120 || /\b(where|location|country|city)\b/i.test(question) || unique.length < 2) return null;
  return { question, options: unique };
}
