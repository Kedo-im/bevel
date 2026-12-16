/** Billing against a stand-in Stripe: what's paid there is the only thing that grants Plus. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { Cloud } from '../../core/src/delegate/cloud.ts';
import { api, pairPhone, startCore } from '../../core/test/helpers.ts';
import { STRIPE_VERSION, Stripe, isTestKey } from '../src/billing.ts';
import { Db } from '../src/db.ts';
import { createCloud } from '../src/server.ts';

const KEY = 'sk_test_standin000';
const DAY = 86_400;
const nowS = () => Math.floor(Date.now() / 1000);

describe('Billing (Stripe test mode)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bevel-billing-'));
  let server: Server;
  let app: FastifyInstance;
  let db: Db;
  let url = '';
  let down = false;
  let live = false;
  let n = 0;
  const links = new Map<string, { id: string; livemode: boolean; active: boolean; url: string }>();
  const sessions: Record<string, unknown>[] = [];
  const subs = new Map<string, Record<string, unknown>>();
  const seen: { path: string; body: string; headers: Record<string, unknown> }[] = [];

  before(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const path = (req.url ?? '').replace('/v1/', '');
        seen.push({ path, body, headers: req.headers });
        const send = (o: object, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o));
        if (down) return void send({ error: { type: 'api_error', message: 'secret detail' } }, 500);
        if (path.startsWith('prices/')) return void send({ id: 'price_1', livemode: live, active: true, unit_amount: 900, currency: 'usd', recurring: { interval: 'month' } });
        if (req.method === 'POST' && path === 'payment_links') {
          const l = { id: `plink_${++n}`, livemode: live, active: true, url: `https://buy.stripe.com/test_${n}` };
          links.set(l.id, l);
          return void send(l);
        }
        if (path.startsWith('payment_links/')) {
          const l = links.get(path.split('/')[1])!;
          if (req.method === 'POST') l.active = new URLSearchParams(body).get('active') !== 'false';
          return void send(l);
        }
        if (path.startsWith('checkout/sessions?')) {
          const link = new URLSearchParams(path.split('?')[1]).get('payment_link');
          return void send({ object: 'list', data: sessions.filter((x) => x.listedOn === link) });
        }
        if (path === 'billing_portal/sessions') return void send({ url: 'https://billing.stripe.com/p/1', livemode: false });
        const found = subs.get(path.split('/').at(-1) as string);
        send(found ?? { error: { type: 'invalid_request_error' } }, found ? 200 : 404);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    db = new Db(join(dir, 'cloud.db'));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    app = await createCloud({ host: '127.0.0.1', port: 0, dataDir: dir, keys: {}, budget: { search: 1, ai: 1 }, stripe: { key: KEY, price: 'price_1', url: base } }, db);
    await app.listen({ host: '127.0.0.1', port: 0 });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  beforeEach(() => {
    down = false;
    live = false;
    seen.length = 0;
  });
  after(async () => {
    await app.close();
    db.close();
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  });

  const joined = async () => {
    const m = new Map<string, string>();
    const c = new Cloud({ getMeta: (k) => m.get(k) ?? null, setMeta: (k, v) => void m.set(k, v) }, { url, claim: db.newClaim() });
    await c.join();
    const id = m.get('cloudId') as string;
    /** The account as if long enough passed to ask Stripe again. */
    const account = async () => {
      if (db.billing(id)) db.saveBilling(id, { checkedAt: 0 });
      return (await c.account(true))!;
    };
    return { c, id, account };
  };
  const sub = (id: string, over: Record<string, unknown> = {}, start = nowS() - DAY, end = nowS() + 29 * DAY) =>
    subs.set(id, { id, livemode: false, status: 'active', cancel_at_period_end: false, cancel_at: null, items: { data: [{ current_period_start: start, current_period_end: end, price: { id: 'price_1' } }] }, ...over });
  const pay = (device: string, subscription: string, over: Record<string, unknown> = {}) => {
    const link = db.billing(device)?.session as string;
    const at = sessions.findIndex((x) => x.listedOn === link);
    if (at >= 0) sessions.splice(at, 1);
    sessions.push({ id: `cs_${++n}`, listedOn: link, payment_link: link, livemode: false, status: 'complete', payment_status: 'paid', subscription, customer: 'cus_1', ...over });
  };
  const subscribed = async (subId: string) => {
    const d = await joined();
    await d.c.billing('checkout');
    sub(subId);
    pay(d.id, subId);
    assert.equal((await d.account()).plan, 'plus');
    return d;
  };

  test('paying turns Plus on, and only a random reference reaches Stripe', async () => {
    const { c, id, account } = await joined();
    assert.deepEqual([(await account()).plan, (await account()).billing.price?.amount, (await account()).billing.test], ['included', 900, true]);
    assert.match((await c.billing('checkout')).url, /^https:\/\/buy\.stripe\.com\//);
    const made = seen.find((s) => s.path === 'payment_links')!;
    assert.equal(made.headers['stripe-version'], STRIPE_VERSION);
    assert.ok(made.headers['idempotency-key']);
    const p = new URLSearchParams(made.body);
    assert.deepEqual([p.get('line_items[0][price]'), p.get('restrictions[completed_sessions][limit]'), p.get('after_completion[type]')], ['price_1', '1', 'hosted_confirmation']);
    assert.ok(!/192\.168|7337|redirect/.test(made.body), 'nothing about the owner’s network');
    assert.ok(!made.body.includes(id) && !made.body.includes(id.slice(3)), 'not the Bevel’s id');
    assert.deepEqual([(await account()).plan, (await account()).billing.pending], ['included', true], 'opening the page grants nothing');
    sub('sub_a');
    pay(id, 'sub_a', { payment_status: 'unpaid' });
    assert.equal((await account()).plan, 'included', 'complete but not paid');
    pay(id, 'sub_a');
    const a = await account();
    assert.deepEqual([a.plan, a.billing.subscribed, a.billing.pending, a.limit.search], ['plus', true, false, 500]);
    assert.equal([...links.values()].at(-1)?.active, false, 'the paid link is switched off');
  });

  test('tapping twice opens one payment page, and a subscriber can’t subscribe again', async () => {
    const { c, id, account } = await joined();
    const two = await Promise.all([c.billing('checkout'), c.billing('checkout')]);
    assert.equal(two[0].url, two[1].url);
    assert.equal(seen.filter((s) => s.path === 'payment_links').length, 1);
    pay(id, 'sub_b', { payment_status: 'unpaid' });
    await assert.rejects(c.billing('checkout'), /being confirmed/);
    sub('sub_b');
    pay(id, 'sub_b');
    await assert.rejects(c.billing('checkout'), /already have/);
    assert.equal((await account()).plan, 'plus');
  });

  test('a payment on another link, or a live one, grants nothing', async () => {
    const { c, id, account } = await joined();
    await c.billing('checkout');
    sub('sub_c');
    pay(id, 'sub_c', { payment_link: 'plink_other' });
    assert.equal((await account()).plan, 'included');
    pay(id, 'sub_c', { livemode: true });
    assert.equal((await account()).plan, 'included');
    live = true;
    const other = await joined();
    await assert.rejects(other.c.billing('checkout'), /isn’t available/);
  });

  test('cancelling keeps Plus until it’s paid to, then ends; subscribing again works', async () => {
    const { c, id, account } = await subscribed('sub_d');
    assert.match((await c.billing('portal')).url, /^https:\/\/billing\.stripe\.com\//);
    sub('sub_d', { cancel_at_period_end: true });
    let a = await account();
    assert.deepEqual([a.plan, !!a.billing.endsAt], ['plus', true]);
    sub('sub_d', { status: 'canceled', cancel_at_period_end: true });
    a = await account();
    assert.deepEqual([a.plan, a.billing.subscribed], ['included', false]);
    await c.billing('checkout');
    sub('sub_d2');
    pay(id, 'sub_d2');
    assert.equal((await account()).plan, 'plus');
  });

  test('a failed renewal has three days’ grace', async () => {
    const { account } = await subscribed('sub_e');
    sub('sub_e', { status: 'past_due' }, nowS() - DAY);
    let a = await account();
    assert.deepEqual([a.plan, a.billing.pastDue], ['plus', true]);
    sub('sub_e', { status: 'past_due' }, nowS() - 4 * DAY);
    a = await account();
    assert.equal(a.plan, 'included');
    sub('sub_e', { status: 'unpaid' });
    assert.equal((await account()).plan, 'included');
  });

  test('when Stripe is down a paid plan stands, and nothing it says is printed', async () => {
    const { c, account } = await subscribed('sub_f');
    const printed: string[] = [];
    const real = console.error;
    console.error = (...x: unknown[]) => void printed.push(x.join(' '));
    down = true;
    assert.equal((await account()).plan, 'plus');
    await assert.rejects(c.billing('portal'), /isn’t available/);
    console.error = real;
    assert.ok(printed.length && !printed.join().includes('secret') && !printed.join().includes(KEY));
    const disk = readdirSync(dir).map((f) => readFileSync(join(dir, f)).toString('latin1')).join('');
    assert.ok(!disk.includes(KEY));
  });

  test('live keys are refused', () => {
    for (const k of ['sk_live_abcdefgh1', 'rk_live_abcdefgh1', 'pk_test_abcdefgh1', '', 'sk_test_']) {
      assert.equal(isTestKey(k), false);
      assert.throws(() => new Stripe(k), /test key/);
    }
  });

  test('from the phone: subscribe, pay and manage', async () => {
    const t = await startCore({ pack: null, cloud: { url, claim: db.newClaim() } });
    try {
      const { token } = await pairPhone(t);
      const call = api(t, token);
      await call('GET', '/v1/plan');
      const r = await call('POST', '/v1/plan/checkout', {});
      assert.match(r.data.url, /^https:\/\/buy\.stripe\.com\//, JSON.stringify(r.data));
      assert.equal((await call('GET', '/v1/plan')).data.account.plan, 'included');
      const id = t.core.store.getMeta('cloudId') as string;
      sub('sub_g');
      pay(id, 'sub_g');
      db.saveBilling(id, { checkedAt: 0 });
      assert.equal((await call('GET', '/v1/plan')).data.account.plan, 'plus');
      assert.match((await call('POST', '/v1/plan/portal', {})).data.url, /^https:\/\/billing\.stripe\.com\//);
    } finally {
      await t.close();
    }
  });
});
