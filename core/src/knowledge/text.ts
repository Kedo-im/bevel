const STOPWORDS = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have how i if in into is it its ' +
    'me my of on or our so than that the their them then there these they this to was we were what when where ' +
    'which who whom why will with would you your yours about any also just should'
  ).split(' '),
);

/** Lowercase words without accents or stopwords, with plurals folded. Numbers are kept (prices, days, SKUs). */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t && (t.length > 1 || /\d/.test(t)) && !STOPWORDS.has(t))
    .map(singular);
}

/**
 * Words to look up in the full-text index: like tokenize(), but without folding plurals,
 * because FTS5's porter tokenizer stems both the query and the excerpts itself.
 */
export function queryTerms(text: string): string[] {
  const words = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t && (t.length > 1 || /\d/.test(t)) && !STOPWORDS.has(t));
  return [...new Set(words)];
}

/** A light English plural folder: warranties → warranty, boxes → box, pumps → pump. */
function singular(t: string): string {
  if (/\d/.test(t) || t.length <= 3) return t;
  if (t.endsWith('ies') && t.length > 4) return `${t.slice(0, -3)}y`;
  if (/(ss|sh|ch|x|z)es$/.test(t)) return t.slice(0, -2);
  if (t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us') && !t.endsWith('is')) return t.slice(0, -1);
  return t;
}

/** FNV-1a, 32-bit. Stable across runs and machines. */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * A small bag-of-words vector, used by demo mode in place of a real embedding model.
 * Similar words give similar vectors, which is enough to test retrieval end to end.
 */
export function hashEmbed(text: string, dims = 256): number[] {
  const v = new Array<number>(dims).fill(0);
  for (const t of tokenize(text)) {
    const h = fnv1a(t);
    v[h % dims] += (h >>> 16) & 1 ? 1 : -1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

export function titleFromFile(file: string): string {
  const base = file.split(/[\\/]/).pop() ?? file;
  const stem = base.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
  return stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : base;
}
