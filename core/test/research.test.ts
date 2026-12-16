/**
 * Deep research against a stand-in SearXNG server on this computer (no internet):
 * plan → approve → search and read → keep some pages → they answer questions.
 */
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { BevelClient } from '../../app/src/api/client.ts';
import { pairWithDevice } from '../../app/src/api/pairing.ts';
import { looksPersonal, scrubPrivate, wordsToCheck } from '../src/core.ts';
import { assertPublicHost, isPrivateAddress, readableText } from '../src/research/search.ts';
import { api, pairPhone, startCore, type TestCore } from './helpers.ts';

const PAGES: Record<string, string> = {
  '/ohm': `<html><head><title>Ohm's law explained</title></head><body><nav>Home · About · Menu</nav>
    <article><h1>Ohm's law</h1><p>Ohm's law says that the current through a conductor is proportional to the voltage across it: V = I × R.</p>
    <p>${'A resistor of 100 ohms with 5 volts across it carries 50 milliamps. '.repeat(12)}</p><h2>History</h2><p>Georg Ohm published it in 1827.</p></article>
    <footer>Cookie settings</footer><script>trackEverything()</script></body></html>`,
  '/acdc': `<html><head><title>AC versus DC</title></head><body><main><p>${'Alternating current changes direction many times a second; direct current flows one way. Household outlets in the US supply AC at 60 hertz. '.repeat(6)}</p></main></body></html>`,
  '/tiny': '<html><body><p>Too short.</p></body></html>',
};

describe('Deep research', () => {
  let web: Server;
  let base = '';
  const searches: string[] = [];
  let results: { title: string; url: string; content: string }[] | null = null;
  let t: TestCore;

  before(async () => {
    web = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname === '/search') {
        searches.push(url.searchParams.get('q') ?? '');
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            results: results ?? [
              { title: "Ohm's law", url: `${base}/ohm`, content: 'Current, voltage and resistance' },
              { title: 'AC and DC', url: `${base}/acdc`, content: 'Two kinds of current' },
              { title: 'Tiny', url: `${base}/tiny`, content: 'Short page' },
              { title: 'Broken', url: `${base}/missing`, content: 'Not there' },
            ],
          }),
        );
        return;
      }
      const to = { '/moved': '/ohm', '/loop': '/loop' }[url.pathname];
      if (to) {
        res.writeHead(302, { location: to }).end();
        return;
      }
      const page = PAGES[url.pathname];
      res.statusCode = page ? 200 : 404;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(page ?? 'not found');
    });
    await new Promise<void>((r) => web.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
    t = await startCore({ pack: null, research: { provider: 'searxng', searxngUrl: base, language: 'en', braveKey: null, allowPrivateHosts: true } });
  });
  after(async () => {
    await t.close();
    await new Promise<void>((r) => web.close(() => r()));
  });

  test('the plan says what will be searched and where, and sends nothing yet', async () => {
    const { token } = await pairPhone(t);
    const plan = (await api(t, token)('POST', '/v1/research/plan', { topic: 'Electrical engineering basics' })).data;
    assert.deepEqual(plan.queries, ['Electrical engineering basics']);
    assert.equal(plan.provider.name, 'SearXNG');
    assert.equal(plan.provider.sendsTo, new URL(base).host);
    assert.equal(searches.length, 0, 'planning sends nothing');
  });

  test('approved searches find and read pages; the kept ones answer questions', async () => {
    const { code } = t.core.openPairing();
    const { saved } = await pairWithDevice({ host: '127.0.0.1', port: t.core.listenPort, code }, 'Researcher', 'install_research_00000001');
    const client = BevelClient.forDevice(saved);
    const plan = await client.researchPlan('Electrical engineering basics');
    const found = await client.researchRun(plan.id, ['ohms law', 'ac vs dc']);
    assert.deepEqual(searches.slice(-2), ['ohms law', 'ac vs dc'], 'exactly the approved searches');
    assert.deepEqual(found.pages.map((p) => p.title).sort(), ['AC versus DC', "Ohm's law explained"], 'short and broken pages are left out');
    const ohm = found.pages.find((p) => p.title.startsWith('Ohm'));
    assert.ok(ohm && !ohm.preview.includes('Cookie') && !ohm.preview.includes('Menu'), 'menus and footers are dropped');

    const result = await client.researchSave(plan.id, [ohm.id], false);
    assert.equal(result.pages, 1);
    assert.equal(result.collection.name, 'Electrical engineering basics');
    const list = await client.library();
    const web = list.sources.filter((s) => s.kind === 'web');
    assert.equal(web.length, 1);
    assert.equal(web[0].origin, ohm.url);
    assert.equal(web[0].collection.kind, 'topic');

    const sources = await new Promise<{ file: string }[]>((resolve) => {
      let got: { file: string }[] = [];
      client.ask('What did Georg Ohm publish in 1827?', undefined, { onSources: (x) => (got = x), onDone: () => resolve(got), onError: () => resolve(got) }, []);
    });
    assert.ok(sources.some((x) => x.file === ohm.url), 'answers cite the page');

    // Deleting the topic's last page removes the topic.
    await client.removeSource(web[0].id);
    assert.equal((await client.library()).sources.length, 0);
  });

  test('look further sends exactly the approved words, answers with links, and leaves the library alone', async () => {
    const { token } = await pairPhone(t);
    const call = api(t, token);
    const count = searches.length;
    const plan = (await call('POST', '/v1/lookup/plan', { question: 'What is Ohm’s law? Mail me at jo@example.com or 555-010-0199' })).data;
    assert.equal(searches.length, count, 'planning sends nothing');
    assert.doesNotMatch(plan.query, /@|555/);
    assert.deepEqual(plan.destinations.map((d: { id: string; cost: number }) => [d.id, d.cost]), [['wikipedia', 0]]);

    const before = (await call('GET', '/v1/library')).data.sources.length;
    const r = (await call('POST', '/v1/lookup/run', { question: 'What did Georg Ohm publish?', query: 'ohm law history', destination: 'wikipedia' })).data;
    assert.deepEqual(searches.slice(count), ['ohm law history']);
    assert.ok(r.sources.length && r.sources.every((s: { url: string }) => s.url.startsWith(base)));
    assert.ok(r.text.length > 0);
    assert.equal((await call('GET', '/v1/library')).data.sources.length, before);
    assert.equal((await call('POST', '/v1/lookup/run', { question: 'x', query: 'x', destination: 'elsewhere' })).status, 400);
    assert.equal((await call('POST', '/v1/lookup/run', { question: 'x', query: ' ', destination: 'wikipedia' })).status, 400);
    assert.equal(searches.length, count + 1);
  });

  test('a page that redirects is followed, and a redirect loop ends', async () => {
    const { token } = await pairPhone(t);
    results = [{ title: 'Moved', url: `${base}/moved`, content: '' }, { title: 'Loop', url: `${base}/loop`, content: '' }];
    const r = (await api(t, token)('POST', '/v1/lookup/run', { question: 'Georg Ohm', query: 'ohm', destination: 'wikipedia' })).data;
    results = null;
    assert.ok(r.sources.length && r.sources.every((s: { url: string }) => s.url === `${base}/ohm`));
  });

  test('an expired or unknown research id, and an empty choice, are refused', async () => {
    const { token } = await pairPhone(t);
    const call = api(t, token);
    assert.equal((await call('POST', '/v1/research/run', { id: 'nope', queries: ['x'] })).status, 404);
    const plan = (await call('POST', '/v1/research/plan', { topic: 'Batteries' })).data;
    await call('POST', '/v1/research/run', { id: plan.id, queries: ['batteries'] });
    assert.equal((await call('POST', '/v1/research/save', { id: plan.id, pageIds: [], report: false })).status, 400);
  });
});

test('page reading keeps the article and drops menus, scripts and footers', () => {
  const text = readableText(PAGES['/ohm']);
  assert.match(text, /## Ohm's law/);
  assert.match(text, /V = I × R/);
  assert.doesNotMatch(text, /trackEverything|Cookie settings|Home · About/);
});

test('pages on this computer or the local network are refused', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.154', '172.16.0.1', '169.254.1.1', '::1', 'fd00::1', '::ffff:192.168.0.1']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '151.101.1.69', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
  await assert.rejects(assertPublicHost('http://192.168.1.1/admin'), /private network/);
  await assert.rejects(assertPublicHost('http://localhost:7337/'), /private network/);
  await assert.rejects(assertPublicHost('file:///etc/passwd'), /Only web pages/);
});

test('private words are removed or shown, whatever the model does', () => {
  assert.equal(scrubPrivate('Quillmoss SAFE $3M cap, jo@example.com +1 555-010-0199'), 'Quillmoss SAFE cap,');
  assert.deepEqual(wordsToCheck('quillmoss safe pricing 2026', 'What should Quillmoss charge Rowan for 2026?'), ['quillmoss', '2026']);
  assert.deepEqual(wordsToCheck('sourdough starter fermentation', 'How does sourdough starter ferment?'), []);
  for (const q of ['How much runway do I have left?', 'What is my passport number?', 'Why did I pick LoRaWAN?']) assert.equal(looksPersonal(q), true, q);
  for (const q of ['How does LoRaWAN save battery?', 'How do I fix a leaking tap?']) assert.equal(looksPersonal(q), false, q);
});
