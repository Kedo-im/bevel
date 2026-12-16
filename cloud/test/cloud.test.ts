/** Bevel Cloud with stand-in providers, and a real Bevel Core using it. */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { cloudSigned } from '../../shared/cloud.ts';
import { Cloud } from '../../core/src/delegate/cloud.ts';
import { api, pairPhone, startCore } from '../../core/test/helpers.ts';
import type { CloudConfig } from '../src/config.ts';
import { Db } from '../src/db.ts';
import { PLANS } from '../src/plans.ts';
import { createCloud } from '../src/server.ts';

const WORDS = 'zanzibar clockwork question';
const store = () => {
  const m = new Map<string, string>();
  return { getMeta: (k: string) => m.get(k) ?? null, setMeta: (k: string, v: string) => void m.set(k, v) };
};

describe('Bevel Cloud', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bevel-cloud-'));
  let provider: Server;
  let base = '';
  let status = 200;
  const asked: string[] = [];
  const inputs: string[] = [];
  let needsText = '';
  let db: Db;
  let cfg: CloudConfig;
  let app: FastifyInstance;
  let url = '';

  before(async () => {
    provider = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://x');
      if (u.pathname === '/page') {
        res.setHeader('content-type', 'text/html');
        res.end(`<article><h1>Copper</h1><p>${'Copper costs five dollars a pound this week at most suppliers. '.repeat(12)}</p></article>`);
        return;
      }
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      if (u.pathname.startsWith('/res/')) {
        asked.push(u.searchParams.get('q') ?? '');
        res.end(JSON.stringify({ web: { results: [{ title: 'Copper', url: `${base}/page`, description: 'd' }, { title: 'bad', url: 'javascript:alert(1)' }] } }));
      } else {
        let raw = '';
        req.on('data', (d) => (raw += d));
        req.on('end', () => {
          if (raw) inputs.push(JSON.parse(raw).input);
          res.end(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text: raw.includes('JSON only') ? needsText : 'An answer.', annotations: [] }] }], usage: { input_tokens: 1000, output_tokens: 100 } }));
        });
      }
    });
    await new Promise<void>((r) => provider.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    db = new Db(join(dir, 'cloud.db'));
    cfg = { host: '127.0.0.1', port: 0, dataDir: dir, keys: { brave: 'brave-secret', openai: 'openai-secret' }, budget: { search: 100, ai: 100 }, urls: { brave: base, openai: base }, signupOrigins: ['https://bevelcomputer.com'] };
    app = await createCloud(cfg, db);
    await app.listen({ host: '127.0.0.1', port: 0 });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  beforeEach(() => {
    status = 200;
  });
  after(async () => {
    await app.close();
    db.close();
    await new Promise<void>((r) => provider.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  });

  const joined = async () => {
    const s = store();
    const c = new Cloud(s, { url, claim: db.newClaim() });
    await c.join();
    return { c, id: s.getMeta('cloudId') as string, s };
  };

  test('the website keeps early-access sign-ups, readable only by its own pages', async () => {
    const site = 'https://bevelcomputer.com';
    const post = (body: unknown, origin = site) =>
      fetch(`${url}/v1/signups`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });

    const pre = await fetch(`${url}/v1/signups`, { method: 'OPTIONS', headers: { origin: site, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), site);
    const other = await fetch(`${url}/v1/signups`, { method: 'OPTIONS', headers: { origin: 'https://elsewhere.example', 'access-control-request-method': 'POST' } });
    assert.equal(other.headers.get('access-control-allow-origin'), null);

    let r = await post({ email: '  Ada@Example.COM ', name: 'Ada\u0007 L', country: 'Portugal' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), site);
    // Again with the same email: still one row, the first date kept, the details updated.
    assert.equal(db.signups()[0].name, 'Ada L');
    const first = db.signups()[0].created;
    r = await post({ email: 'ada@example.com', name: 'Ada Lovelace', country: '' });
    assert.equal(r.status, 200);
    assert.deepEqual(db.signups().map((x) => ({ ...x })), [{ email: 'ada@example.com', name: 'Ada Lovelace', country: '', created: first }]);

    r = await post({ email: 'not-an-email' });
    assert.equal(r.status, 400);
    assert.equal(r.headers.get('access-control-allow-origin'), site);
    assert.equal(((await r.json()) as { error: { message: string } }).error.message, 'Enter a valid email address.');

    r = await post({ email: 'bot@example.com', company: 'Spam Inc' });
    assert.equal(r.status, 200);
    assert.equal(db.signups().length, 1);

    assert.ok(db.deleteSignup('ADA@example.com'));
    assert.equal(db.signups().length, 0);

    // Limited per address: some of a dozen quick tries are refused.
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await post({ email: `p${i}@example.com` })).status);
    assert.ok(codes.includes(429));
  });

  test('a claim lets one Bevel join, once', async () => {
    const claim = db.newClaim();
    assert.equal(await new Cloud(store(), { url, claim }).join(), true);
    await assert.rejects(new Cloud(store(), { url, claim }).join(), /claim/);
    await assert.rejects(new Cloud(store(), { url, claim: 'BVLC-made-up' }).join(), /claim/);
    const proofOfAnother = { claim: db.newClaim(), publicKey: randomBytes(32).toString('base64'), proof: 'AAAA' };
    const res = await fetch(`${url}/v1/devices/enroll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(proofOfAnother) });
    assert.equal(res.status, 401);
    assert.throws(() => new Cloud(store(), { url: 'http://cloud.example.com' }), /https/);
  });

  test('unsigned, forged, altered, old and repeated requests are refused', async () => {
    const { id, s } = await joined();
    const { createPrivateKey } = await import('node:crypto');
    const key = createPrivateKey(s.getMeta('cloudKey') as string);
    const call = (o: { body?: string; signedBody?: string; time?: number; nonce?: string; key?: typeof key; path?: string } = {}) => {
      const body = o.body ?? JSON.stringify({ query: 'copper' });
      const time = String(o.time ?? Date.now());
      const nonce = o.nonce ?? randomBytes(18).toString('base64url');
      const text = cloudSigned('POST', o.path ?? '/v1/search', time, nonce, createHash('sha256').update(o.signedBody ?? body).digest('hex'));
      return fetch(`${url}/v1/search`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-bevel-device': id, 'x-bevel-time': time, 'x-bevel-nonce': nonce, 'x-bevel-signature': sign(null, Buffer.from(text), o.key ?? key).toString('base64') } }).then((r) => r.status);
    };
    assert.equal((await fetch(`${url}/v1/account`)).status, 401);
    assert.equal(await call(), 200);
    assert.equal(await call({ key: generateKeyPairSync('ed25519').privateKey }), 401);
    assert.equal(await call({ signedBody: '{}' }), 401);
    assert.equal(await call({ path: '/v1/ask' }), 401);
    assert.equal(await call({ time: Date.now() - 10 * 60_000 }), 401);
    const nonce = randomBytes(18).toString('base64url');
    assert.equal(await call({ nonce }), 200);
    assert.equal(await call({ nonce }), 401);
    assert.equal(db.revoke(id), true);
    assert.equal(await call(), 401, 'a revoked Bevel is out');
  });

  test('the monthly limit holds even when requests arrive together', async () => {
    const { c, id } = await joined();
    for (let i = 0; i < PLANS.included.search - 2; i++) (db.reserve(id, 'search', 1000, 0, 100) as { done(n: number): void }).done(0);
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => c.search('copper', 2)));
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 2);
    assert.equal((await c.account())?.used.search, PLANS.included.search);
    await assert.rejects(c.search('copper', 2), (e: { code?: string }) => e.code === 'quota');
  });

  test('a failed search isn’t counted, and the total budget stops spending', async () => {
    const { c, id } = await joined();
    status = 500;
    await assert.rejects(c.search('copper', 2), /isn’t available/);
    assert.equal(db.used(id, 'search'), 0);
    status = 200;
    const was = cfg.budget.search;
    cfg.budget.search = db.spentMicros('search') / 1e6 + 0.006;
    await c.search('copper', 2);
    await assert.rejects(c.search('copper', 2), /limit/);
    assert.equal((await c.account())?.available.search, false);
    cfg.budget.search = was;
  });

  test('AI answers are for Plus, until it ends', async () => {
    const { c, id } = await joined();
    await assert.rejects(c.ask('q', 'quick'), /Plus/);
    db.setPlan(id, 'plus', new Date(Date.now() + 60_000).toISOString());
    assert.equal((await c.ask('q', 'quick')).text, 'An answer.');
    await c.ask('q', 'quick', { context: ['The budget is $300.'] });
    assert.deepEqual([inputs.at(-2), /^q\n\n.*\n- The budget is \$300\.$/s.test(String(inputs.at(-1)))], ['q', true]);
    await c.ask('x'.repeat(3000), 'strong', { task: 'code', draft: 'old()' });
    assert.match(String(inputs.at(-1)), /<draft>\nold\(\)\n<\/draft>/);
    await assert.rejects(c.ask('x'.repeat(3000), 'strong'), /600/);
    await assert.rejects(c.ask('q', 'strong', { draft: 'x' }), /draft/);
    await assert.rejects(c.ask('q', 'quick', { context: ['x'.repeat(1001)] }), /background/);
    db.setPlan(id, 'plus', new Date(Date.now() - 1000).toISOString());
    await assert.rejects(c.ask('q', 'quick'), /Plus/);
  });

  test('no search or question is stored or printed, and no key leaves', async () => {
    const printed: string[] = [];
    const real = console.error;
    console.error = (...a: unknown[]) => void printed.push(a.join(' '));
    const { c, id } = await joined();
    db.setPlan(id, 'plus', null);
    try {
      const out = JSON.stringify([await c.search(WORDS, 3), await c.ask(WORDS, 'quick'), await c.account(), await (await fetch(`${url}/v1/health`)).json()]);
      assert.ok(asked.includes(WORDS), 'the provider did get it');
      assert.ok(!out.includes('secret') && !out.includes('javascript:'));
      status = 500;
      await c.search(WORDS, 3).catch(() => {});
      await c.ask(WORDS, 'quick').catch(() => {});
    } finally {
      console.error = real;
    }
    const disk = readdirSync(dir).map((f) => readFileSync(join(dir, f)).toString('latin1')).join('');
    for (const w of ['zanzibar', 'clockwork']) assert.ok(!disk.includes(w) && !printed.join().includes(w), w);
  });

  test('a Bevel uses it with nothing set up, says when it’s used up, and works without it', async () => {
    const t = await startCore({ pack: null, cloud: { url, claim: db.newClaim() }, research: { provider: 'wikipedia', language: 'en', braveKey: null, searxngUrl: null, allowPrivateHosts: true } });
    try {
      const { token } = await pairPhone(t);
      const call = api(t, token);
      const q = { question: 'price of copper' };
      let plan = (await call('POST', '/v1/lookup/plan', q)).data;
      assert.deepEqual([plan.destinations[0].id, plan.destinations[0].cost, plan.confirm], ['bevel-search', 0, false]);
      const r = (await call('POST', '/v1/lookup/run', { ...q, query: 'copper price', destination: 'bevel-search' })).data;
      assert.ok(r.sources.some((s: { url: string }) => s.url === `${base}/page`), JSON.stringify(r));
      // No clear answer from the last service: the pages, not a dead end.
      const core = t.core as unknown as { provider: { kind: string }; complete: (s: string) => Promise<string> };
      const [kind, complete] = [core.provider.kind, core.complete];
      Object.defineProperty(core.provider, 'kind', { value: 'ollama', configurable: true });
      core.complete = async (s) => (s.startsWith('Do the excerpts') ? 'NO' : 'x');
      const none = (await call('POST', '/v1/lookup/run', { ...q, query: 'copper price', destination: 'bevel-search', tried: [] })).data;
      Object.defineProperty(core.provider, 'kind', { value: kind, configurable: true });
      core.complete = complete;
      assert.deepEqual([none.pagesOnly, none.sources.map((x: { url: string }) => x.url)], [true, [`${base}/page`]]);
      const info = (await call('GET', '/v1/plan')).data;
      assert.deepEqual([info.joined, info.account.used.search], [true, 2]);
      const id = t.core.store.getMeta('cloudId') as string;
      assert.ok(!id.includes(t.core.identity.id), 'a different id from the Bevel’s own');
      for (let i = 0; i < PLANS.included.search; i++) db.reserve(id, 'search', 1000, 0, 100);
      (t.core.cloud as unknown as { cached: null }).cached = null;
      plan = (await call('POST', '/v1/lookup/plan', q)).data;
      assert.deepEqual(plan.destinations, []);
      assert.match(plan.reason, /used this month’s 50 web searches. They come back on \w+ 1\./);
      // The way to answer is the last question, and what's used up or Plus-only says so.
      const how = async (looking = false) => (await call('POST', '/v1/clarify', { question: 'best laptop stand supplier', looking })).data.questions.find((x: { kind: string }) => x.kind === 'how').options.map((o: { id: string; needsPlus?: boolean }) => `${o.id}${o.needsPlus ? '+' : ''}`);
      assert.deepEqual(await how(), ['library', 'web+', 'ai+']);
      assert.equal((await call('POST', '/v1/plan/checkout', {})).data.error.message, 'Bevel Plus isn’t available yet.');
      db.setPlan(id, 'plus', null);
      await call('GET', '/v1/plan');
      assert.deepEqual(await how(true), ['web', 'ai']);
      const ap = (await call('POST', '/v1/lookup/plan', { ...q, prefer: 'ai' })).data;
      assert.deepEqual([ap.destinations.map((d: { id: string }) => d.id), ap.confirm], [['bevel-ai'], false]);
      assert.equal((await call('POST', '/v1/lookup/run', { ...q, query: 'price of copper', destination: 'bevel-ai', prefer: 'ai' })).data.text, 'An answer.');
      assert.equal((await call('POST', '/v1/lookup/plan', { ...q, prefer: 'web' })).data.destinations[0].id, 'bevel-search');
      const ids = async (question: string, looking = false) => (await call('POST', '/v1/clarify', { question, looking })).data.questions[0].options.map((o: { id: string }) => o.id);
      assert.deepEqual(await ids('Compare my two offers in depth'), ['library', 'ai'], 'the web doesn’t know the owner’s own affairs');
      assert.deepEqual([await ids('Write an email to my landlord'), await ids('Write an email to my landlord', true)], [['library', 'ai'], ['ai']]);
      assert.equal((await call('POST', '/v1/lookup/plan', { question: 'Write to my landlord', task: 'write' })).data.confirm, false);
      assert.equal((await call('POST', '/v1/lookup/run', { question: 'x', query: 'Write to my landlord', destination: 'bevel-ai', task: 'write' })).data.text, 'An answer.');
      needsText = '{"needs":[{"question":"What are you launching?","options":["An app"]},{"question":"What is your full name?","options":[]}]}';
      const brief = (await call('POST', '/v1/lookup/brief', { question: 'Plan my launch', destination: 'bevel-ai', task: 'plan' })).data;
      assert.deepEqual([brief.missing, brief.facts], [[{ question: 'What are you launching?', options: ['An app'] }], []], 'who the owner is isn’t asked');
      const told = (await call('POST', '/v1/lookup/brief', { question: 'Plan my launch', destination: 'bevel-ai', task: 'plan', needs: brief.needs, answers: [{ question: 'What are you launching?', text: 'A soil sensor' }] })).data;
      assert.deepEqual([told.missing, told.facts.map((f: { send: string }) => f.send)], [[], ['What are you launching? A soil sensor']]);
      assert.equal(db.used(id, 'needs'), 1, 'asked once, and not counted as an answer');
      const n = inputs.length;
      assert.deepEqual((await call('POST', '/v1/lookup/brief', { question: 'Write a Python function', destination: 'bevel-ai', task: 'code' })).data.needs, []);
      assert.equal(inputs.length, n, 'code needs no brief');
      db.setPlan(id, 'included', null);
      await call('GET', '/v1/plan');
      // Wikipedia still answers general questions.
      assert.equal((await call('POST', '/v1/lookup/plan', { question: 'How does sourdough rise?' })).data.destinations[0].id, 'wikipedia');
    } finally {
      await t.close();
    }
    const off = await startCore({ pack: null, cloud: { url: 'http://127.0.0.1:9', claim: 'x' } });
    const { token } = await pairPhone(off);
    const plan = (await api(off, token)('POST', '/v1/lookup/plan', { question: 'price of copper' })).data;
    assert.match(plan.reason, /can’t be reached/);
    await off.close();
  });
});
