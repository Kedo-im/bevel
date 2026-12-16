import { declaredIcons } from './icons.ts';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Deep research's link to the web (docs/LIBRARY.md). This is one of the few places Bevel
 * sends anything off the device, and only after the owner has seen and approved the
 * searches. The search service can be swapped: Wikipedia needs no account; Brave Search
 * needs an API key; SearXNG is a server the owner runs.
 */
export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface Page {
  title: string;
  url: string;
  text: string;
  /** Icon addresses the page declares. */
  icons?: string[];
}

export interface SearchProvider {
  /** Shown to the owner before anything is sent. */
  readonly name: string;
  /** The host that receives the search words. */
  readonly sendsTo: string;
  /** Pages read at once, and the pause between requests (Wikipedia limits how fast apps may ask). */
  readonly concurrency: number;
  readonly pauseMs: number;
  search(query: string, count: number): Promise<SearchResult[]>;
  /** Reads a result's page. */
  fetchPage(r: SearchResult): Promise<Page | null>;
}

export interface ResearchConfig {
  provider: 'wikipedia' | 'brave' | 'searxng';
  /** Wikipedia's language (en, fr, es…). */
  language: string;
  braveKey: string | null;
  searxngUrl: string | null;
  /** Only for tests: lets pages come from this computer or the local network. */
  allowPrivateHosts: boolean;
  /**
   * Optional contact (an email or web page) added to the User-Agent. Wikipedia asks apps for
   * one and is more patient with them. Empty by default: nothing about the owner is sent.
   */
  contact?: string | null;
  /** Only for tests. */
  braveUrl?: string;
}

let userAgent = 'BevelResearch/0.1 (private research assistant)';

const PAGE_MAX_BYTES = 2 * 1024 * 1024;
export const PAGE_MAX_CHARS = 20_000;

export function createSearch(cfg: ResearchConfig): SearchProvider {
  // Search services ask apps to name themselves; this says what Bevel is, and who only if the owner chose to.
  userAgent = `BevelResearch/0.1 (private research assistant${cfg.contact ? `; ${cfg.contact.replace(/[^\x20-\x7e]/g, '').slice(0, 100)}` : ''})`;
  if (cfg.provider === 'brave') {
    if (!cfg.braveKey) throw new Error('Brave Search needs an API key (research.braveKey in bevel.config.json).');
    return new BraveSearch(cfg.braveKey, cfg.allowPrivateHosts, cfg.braveUrl);
  }
  if (cfg.provider === 'searxng') {
    if (!cfg.searxngUrl) throw new Error('SearXNG needs its address (research.searxngUrl in bevel.config.json).');
    return new SearxngSearch(cfg.searxngUrl, cfg.allowPrivateHosts);
  }
  return new WikipediaSearch(cfg.language || 'en');
}

// ---- Wikipedia: free, no account

class WikipediaSearch implements SearchProvider {
  readonly name = 'Wikipedia';
  readonly concurrency = 1;
  readonly pauseMs = 300;
  readonly sendsTo: string;
  private readonly api: string;

  constructor(lang: string) {
    const l = /^[a-z-]{2,12}$/.test(lang) ? lang : 'en';
    this.sendsTo = `${l}.wikipedia.org`;
    this.api = `https://${this.sendsTo}/w/api.php`;
  }

  async search(query: string, count: number): Promise<SearchResult[]> {
    // Question words make Wikipedia's search worse; the topic words are what matter.
    const q = query.replace(/^(what|how|why|when|who)\s+(is|are|do|does|to)\s+(an?\s+|the\s+)?/i, '').replace(/\bexplained\b/gi, '').trim() || query;
    const url = `${this.api}?action=query&list=search&format=json&srlimit=${count}&srsearch=${encodeURIComponent(q)}`;
    const data = (await getJson(url)) as { query?: { search?: { title: string; snippet: string }[] } };
    return (data.query?.search ?? []).map((r) => ({
      title: r.title,
      url: `https://${this.sendsTo}/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
      snippet: htmlToText(r.snippet).slice(0, 300),
    }));
  }

  async fetchPage(r: SearchResult): Promise<Page | null> {
    const url = `${this.api}?action=query&prop=extracts&explaintext=1&format=json&redirects=1&titles=${encodeURIComponent(r.title)}`;
    const data = (await getJson(url)) as { query?: { pages?: Record<string, { title: string; extract?: string }> } };
    const page = Object.values(data.query?.pages ?? {})[0];
    if (!page?.extract) return null;
    // "== History ==" headings become Markdown, so excerpts keep their section names.
    const text = page.extract.replace(/^(={2,})\s*(.+?)\s*\1\s*$/gm, (_, eq: string, h: string) => `${'#'.repeat(Math.min(eq.length, 4))} ${h}`);
    return { title: page.title, url: r.url, text: trimText(text) };
  }
}

// ---- Brave Search: an API key from api.search.brave.com

class BraveSearch implements SearchProvider {
  readonly name = 'Brave Search';
  readonly concurrency = 4;
  readonly pauseMs = 0;
  readonly sendsTo = 'api.search.brave.com';
  private readonly key: string;
  private readonly allowPrivate: boolean;

  private readonly base: string;

  constructor(key: string, allowPrivate: boolean, base = 'https://api.search.brave.com') {
    this.key = key;
    this.allowPrivate = allowPrivate;
    this.base = base;
  }

  async search(query: string, count: number): Promise<SearchResult[]> {
    const data = (await getJson(`${this.base}/res/v1/web/search?count=${count}&q=${encodeURIComponent(query)}`, {
      'x-subscription-token': this.key,
    })) as { web?: { results?: { title: string; url: string; description?: string }[] } };
    return (data.web?.results ?? []).map((r) => ({ title: htmlToText(r.title), url: r.url, snippet: htmlToText(r.description ?? '') }));
  }

  fetchPage(r: SearchResult): Promise<Page | null> {
    return fetchWebPage(r, this.allowPrivate);
  }
}

// ---- SearXNG: a meta-search server the owner runs (format=json must be enabled)

class SearxngSearch implements SearchProvider {
  readonly name = 'SearXNG';
  readonly concurrency = 4;
  readonly pauseMs = 0;
  readonly sendsTo: string;
  private readonly base: string;
  private readonly allowPrivate: boolean;

  constructor(url: string, allowPrivate: boolean) {
    this.base = url.replace(/\/+$/, '');
    this.sendsTo = new URL(this.base).host;
    this.allowPrivate = allowPrivate;
  }

  async search(query: string, count: number): Promise<SearchResult[]> {
    const data = (await getJson(`${this.base}/search?format=json&q=${encodeURIComponent(query)}`)) as { results?: { title: string; url: string; content?: string }[] };
    return (data.results ?? []).slice(0, count).map((r) => ({ title: htmlToText(r.title), url: r.url, snippet: htmlToText(r.content ?? '') }));
  }

  fetchPage(r: SearchResult): Promise<Page | null> {
    return fetchWebPage(r, this.allowPrivate);
  }
}

// ---- fetching and reading pages

/** A JSON request that waits and tries again when the service says it's busy (429 or 503). */
async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'user-agent': userAgent, accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15_000) });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status === 503) && attempt < 3) {
      const after = Number(res.headers.get('retry-after'));
      await new Promise((r) => setTimeout(r, Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : 1000 * 2 ** attempt));
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 422) throw new Error(`${new URL(url).host} didn’t accept the request. Check the key.`);
    throw new Error(res.status === 429 ? `${new URL(url).host} is limiting requests; try again in a minute.` : `${new URL(url).host} answered ${res.status}.`);
  }
}

/**
 * Refuses addresses on this computer or the local network, so a search result can't make
 * the Bevel reach into the owner's home network (a router's admin page, other devices).
 */
export async function assertPublicHost(url: string): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only web pages can be read.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error(`${u.hostname} is on a private network.`);
}

export function isPrivateAddress(ip: string): boolean {
  if (ip.includes(':')) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export async function fetchWebPage(r: SearchResult, allowPrivate: boolean): Promise<Page | null> {
  // Redirects can lead anywhere, so each step is checked before it's requested.
  let url = r.url;
  let res: Response;
  for (let hop = 0; ; hop++) {
    if (!allowPrivate) await assertPublicHost(url);
    res = await fetch(url, { headers: { 'user-agent': userAgent, accept: 'text/html,text/plain' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!to) break;
    await res.body?.cancel();
    if (hop >= 4) return null;
    url = new URL(to, url).toString();
  }
  if (!res.ok || !res.body) return null;
  const type = res.headers.get('content-type') ?? '';
  if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) return null;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > PAGE_MAX_BYTES) {
      await reader.cancel();
      break;
    }
    parts.push(value);
  }
  const raw = Buffer.concat(parts).toString('utf8');
  if (/text\/plain/i.test(type)) return { title: r.title, url: url, text: trimText(raw) };
  const title = htmlToText(raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '') || r.title;
  const text = trimText(readableText(raw));
  return text.length > 200 ? { title, url: url, text, icons: declaredIcons(raw, url) } : null;
}

/** The readable part of a web page: the article or main content, without menus, scripts and footers. */
export function readableText(html: string): string {
  let body = html.replace(/<!--[\s\S]*?-->/g, '');
  const main = body.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2];
  if (main && main.length > 500) body = main;
  body = body.replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ');
  body = body.replace(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n: string, h: string) => `\n\n${'#'.repeat(Number(n) + 1)} ${htmlToText(h)}\n\n`);
  body = body.replace(/<li\b[^>]*>/gi, '\n- ').replace(/<(p|div|section|br|tr|blockquote|pre)\b[^>]*>/gi, '\n\n');
  return htmlToText(body);
}

export function htmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

function trimText(text: string): string {
  const t = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return t.length > PAGE_MAX_CHARS ? `${t.slice(0, PAGE_MAX_CHARS).replace(/\s+\S*$/, '')}…` : t;
}
