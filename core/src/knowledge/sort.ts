import type { DataCategory } from '../../../shared/protocol.ts';

/**
 * "Sort your data" (docs/MYDATA.md, step 2): which category a source in Knowledge seems to
 * belong in, by fixed words, never the model, so the suggestion is predictable and quick.
 * It only suggests; the owner moves it. A word in the title counts twice.
 */
const WORDS: [DataCategory, RegExp][] = [
  [
    'health',
    /\b(allerg\w*|medicat\w*|prescri\w*|diagnos\w*|doctor|gp|dentist|hospital|clinic|symptoms?|vaccin\w*|blood (test|pressure|type)|surgery|therap\w*|physio\w*|health|medical|insulin|dosage|\d+ ?mg)\b/gi,
  ],
  [
    'money',
    /\b(bank|iban|sort code|account number|credit card|debit card|salary|payslip|invoices?|tax(es)?|budget|spending|savings|mortgage|loans?|pension|invest\w*|subscriptions?|finances?|financial|net worth|runway|expenses?)\b/gi,
  ],
  [
    'identity',
    /\b(passport|driv(er|ing)['’]?s? licen[cs]e|national id|id card|identity card|social security|ssn|national insurance|date of birth|birth certificate|nationality|citizenship|home address|residence permit)\b/gi,
  ],
  [
    'travel',
    /\b(car|vehicle|registration|number plate|licen[cs]e plate|vin|mot|car insurance|flights?|airline|boarding|frequent flyer|loyalty number|hotel|trip|itinerary|seat preference|train|road trip)\b/gi,
  ],
  [
    'work',
    /\b(cv|r[ée]sum[ée]|employer|employment|job (title|offer)|interview|colleagues?|promotion|courses?|certificates?|certification|degree|diploma|university|college|thesis|exam|internship)\b/gi,
  ],
];

export interface Suggestion {
  category: DataCategory;
  /** The words that suggested it, as written, for "Mentions allergy, doctor". */
  words: string[];
}

/** The category a source seems to belong in, or null when nothing stands out. */
export function suggestCategory(title: string, text: string): Suggestion | null {
  const body = text.slice(0, 4000);
  const scored = WORDS.map(([category, re]) => {
    const found = new Map<string, string>();
    let score = 0;
    for (const m of title.matchAll(re)) {
      if (!found.has(m[0].toLowerCase())) score += 2;
      found.set(m[0].toLowerCase(), m[0]);
    }
    for (const m of body.matchAll(re)) {
      if (!found.has(m[0].toLowerCase())) score += 1;
      found.set(m[0].toLowerCase(), m[0]);
    }
    return { category, score, words: [...found.values()] };
  }).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  // At least two different words, and clearly ahead of the next. One word, even in the
  // title, isn't enough: an article on "Pricing with a subscription" isn't about Money.
  if (best.words.length < 2 || best.score === next.score) return null;
  return { category: best.category, words: best.words.slice(0, 3).map((w) => w.toLowerCase()) };
}
