import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { cloudEnrollSigned, cloudSigned, type CloudAccount, type CloudErrorCode, type CloudSearchResult } from '../../../shared/cloud.ts';
import type { Source } from '../../../shared/protocol.ts';
import type { AskExtras } from './ai.ts';
import { fetchWebPage, type Page, type SearchProvider, type SearchResult } from '../research/search.ts';

export class CloudError extends Error {
  override name = 'CloudError';
  readonly code: CloudErrorCode;

  constructor(code: CloudErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** Where the cloud's key and id are kept: core.db's meta, readable while the library is locked. */
export interface CloudStore {
  getMeta(key: string): string | null;
  setMeta(key: string, value: string): void;
}

/**
 * The Bevel's side of Bevel Cloud (docs/CLOUD.md). It's known there by a key made for that
 * alone, never by the device id, the owner or a phone.
 */
export class Cloud {
  readonly url: string;
  readonly host: string;
  private readonly store: CloudStore;
  private readonly claim: string | null;
  private cached: { at: number; value: CloudAccount | null } | null = null;

  constructor(store: CloudStore, cfg: { url: string; claim?: string | null }) {
    const u = new URL(cfg.url);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('Bevel Cloud’s address must be https (plain http only on this computer).');
    this.url = u.origin;
    this.host = u.host;
    this.store = store;
    this.claim = cfg.claim ?? null;
  }

  get joined(): boolean {
    return this.store.getMeta('cloudOrigin') === this.url && !!this.store.getMeta('cloudId');
  }

  private key() {
    let pem = this.store.getMeta('cloudKey');
    if (!pem) {
      pem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      this.store.setMeta('cloudKey', pem);
    }
    return createPrivateKey(pem);
  }

  /** Joins with the claim, once. Safe to call at every start. */
  async join(): Promise<boolean> {
    if (this.joined) return true;
    if (!this.claim) return false;
    const key = this.key();
    const publicKey = (createPublicKey(key).export({ type: 'spki', format: 'der' }) as Buffer).subarray(-32).toString('base64');
    const proof = sign(null, Buffer.from(cloudEnrollSigned(this.claim)), key).toString('base64');
    const r = (await this.send('POST', '/v1/devices/enroll', { claim: this.claim, publicKey, proof }, {}, 10_000)) as { id: string };
    this.store.setMeta('cloudId', r.id);
    this.store.setMeta('cloudOrigin', this.url);
    return true;
  }

  /** The plan and what's left, or null when the cloud can't be reached. Carries no words. */
  async account(fresh = false): Promise<CloudAccount | null> {
    if (!fresh && this.cached && Date.now() - this.cached.at < 60_000) return this.cached.value;
    let value: CloudAccount | null = null;
    try {
      if (!this.joined) await this.join();
      if (this.joined) value = (await this.signed('GET', '/v1/account', undefined, 4000)) as CloudAccount;
    } catch {
      value = null;
    }
    this.cached = { at: Date.now(), value };
    return value;
  }

  async search(query: string, count: number): Promise<CloudSearchResult[]> {
    this.cached = null;
    return ((await this.signed('POST', '/v1/search', { query: query.slice(0, 200), count }, 25_000)) as { results: CloudSearchResult[] }).results;
  }

  async ask(question: string, tier: 'quick' | 'strong', extras: AskExtras = {}): Promise<{ text: string; sources: Source[]; service: string }> {
    this.cached = null;
    return (await this.signed('POST', '/v1/ask', { question, tier, ...(extras.context?.length ? { context: extras.context } : {}), ...(extras.task ? { task: extras.task } : {}), ...(extras.draft ? { draft: extras.draft } : {}) }, 200_000)) as { text: string; sources: Source[]; service: string };
  }

  /** What the model needs to know. Not counted as an answer. */
  async needs(question: string): Promise<unknown> {
    return ((await this.signed('POST', '/v1/needs', { question }, 30_000)) as { needs: unknown }).needs;
  }

  /** The payment page, or the page to manage or cancel. Only Stripe's own pages are passed on. */
  async billing(what: 'checkout' | 'portal'): Promise<{ url: string }> {
    this.cached = null;
    const r = (await this.signed('POST', `/v1/billing/${what}`, {}, 60_000)) as { url?: string };
    if (!/^https:\/\/(buy|billing)\.stripe\.com\//.test(r.url ?? '')) throw new CloudError('unavailable', 'The payment page isn’t available right now.');
    return { url: r.url as string };
  }

  private signed(method: string, path: string, body: unknown, timeoutMs: number): Promise<unknown> {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const time = String(Date.now());
    const nonce = randomBytes(18).toString('base64url');
    const text = cloudSigned(method, path, time, nonce, createHash('sha256').update(raw).digest('hex'));
    return this.send(method, path, body, {
      'x-bevel-device': this.store.getMeta('cloudId') ?? '',
      'x-bevel-time': time,
      'x-bevel-nonce': nonce,
      'x-bevel-signature': sign(null, Buffer.from(text), this.key()).toString('base64'),
    }, timeoutMs);
  }

  private async send(method: string, path: string, body: unknown, headers: Record<string, string>, timeoutMs: number): Promise<unknown> {
    let res: Response;
    let data: unknown;
    try {
      res = await fetch(`${this.url}${path}`, {
        method,
        headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      data = await res.json();
    } catch {
      throw new CloudError('unavailable', 'Bevel’s service can’t be reached right now.');
    }
    if (!res.ok) {
      const e = (data as { error?: { code?: CloudErrorCode; message?: string } }).error;
      throw new CloudError(e?.code ?? 'unavailable', e?.message ?? 'Bevel’s service isn’t available right now.');
    }
    return data;
  }
}

/** Bevel Search: the cloud finds pages, and the Bevel reads them itself. */
export class CloudSearch implements SearchProvider {
  readonly name = 'Bevel Search';
  readonly concurrency = 4;
  readonly pauseMs = 0;
  readonly sendsTo: string;
  private readonly cloud: Cloud;
  private readonly allowPrivate: boolean;

  constructor(cloud: Cloud, allowPrivate: boolean) {
    this.cloud = cloud;
    this.sendsTo = cloud.host;
    this.allowPrivate = allowPrivate;
  }

  search(query: string, count: number): Promise<SearchResult[]> {
    return this.cloud.search(query, count);
  }

  fetchPage(r: SearchResult): Promise<Page | null> {
    return fetchWebPage(r, this.allowPrivate);
  }
}
