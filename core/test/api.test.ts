import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, describe, test } from 'node:test';
import type { ServerStreamMessage } from '../../shared/protocol.ts';
import { api, ask, pairPhone, startCore, type TestCore } from './helpers.ts';
import { directionKeys, openReply, pairFinish, pairStart, seal, sealRequest, type Sealed } from '../../shared/secure.ts';

/** Message types in order, ignoring device status updates (thinking/idle). */
const types = (ms: ServerStreamMessage[]) => [...new Set(ms.filter((m) => m.type !== 'status').map((m) => m.type))];

/** fetch() can't set Host, so use node:http for the spoofed-host check. */
function getWithHost(base: string, path: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(`${base}${path}`, { headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}

describe('Bevel Core API', () => {
  let t: TestCore;
  before(async () => {
    t = await startCore();
  });
  after(() => t.close());

  test('hello is public and says whether pairing is open', async () => {
    const { status, data } = await api(t, null)('GET', '/v1/hello');
    assert.equal(status, 200);
    assert.equal(data.apiVersion, 2);
    assert.equal(data.pairingOpen, false);
    assert.match(data.id, /^bvl_/);
  });

  test('pairing needs an open window and the right code, which never crosses the network', async () => {
    const post = (path: string, body: unknown) => api(t, null)('POST', path, body);
    const id = t.core.identity.id;
    let start = pairStart('123456', id);
    let r = await post('/v1/pair/start', { sid: start.sid, share: start.share });
    assert.equal(r.status, 403);
    assert.equal(r.data.error.code, 'pairing_closed');

    const { code } = t.core.openPairing();
    const wrong = code === '000000' ? '111111' : '000000';
    start = pairStart(wrong, id);
    r = await post('/v1/pair/start', { sid: start.sid, share: start.share });
    assert.equal(r.status, 200);
    const state = start.state;
    const answer = r.data;
    assert.throws(() => pairFinish(state, answer.share, answer.proof), /doesn't match/, 'the phone sees a wrong code');

    start = pairStart(code, id);
    const body = { sid: start.sid, share: start.share };
    assert.ok(!JSON.stringify(body).includes(code), 'the code itself is never sent');
    r = await post('/v1/pair/start', body);
    const fin = pairFinish(start.state, r.data.share, r.data.proof);
    // A proof that doesn't match is refused, and the attempt can't be finished twice.
    const { toDevice } = directionKeys(fin.pairKey);
    const details = seal(toDevice, `bevel-pair-v1|${start.sid}`, { phoneName: 'Pixel test' });
    r = await post('/v1/pair/finish', { sid: start.sid, proof: fin.proof.replace(/^./, (ch) => (ch === 'A' ? 'B' : 'A')), details });
    assert.equal(r.data.error.code, 'pairing_invalid');
    r = await post('/v1/pair/finish', { sid: start.sid, proof: fin.proof, details });
    assert.equal(r.data.error.code, 'pairing_invalid', 'one finish per start');

    const ok = await pairPhone(t, 'Pixel test');
    assert.ok(ok.token.length > 30);
    assert.equal(ok.device.pack?.id, 'demo-supply');
    start = pairStart(code, id);
    r = await post('/v1/pair/start', { sid: start.sid, share: start.share });
    assert.equal(r.data.error.code, 'pairing_closed', 'one phone per window');

    assert.equal((await post('/v1/pair', { code, phoneName: 'Old app' })).status, 410, 'plain pairing is gone');
  });

  test('every attempt uses a try, and five lock the window', async () => {
    t.core.openPairing();
    let last;
    for (let i = 0; i < 6; i++) {
      const s = pairStart('99999' + i, t.core.identity.id);
      last = await api(t, null)('POST', '/v1/pair/start', { sid: s.sid, share: s.share });
    }
    assert.equal(last?.data.error.code, 'rate_limited');
    assert.equal(t.core.pairing.isOpen, false);
  });

  test('the device endpoint needs a paired phone', async () => {
    assert.equal((await api(t, null)('GET', '/v1/device')).status, 401);
    assert.equal((await api(t, 'not-a-token')('GET', '/v1/device')).status, 401);
    const { token } = await pairPhone(t);
    const { status, data } = await api(t, token)('GET', '/v1/device');
    assert.equal(status, 200);
    assert.equal(data.model.provider, 'mock');
    assert.equal(data.model.ready, true);
    assert.equal(data.pack.searchMode, 'vector');
    assert.equal(data.status, 'idle');
  });

  test('asking streams sources then tokens, and the conversation is saved on the device', async () => {
    const { token } = await pairPhone(t);
    const msgs = await ask(t, token, 'How many days do customers have to return an item?');
    assert.deepEqual(types(msgs), ['ready', 'start', 'sources', 'token', 'done']);
    const sources = msgs.find((m) => m.type === 'sources');
    assert.ok(sources && sources.type === 'sources' && sources.sources.some((s) => s.file === 'returns-policy.md'));
    const answer = msgs.filter((m) => m.type === 'token').map((m) => (m as { text: string }).text).join('');
    assert.match(answer, /14 days/);
    assert.match(answer, /\[\d\]/, 'answer cites a source');

    const start = msgs.find((m) => m.type === 'start') as Extract<ServerStreamMessage, { type: 'start' }>;
    const list = await api(t, token)('GET', '/v1/conversations');
    assert.equal(list.data[0].id, start.conversationId);
    assert.equal(list.data[0].messageCount, 2);
    const convo = await api(t, token)('GET', `/v1/conversations/${start.conversationId}`);
    assert.equal(convo.data.messages[1].text, answer);
    assert.equal(convo.data.messages[1].sources.length, (sources as { sources: unknown[] }).sources.length);
  });

  test('a follow-up continues the same conversation', async () => {
    const { token } = await pairPhone(t);
    const first = await ask(t, token, 'What does delivery cost?');
    const { conversationId } = first.find((m) => m.type === 'start') as Extract<ServerStreamMessage, { type: 'start' }>;
    const second = await ask(t, token, 'And over $750?', { conversationId });
    const start2 = second.find((m) => m.type === 'start') as Extract<ServerStreamMessage, { type: 'start' }>;
    assert.equal(start2.conversationId, conversationId);
    const convo = await api(t, token)('GET', `/v1/conversations/${conversationId}`);
    assert.equal(convo.data.messages.length, 4);
  });

  test('conversations are private to the phone that asked', async () => {
    const a = await pairPhone(t, 'Phone A');
    const b = await pairPhone(t, 'Phone B');
    const msgs = await ask(t, a.token, 'Store hours on Saturday?');
    const { conversationId } = msgs.find((m) => m.type === 'start') as Extract<ServerStreamMessage, { type: 'start' }>;
    assert.equal((await api(t, b.token)('GET', `/v1/conversations/${conversationId}`)).status, 404);
    const bAsk = await ask(t, b.token, 'Hours?', { conversationId });
    assert.equal(bAsk.at(-1)?.type, 'error');
    assert.equal((await api(t, b.token)('DELETE', `/v1/conversations/${conversationId}`)).status, 404);
    assert.equal((await api(t, a.token)('DELETE', `/v1/conversations/${conversationId}`)).status, 204);
    assert.equal((await api(t, a.token)('GET', `/v1/conversations/${conversationId}`)).status, 404);
  });

  test('empty questions are rejected', async () => {
    const { token } = await pairPhone(t);
    const msgs = await ask(t, token, '   ');
    const last = msgs.at(-1);
    assert.ok(last?.type === 'error' && last.code === 'bad_request');
  });

  test('phones can be listed and unpaired', async () => {
    const me = await pairPhone(t, 'Me');
    const other = await pairPhone(t, 'Other');
    const list = await api(t, me.token)('GET', '/v1/phones');
    const mine = list.data.find((p: { id: string }) => p.id === me.phoneId);
    assert.equal(mine.current, true);
    assert.equal((await api(t, me.token)('DELETE', `/v1/phones/${other.phoneId}`)).status, 204);
    assert.equal((await api(t, other.token)('GET', '/v1/device')).status, 401);
    assert.equal((await api(t, me.token)('POST', '/v1/unpair')).status, 204);
    assert.equal((await api(t, me.token)('GET', '/v1/device')).status, 401);
  });

  test('the same phone pairing again gets its conversations back', async () => {
    const installId = 'install_0123456789abcdef';
    const first = await pairPhone(t, 'Returning phone', installId);
    const msgs = await ask(t, first.token, 'What does delivery cost?');
    const { conversationId } = msgs.find((m) => m.type === 'start') as Extract<ServerStreamMessage, { type: 'start' }>;

    assert.equal((await api(t, first.token)('POST', '/v1/unpair')).status, 204);
    assert.equal((await api(t, first.token)('GET', '/v1/device')).status, 401, 'the old token stops working');

    const again = await pairPhone(t, 'Returning phone', installId);
    assert.equal(again.phoneId, first.phoneId);
    const list = await api(t, again.token)('GET', '/v1/conversations');
    assert.ok(list.data.some((c: { id: string }) => c.id === conversationId));
    const phones = await api(t, again.token)('GET', '/v1/phones');
    assert.equal(phones.data.filter((p: { id: string }) => p.id === first.phoneId).length, 1);

    // Another install can't claim them.
    const stranger = await pairPhone(t, 'Other phone', 'install_fedcba9876543210');
    assert.notEqual(stranger.phoneId, first.phoneId);
    assert.equal((await api(t, stranger.token)('GET', `/v1/conversations/${conversationId}`)).status, 404);
  });

  test('an unpaired phone is left out of the phone list', async () => {
    const me = await pairPhone(t, 'Lister');
    const gone = await pairPhone(t, 'Gone phone', 'install_gone_0123456789');
    assert.equal((await api(t, gone.token)('POST', '/v1/unpair')).status, 204);
    const phones = await api(t, me.token)('GET', '/v1/phones');
    assert.ok(!phones.data.some((p: { id: string }) => p.id === gone.phoneId));
    assert.equal((await api(t, me.token)('DELETE', `/v1/phones/${gone.phoneId}`)).status, 404);
  });

  test('without an install id, unpairing deletes the conversations', async () => {
    const p = await pairPhone(t, 'Old app');
    const msgs = await ask(t, p.token, 'What does delivery cost?');
    const { conversationId } = msgs.find((m) => m.type === 'start') as Extract<ServerStreamMessage, { type: 'start' }>;
    assert.equal((await api(t, p.token)('POST', '/v1/unpair')).status, 204);
    assert.equal(t.core.store.conversationOwner(conversationId), null);
  });

  test('an encrypted phone is refused in plain, on HTTP and on the stream', async () => {
    const p = await pairPhone(t, 'Encrypted');
    const r = await api(t, p.token, { plain: true })('GET', '/v1/device');
    assert.equal(r.status, 403);
    assert.equal(r.data.error.code, 'encryption_required');
    // A spoofed "internal" header doesn't help.
    const spoof = await fetch(`${t.base}/v1/device`, { headers: { authorization: `Bearer ${p.token}`, 'x-bevel-internal': 'guess' } });
    assert.equal(spoof.status, 403);
    const msgs = await new Promise<ServerStreamMessage[]>((resolve) => {
      const ws = new WebSocket(t.ws);
      const got: ServerStreamMessage[] = [];
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: p.token }));
      ws.onmessage = (e) => got.push(JSON.parse(String(e.data)));
      ws.onclose = () => resolve(got);
    });
    assert.equal(msgs[0]?.type, 'error');
  });

  test('sealed requests can’t be replayed, altered, delayed, or used with another phone’s token', async () => {
    const me = await pairPhone(t, 'Me');
    const other = await pairPhone(t, 'Other');
    const post = (body: unknown) => fetch(`${t.base}/v1/secure`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    const env = sealRequest(me.key, me.phoneId, { method: 'GET', path: '/v1/device', token: me.token });
    const first = await post(env);
    assert.equal(first.status, 200);
    assert.equal(openReply(me.key, env, (await first.json()) as Sealed).status, 200);
    assert.equal((await post(env)).status, 401, 'a replay is refused');

    const altered = { ...env, c: env.c.replace(/^./, (ch) => (ch === 'A' ? 'B' : 'A')) };
    assert.equal((await post(altered)).status, 401);

    const { toDevice } = directionKeys(me.key);
    const stale = { v: 1, kid: me.phoneId, ...seal(toDevice, `bevel-http-v1|${me.phoneId}`, { method: 'GET', path: '/v1/device', token: me.token, ts: Date.now() - 10 * 60_000 }) };
    assert.equal((await post(stale)).status, 401, 'an old request is refused');

    const borrowed = sealRequest(me.key, me.phoneId, { method: 'GET', path: '/v1/device', token: other.token });
    const res = await post(borrowed);
    assert.equal(openReply(me.key, borrowed, (await res.json()) as Sealed).status, 401, 'my key only carries my token');

    const pairing = sealRequest(me.key, me.phoneId, { method: 'POST', path: '/v1/pair/start', token: me.token });
    assert.equal((await post(pairing)).status, 400, 'the link doesn’t carry pairing');
  });

  test('unpairing deletes the phone’s key', async () => {
    const p = await pairPhone(t, 'Leaving');
    assert.equal((await api(t, p.token)('POST', '/v1/unpair')).status, 204);
    assert.equal(t.core.pairKeyOf(p.phoneId), null);
    assert.equal((await api(t, p.token)('GET', '/v1/device')).status, 401);
  });

  test('the local pairing page answers only to this computer', async () => {
    const page = await fetch(`${t.base}/`);
    assert.equal(page.status, 200);
    assert.equal(await getWithHost(t.base, '/', 'bevel.example'), 404, 'blocks DNS-rebinding style requests');
    const noHeader = await fetch(`${t.base}/local/pair`, { method: 'POST' });
    assert.equal(noHeader.status, 403);
    const ok = await fetch(`${t.base}/local/pair`, { method: 'POST', headers: { 'x-bevel-local': '1' } });
    assert.equal(ok.status, 200);
    assert.equal(t.core.pairing.isOpen, true);
    t.core.pairing.close();
  });

  test('other websites get no CORS access', async () => {
    const res = await fetch(`${t.base}/v1/hello`, { headers: { origin: 'https://evil.example' } });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    const dev = await fetch(`${t.base}/v1/hello`, { headers: { origin: 'http://localhost:8081' } });
    assert.equal(dev.headers.get('access-control-allow-origin'), 'http://localhost:8081');
  });
});

describe('Stopping and waiting', () => {
  let t: TestCore;
  before(async () => {
    t = await startCore({ mockDelayMs: 25 });
  });
  after(() => t.close());

  test('cancel stops an answer and keeps what was said so far', async () => {
    const { token } = await pairPhone(t);
    const msgs = await ask(t, token, 'Explain the return window for power tools', { cancelAfterTokens: 3 });
    const done = msgs.at(-1);
    assert.ok(done?.type === 'done' && done.stopped);
    const { conversationId } = msgs.find((m) => m.type === 'start') as Extract<ServerStreamMessage, { type: 'start' }>;
    const convo = await api(t, token)('GET', `/v1/conversations/${conversationId}`);
    assert.equal(convo.data.messages[1].stopped, true);
    assert.ok(convo.data.messages[1].text.length > 0);
  });

  test('two phones asking at once are answered one after the other', async () => {
    const a = await pairPhone(t, 'A');
    const b = await pairPhone(t, 'B');
    const [ra, rb] = await Promise.all([ask(t, a.token, 'What are the store hours?'), ask(t, b.token, 'What does delivery cost?')]);
    assert.equal(ra.at(-1)?.type, 'done');
    assert.equal(rb.at(-1)?.type, 'done');
    assert.equal(t.core.status, 'idle');
  });
});

describe('Without a knowledge pack', () => {
  let t: TestCore;
  before(async () => {
    t = await startCore({ pack: null });
  });
  after(() => t.close());

  test('asking still answers: a personal library can start blank', async () => {
    const { token, device } = await pairPhone(t);
    assert.equal(device.pack, null);
    assert.equal(device.library.sources, 0);
    const msgs = await ask(t, token, 'Hello?');
    assert.equal(msgs.at(-1)?.type, 'done');
  });
});
