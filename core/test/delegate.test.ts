/** The router, connected services and AI answers, against stand-in services on this computer. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { newKey, sealToExchange, toBase64 } from '../../shared/secure.ts';
import { SERVICES, estimateCost, type ServiceId } from '../src/delegate/catalog.ts';
import { needOf, routesFor } from '../src/delegate/router.ts';
import { api, pairPhone, startCore, type TestCore } from './helpers.ts';

test('the router picks the cheapest service that can do the job, and never an encyclopedia for a lawyer', () => {
  const ids = (q: string, connected: ServiceId[], tried: string[] = []) => routesFor(needOf(q), new Set(connected), tried).map((r) => r.service.id);
  assert.equal(needOf('best patent lawyer for hardware startups'), 'web');
  assert.deepEqual(ids('best patent lawyer for hardware startups', []), []);
  assert.deepEqual(ids('How does sourdough rise?', []), ['wikipedia']);
  assert.deepEqual(ids('price of copper', ['brave', 'openai']), ['brave', 'openai']);
  assert.equal(ids('How does sourdough rise?', ['brave', 'anthropic'])[0], 'wikipedia');
  assert.equal(ids('How does sourdough rise?', ['brave', 'anthropic'], ['wikipedia'])[0], 'brave');
  const hard = routesFor(needOf('Compare a SAFE and a convertible note for a hardware founder'), new Set<ServiceId>(['brave', 'openai', 'anthropic']));
  assert.equal(hard[0].service.kind, 'ai');
  assert.equal(hard[0].tier, 'strong');
  for (const s of SERVICES.filter((x) => x.models)) assert.ok(estimateCost(s, 'quick') < 0.05 && estimateCost(s, 'quick') < estimateCost(s, 'strong'));
});

describe('Connected services', () => {
  let web: Server;
  let base = '';
  let t: TestCore;
  const got: { path: string; auth: string; body: any }[] = [];
  const KEY = 'sk-test-secret-key-000987';
  let token = '';

  const read = (req: IncomingMessage) => new Promise<string>((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });

  before(async () => {
    web = createServer((req, res) => {
      void read(req).then((raw) => {
        const auth = String(req.headers.authorization ?? req.headers['x-api-key'] ?? req.headers['x-subscription-token'] ?? '');
        got.push({ path: (req.url ?? '').split('?')[0], auth, body: raw ? JSON.parse(raw) : null });
        res.setHeader('content-type', 'application/json');
        const json = (x: unknown, status = 200) => { res.statusCode = status; res.end(JSON.stringify(x)); };
        const path = (req.url ?? '').split('?')[0];
        if (!auth.includes(KEY)) return json({ error: { type: 'authentication_error', message: 'bad key' } }, 401);
        if (path === '/v1/models') return json({ data: [], has_more: false });
        if (path === '/res/v1/web/search') return json({ web: { results: [{ title: 'Copper', url: `${base}/page`, description: 'x' }] } });
        if (path === '/v1/responses') {
          const text = 'Copper is $5 a pound ([site](https://a.example/p)). Up 2% this week.';
          return json({
            output: [
              { type: 'web_search_call' },
              { type: 'message', content: [{ type: 'output_text', text, annotations: [
                { type: 'url_citation', url: 'https://a.example/p', title: 'A', start_index: text.indexOf('('), end_index: text.indexOf(')).') + 2 },
                { type: 'url_citation', url: 'https://b.example/', title: 'B', start_index: text.indexOf('Up'), end_index: text.length },
              ] }] },
            ],
            usage: { input_tokens: 16000, output_tokens: 100 },
          });
        }
        if (path.startsWith('/v1/messages')) {
          const resumed = JSON.parse(raw).messages.length > 1;
          const usage = { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: 1 } };
          if (!resumed) return json({ id: 'm1', type: 'message', role: 'assistant', model: 'x', stop_reason: 'pause_turn', usage, content: [{ type: 'text', text: 'Let me look.' }, { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } }] });
          return json({ id: 'm2', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', usage, content: [
            { type: 'text', text: 'It is blue.', citations: [{ type: 'web_search_result_location', url: 'https://c.example/', title: 'C', cited_text: 'blue', encrypted_index: 'e' }] },
          ] });
        }
        json({}, 404);
      });
    });
    await new Promise<void>((r) => web.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
    t = await startCore({ pack: null, serviceUrls: { brave: base, openai: base, anthropic: base } });
    token = (await pairPhone(t, 'Owner', 'install_services_00000001')).token;
  });
  after(async () => {
    await t.close();
    await new Promise<void>((r) => web.close(() => r()));
  });

  test('a key needs library protection, is checked, and is never shown or stored in plain', async () => {
    const call = api(t, token);
    let r = await call('PUT', '/v1/services/openai', { key: KEY });
    assert.match(r.data.error.message, /Library protection/);
    const p = t.core.store.listPhones()[0];
    const sec = async (what: string, v: Record<string, string>) => sealToExchange((await call('GET', '/v1/vault')).data.exchangeKey, `bevel-vault-v1|${what}|${p.id}`, v);
    const u = toBase64(newKey());
    const { recoveryKey } = (await call('POST', '/v1/vault/setup', await sec('setup', { u }))).data;
    await call('POST', '/v1/vault/confirm', await sec('confirm', { u, recoveryKey }));

    r = await call('PUT', '/v1/services/openai', { key: 'sk-wrong-key-123456' });
    assert.match(r.data.error.message, /didn’t accept/);
    for (const id of ['openai', 'anthropic', 'brave']) assert.equal((await call('PUT', `/v1/services/${id}`, { key: KEY })).status, 200, id);
    const list = (await call('GET', '/v1/services')).data;
    assert.ok(!JSON.stringify(list).includes(KEY));
    assert.equal(list.find((x: { id: string }) => x.id === 'openai').keyHint, '…0987');
    const files = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : [join(d, n)]));
    for (const f of files(t.dataDir)) assert.ok(!readFileSync(f).toString('latin1').includes(KEY), f);
    assert.equal((await api(t, null)('GET', '/v1/services')).status, 401);
  });

  test('an AI answer sends only the approved words, waits for a tap, and cites its pages', async () => {
    const call = api(t, token);
    const question = 'Compare today’s copper price with last week';
    got.length = 0;
    const plan = (await call('POST', '/v1/lookup/plan', { question, tried: ['brave', 'anthropic'] })).data;
    assert.equal(got.length, 0, 'planning sends nothing');
    assert.deepEqual([plan.destinations[0].id, plan.confirm], ['openai', true]);
    assert.ok(plan.destinations[0].cost > 0);
    // Choosing Advanced AI was the approval, unless it's personal, adds a word, or another AI was already paid.
    const ask = async (b: object) => (await call('POST', '/v1/lookup/plan', { question: 'Compare LoRaWAN and NB-IoT for a battery sensor', prefer: 'ai', ...b })).data;
    const chosen = await ask({});
    assert.deepEqual([chosen.destinations[0].kind, chosen.check, chosen.confirm], ['ai', [], false]);
    assert.equal(chosen.query, 'Compare LoRaWAN and NB-IoT for a battery sensor');
    assert.equal((await ask({ question: 'Compare my runway with Quillmoss' })).confirm, false, 'choosing it was the approval');
    assert.equal((await ask({ tried: ['anthropic'] })).confirm, true);
    assert.equal((await ask({ tried: ['brave'] })).confirm, false);
    assert.equal((await ask({ prefer: undefined })).confirm, true);
    const core = t.core as unknown as { provider: { kind: string }; complete: (s: string, u: string) => Promise<string> };
    const kind = core.provider.kind;
    const complete = core.complete;
    Object.defineProperty(core.provider, 'kind', { value: 'ollama', configurable: true });
    core.complete = async () => 'Compare LoRaWAN and NB-IoT for Quillmoss';
    const added = await ask({ previous: 'What does Quillmoss make?' });
    Object.defineProperty(core.provider, 'kind', { value: kind, configurable: true });
    core.complete = complete;
    assert.deepEqual([added.check, added.confirm], [['Quillmoss'], true]);
    assert.equal(got.length, 0, 'planning sends nothing');
    const r = (await call('POST', '/v1/lookup/run', { question, query: 'copper price now', destination: 'openai' })).data;
    assert.equal(r.text, 'Copper is $5 a pound [1]. Up 2% this week. [2]');
    assert.deepEqual(r.sources.map((s: { url: string }) => s.url), ['https://a.example/p', 'https://b.example/']);
    const sent = got.find((g) => g.path === '/v1/responses')?.body;
    assert.equal(sent.input, 'copper price now');
    assert.equal(sent.store, false);
    // Ticked lines go as they are, to an AI service only, and nothing else from the chat does.
    const history = [{ role: 'assistant', text: 'You are allergic to penicillin.' }];
    const run = (b: object) => call('POST', '/v1/lookup/run', { question, query: 'copper price now', destination: 'openai', history, ...b });
    got.length = 0;
    await run({ context: ['The budget is $300.'] });
    const input = String(got.find((g) => g.path === '/v1/responses')?.body.input);
    assert.ok(input.startsWith('copper price now\n\n') && input.endsWith('\n- The budget is $300.') && !input.includes('penicillin'));
    // Writing: a draft goes along, and no web search.
    got.length = 0;
    await run({ task: 'write', query: 'Make it shorter', draft: 'Dear Bob' });
    const made = got.find((g) => g.path === '/v1/responses')?.body;
    assert.ok(String(made.input).startsWith('Make it shorter') && String(made.input).includes('Dear Bob') && made.tools === undefined);
    assert.equal((await run({ task: 'write', draft: 'x'.repeat(8001) })).status, 400);
    // Hidden names never leave, whatever the phone sent, and come back in the answer.
    got.length = 0;
    const named = await run({ query: 'Compare Quillmoss', context: ['What is it? Rowan likes Quillmoss.'], names: [{ token: '[Product 1]', name: 'Quillmoss' }, { token: '[Person 1]', name: 'Rowan Achebe' }] });
    assert.ok(!/Quillmoss|Rowan/.test(JSON.stringify(got)) && JSON.stringify(got).includes('[Person 1] likes [Product 1]'));
    assert.deepEqual([named.data.raw, named.data.names.length], [named.data.text, 2]);
    assert.equal((await run({ names: [{ token: 'x', name: 'Rowan' }] })).status, 400);
    for (const bad of [['x'.repeat(1001)], [''], Array(17).fill('x'), 'x']) assert.equal((await run({ context: bad })).status, 400);
    got.length = 0;
    await run({ destination: 'brave', context: ['The budget is $300.'] });
    assert.ok(got.length > 0 && !JSON.stringify(got).includes('300'));
    assert.ok(r.cost > 0);
  });

  test('a paused Claude search is continued, and what it said before searching is dropped', async () => {
    const r = (await api(t, token)('POST', '/v1/lookup/run', { question: 'sky colour', query: 'sky colour', destination: 'anthropic' })).data;
    assert.equal(r.text, 'It is blue. [1]');
    assert.equal(r.sources[0].url, 'https://c.example/');
    assert.ok(r.cost > 0.02, 'both requests are counted');
  });

  test('spending is counted and the monthly limit is kept', async () => {
    const call = api(t, token);
    const spent = (await call('GET', '/v1/services')).data.find((x: { id: string }) => x.id === 'openai').spent;
    assert.ok(spent > 0);
    await call('PUT', '/v1/services/openai', { limit: spent });
    const r = await call('POST', '/v1/lookup/run', { question: 'copper', query: 'copper', destination: 'openai' });
    assert.equal(r.status, 402);
    const plan = (await call('POST', '/v1/lookup/plan', { question: 'price of copper', tried: ['brave', 'anthropic'] })).data;
    assert.deepEqual(plan.destinations, [], 'a service over its limit isn’t offered');
  });

  test('removing a service deletes its key', async () => {
    const call = api(t, token);
    assert.equal((await call('DELETE', '/v1/services/openai')).status, 200);
    assert.equal((await call('GET', '/v1/services')).data.find((x: { id: string }) => x.id === 'openai').connected, false);
    assert.equal((await call('POST', '/v1/lookup/run', { question: 'x', query: 'x', destination: 'openai' })).status, 400);
  });
});
