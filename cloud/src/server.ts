import { createHash, createPublicKey, verify } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { cloudEnrollSigned, cloudSigned, type CloudAccount, type CloudErrorCode, type CloudKind, type CloudSearchResult } from '../../shared/cloud.ts';
import { CONTEXT_LINE_MAX_CHARS, CONTEXT_MAX_LINES, DRAFT_MAX_CHARS, TASK_MAX_CHARS, type TaskKind } from '../../shared/protocol.ts';
import { DelegateError, askAi, askNeeds, needsCost } from '../../core/src/delegate/ai.ts';
import { estimateCost, serviceById, type Service } from '../../core/src/delegate/catalog.ts';
import { Billing, BillingError, Stripe } from './billing.ts';
import type { CloudConfig } from './config.ts';
import { monthOf, type Db, type DeviceRow } from './db.ts';
import { PLANS } from './plans.ts';

class CloudError extends Error {
  readonly code: CloudErrorCode;
  readonly status: number;

  constructor(code: CloudErrorCode, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const MAX_SKEW_MS = 5 * 60_000;
const PER_MINUTE = 20;
const JOINS_PER_MINUTE = 10;
const SIGNUPS_PER_MINUTE = 5;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Plain text of a form field: no control characters, trimmed, at most `max` characters. */
const field = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');

/** No logger, on purpose: request logs are where searches would end up. */
export async function createCloud(cfg: CloudConfig, db: Db): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  // The signature covers the exact bytes, so JSON is parsed only after it's checked.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof BillingError) return reply.code({ not_available: 501, unavailable: 503, bad_request: 400 }[err.code]).send({ error: { code: err.code, message: err.message } });
    if (err instanceof CloudError) return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    // The error's own text could quote a request: keep only its kind.
    if (status === 500) console.error(`error: ${err.name}`);
    return reply.code(status).send({ error: { code: status === 500 ? 'unavailable' : 'bad_request', message: status === 500 ? 'Something went wrong. Try again.' : 'That request isn’t valid.' } });
  });
  // The website's sign-up form posts from another origin. Only its own pages may read the answers.
  const origins = new Set(cfg.signupOrigins ?? []);
  app.addHook('onSend', async (req, reply, payload) => {
    const origin = String(req.headers.origin ?? '');
    if (req.url === '/v1/signups' && origins.has(origin)) {
      reply.header('access-control-allow-origin', origin);
      reply.header('vary', 'Origin');
    }
    return payload;
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: 'bad_request', message: 'Not found.' } }));

  const minute = new Map<string, number>();
  let minuteAt = 0;
  const limit = (who: string, most: number) => {
    const m = Math.floor(Date.now() / 60_000);
    if (m !== minuteAt) {
      minute.clear();
      minuteAt = m;
    }
    const n = (minute.get(who) ?? 0) + 1;
    minute.set(who, n);
    if (n > most) throw new CloudError('rate_limited', 'Too many requests. Try again in a minute.', 429);
  };

  const json = (raw: unknown): Record<string, unknown> => {
    if (!Buffer.isBuffer(raw) || !raw.length) return {};
    try {
      const v = JSON.parse(raw.toString('utf8')) as unknown;
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
      throw new CloudError('bad_request', 'That request isn’t valid.', 400);
    }
  };

  const signedBy = (publicKey: string, text: string, signature: unknown): boolean => {
    try {
      const raw = Buffer.from(publicKey, 'base64');
      if (raw.length !== 32) return false;
      const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' });
      return verify(null, Buffer.from(text), key, Buffer.from(String(signature ?? ''), 'base64'));
    } catch {
      return false;
    }
  };

  const seen = new Map<string, number>();
  const deviceOf = (req: FastifyRequest): DeviceRow => {
    const h = (n: string) => String(req.headers[n] ?? '');
    const no = (m = 'This Bevel isn’t known here.') => new CloudError('unauthorized', m, 401);
    const device = db.device(h('x-bevel-device'));
    if (!device) throw no();
    const time = h('x-bevel-time');
    const nonce = h('x-bevel-nonce');
    if (!/^\d{13}$/.test(time) || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) throw no();
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const hash = createHash('sha256').update(body).digest('hex');
    if (!signedBy(device.publicKey, cloudSigned(req.method, req.url, time, nonce, hash), h('x-bevel-signature'))) throw no();
    const now = Date.now();
    if (Math.abs(now - Number(time)) > MAX_SKEW_MS) throw no('This Bevel’s clock is wrong.');
    for (const [k, until] of seen) {
      if (until > now) break;
      seen.delete(k);
    }
    const once = `${device.id}:${nonce}`;
    if (seen.has(once)) throw no('That request was already used.');
    seen.set(once, now + 2 * MAX_SKEW_MS);
    limit(device.id, PER_MINUTE);
    return device;
  };

  // ---- what's set up

  const billing = cfg.stripe ? new Billing(new Stripe(cfg.stripe.key, cfg.stripe.url), db, cfg.stripe.price) : null;
  const noBilling = { available: false, test: true, price: null, pending: false, subscribed: false, pastDue: false, endsAt: null, renewsAt: null };
  const brave = serviceById('brave') as Service;
  /** The cheapest AI service with a key. */
  const ai = (tier: 'quick' | 'strong') =>
    (['openai', 'anthropic'] as const)
      .filter((id) => cfg.keys[id])
      .map((id) => ({ id, service: serviceById(id) as Service }))
      .map((x) => ({ ...x, cost: estimateCost(x.service, tier) }))
      .sort((a, b) => a.cost - b.cost)[0];
  const ready: Record<CloudKind, () => boolean> = { search: () => !!cfg.keys.brave, ai: () => !!ai('quick') };
  const inBudget = (kind: CloudKind, cost: number) => db.spentMicros(kind) + cost * 1e6 <= cfg.budget[kind] * 1e6;

  const reserve = (d: DeviceRow, kind: CloudKind, cost: number) => {
    const r = db.reserve(d.id, kind, PLANS[d.plan][kind], cost, cfg.budget[kind]);
    if (r === 'quota') throw new CloudError('quota', kind === 'ai' && !PLANS[d.plan].ai ? 'AI answers are part of Bevel Plus.' : 'This month’s are used up.', 402);
    if (r === 'budget') throw new CloudError('unavailable', 'Bevel’s service is at its limit for now.', 503);
    return r;
  };

  // ---- routes

  app.get('/v1/health', async () => ({ ok: true, search: ready.search(), ai: ready.ai(), billing: !!billing }));

  app.post('/v1/devices/enroll', async (req) => {
    limit(`join:${req.ip}`, JOINS_PER_MINUTE);
    const b = json(req.body);
    const claim = String(b.claim ?? '');
    const publicKey = String(b.publicKey ?? '');
    if (!signedBy(publicKey, cloudEnrollSigned(claim), b.proof)) throw new CloudError('unauthorized', 'That claim isn’t valid.', 401);
    const device = db.enroll(claim, publicKey);
    if (!device) throw new CloudError('unauthorized', 'That claim isn’t valid.', 401);
    return { id: device.id };
  });

  app.get('/v1/account', async (req): Promise<CloudAccount> => {
    const id = deviceOf(req).id;
    await billing?.refresh(id);
    const d = db.device(id);
    if (!d) throw new CloudError('unauthorized', 'This Bevel isn’t known here.', 401);
    const [y, m] = monthOf().split('-').map(Number);
    return {
      plan: d.plan,
      used: { search: db.used(d.id, 'search'), ai: db.used(d.id, 'ai') },
      limit: PLANS[d.plan],
      available: { search: ready.search() && inBudget('search', brave.perSearch), ai: ready.ai() && inBudget('ai', ai('quick')?.cost ?? 0) },
      resetsAt: new Date(Date.UTC(y, m, 1)).toISOString(),
      billing: billing ? await billing.describe(d.id) : noBilling,
    };
  });

  app.post('/v1/search', async (req) => {
    const d = deviceOf(req);
    const b = json(req.body);
    const query = String(b.query ?? '').trim();
    const count = Math.min(10, Math.max(1, Number(b.count) || 5));
    if (!query || query.length > 200) throw new CloudError('bad_request', 'A search needs 1 to 200 characters.', 400);
    if (!cfg.keys.brave) throw new CloudError('unavailable', 'Web search isn’t set up yet.', 503);
    const r = reserve(d, 'search', brave.perSearch);
    let res: Response;
    try {
      res = await fetch(`${cfg.urls?.brave ?? 'https://api.search.brave.com'}/res/v1/web/search?count=${count}&q=${encodeURIComponent(query)}`, {
        headers: { accept: 'application/json', 'x-subscription-token': cfg.keys.brave },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      r.failed(true);
      throw new CloudError('unavailable', 'Web search didn’t answer. Try again.', 503);
    }
    if (!res.ok) {
      r.failed(false);
      console.error(`search provider answered ${res.status}`);
      throw new CloudError('unavailable', 'Web search isn’t available right now.', 503);
    }
    try {
      const data = (await res.json()) as { web?: { results?: { title?: string; url?: string; description?: string }[] } };
      const results: CloudSearchResult[] = (data.web?.results ?? [])
        .filter((x) => /^https?:\/\//.test(x.url ?? ''))
        .slice(0, count)
        .map((x) => ({ title: String(x.title ?? ''), url: String(x.url), snippet: String(x.description ?? '') }));
      r.done(brave.perSearch);
      return { results };
    } catch {
      r.failed(true);
      throw new CloudError('unavailable', 'Web search sent back something unreadable.', 503);
    }
  });

  app.post('/v1/ask', async (req) => {
    const d = deviceOf(req);
    const b = json(req.body);
    const question = String(b.question ?? '').trim();
    const tier = b.tier === 'strong' ? 'strong' : 'quick';
    const task = b.task === undefined ? undefined : (['write', 'plan', 'code'] as const).find((k) => k === b.task);
    if (b.task !== undefined && !task) throw new CloudError('bad_request', 'That isn’t something Bevel can make.', 400);
    const draft = b.draft === undefined ? undefined : String(b.draft);
    if (draft !== undefined && (!task || !draft.trim() || draft.length > DRAFT_MAX_CHARS)) throw new CloudError('bad_request', 'That draft can’t be sent.', 400);
    const max = task ? TASK_MAX_CHARS : 600;
    if (!question || question.length > max) throw new CloudError('bad_request', `A question needs 1 to ${max} characters.`, 400);
    const context = b.context ?? [];
    if (!Array.isArray(context) || context.length > CONTEXT_MAX_LINES || context.some((l) => typeof l !== 'string' || !l.trim() || l.length > CONTEXT_LINE_MAX_CHARS)) throw new CloudError('bad_request', 'That background can’t be sent.', 400);
    const pick = ai(tier);
    if (!pick) throw new CloudError('unavailable', 'AI answers aren’t set up yet.', 503);
    const model = pick.service.models?.[tier];
    if (!model) throw new CloudError('unavailable', 'AI answers aren’t set up yet.', 503);
    const r = reserve(d, 'ai', pick.cost);
    try {
      const a = await askAi(pick.service, model, cfg.keys[pick.id] as string, question, cfg.urls?.[pick.id], { context: context as string[], task: task as TaskKind | undefined, draft });
      r.done(a.cost);
      return { text: a.text, sources: a.sources, service: pick.service.name };
    } catch (err) {
      r.failed(true);
      // The provider's own words are for the operator (a bad key, no credit), not the owner.
      console.error(`AI provider ${pick.id}: ${err instanceof DelegateError ? err.message : (err as Error).name}`);
      throw new CloudError('unavailable', 'The AI service isn’t available right now.', 503);
    }
  });

  // Asked before an answer, so Bevel knows what to look up. Cheap, and limited on its own.
  app.post('/v1/needs', async (req) => {
    const d = deviceOf(req);
    const question = String(json(req.body).question ?? '').trim();
    if (!question || question.length > TASK_MAX_CHARS) throw new CloudError('bad_request', `A question needs 1 to ${TASK_MAX_CHARS} characters.`, 400);
    if (!PLANS[d.plan].ai) throw new CloudError('quota', 'AI answers are part of Bevel Plus.', 402);
    if (db.used(d.id, 'ai') >= PLANS[d.plan].ai) throw new CloudError('quota', 'This month’s are used up.', 402);
    const pick = ai('quick');
    const model = pick?.service.models?.quick;
    if (!pick || !model) throw new CloudError('unavailable', 'AI answers aren’t set up yet.', 503);
    const r = db.reserve(d.id, 'needs', PLANS[d.plan].ai * 3, needsCost(model), cfg.budget.ai / 5);
    if (r === 'quota' || r === 'budget') throw new CloudError('unavailable', 'Bevel’s service is at its limit for now.', 503);
    try {
      const a = await askNeeds(pick.service, model, cfg.keys[pick.id] as string, question, cfg.urls?.[pick.id]);
      r.done(a.cost);
      return { needs: a.needs };
    } catch (err) {
      r.failed(true);
      console.error(`AI provider ${pick.id}: ${err instanceof DelegateError ? err.message : (err as Error).name}`);
      throw new CloudError('unavailable', 'The AI service isn’t available right now.', 503);
    }
  });

  // ---- early access, from the website (not a Bevel, so not signed)

  app.options('/v1/signups', async (_req, reply) => {
    reply.header('access-control-allow-methods', 'POST');
    reply.header('access-control-allow-headers', 'content-type');
    reply.header('access-control-max-age', '600');
    return reply.code(204).send();
  });

  app.post('/v1/signups', async (req) => {
    limit(`signup:${req.ip}`, SIGNUPS_PER_MINUTE);
    const b = json(req.body);
    // A field people never see. Bots that fill it are told it worked.
    if (field(b.company, 200)) return { ok: true };
    const email = field(b.email, 200).toLowerCase();
    if (!EMAIL.test(email)) throw new CloudError('bad_request', 'Enter a valid email address.', 400);
    db.addSignup(email, field(b.name, 120), field(b.country, 80));
    // The same answer whether or not the email was already there.
    return { ok: true };
  });

  app.post('/v1/billing/checkout', async (req) => {
    const d = deviceOf(req);
    if (!billing) throw new CloudError('not_available', 'Bevel Plus isn’t available yet.', 501);
    return { url: await billing.checkout(d) };
  });

  app.post('/v1/billing/portal', async (req) => {
    const d = deviceOf(req);
    if (!billing) throw new CloudError('not_available', 'Bevel Plus isn’t available yet.', 501);
    return { url: await billing.portal(d) };
  });

  return app;
}
