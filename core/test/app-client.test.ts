/**
 * Runs the phone app's own networking code (app/src/api) against a live Bevel Core,
 * so the app and the device can't drift apart unnoticed.
 */
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import * as shared from '../../shared/protocol.ts';
import { BevelClient, BevelError, type SavedDevice } from '../../app/src/api/client.ts';
import { findDevice, nearbyHosts, verifyAt } from '../../app/src/api/discover.ts';
import { keyFromBase64, sealRequest } from '../../shared/secure.ts';
import { BluetoothLink, createLink } from '../../app/src/api/link.ts';
import { pairWithDevice, parsePairUri } from '../../app/src/api/pairing.ts';
import * as appProtocol from '../../app/src/api/protocol.ts';
import type { Source } from '../../shared/protocol.ts';
import { pairUri } from '../src/pairing.ts';
import { SAMPLE_UPDATES, startCore, type TestCore } from './helpers.ts';

describe('The app client against Bevel Core', () => {
  let t: TestCore;
  let saved: SavedDevice;
  let client: BevelClient;

  before(async () => {
    t = await startCore({ updateSource: SAMPLE_UPDATES });
  });
  after(() => t.close());

  test('the app mirrors the protocol constants', () => {
    assert.equal(appProtocol.API_VERSION, shared.API_VERSION);
    assert.equal(appProtocol.DEFAULT_PORT, shared.DEFAULT_PORT);
    assert.equal(appProtocol.PAIR_URI_PREFIX, shared.PAIR_URI_PREFIX);
    assert.equal(appProtocol.NOTE_MAX_CHARS, shared.NOTE_MAX_CHARS);
    assert.equal(appProtocol.UPLOAD_MAX_BYTES, shared.UPLOAD_MAX_BYTES);
    assert.equal(appProtocol.HISTORY_MAX_TURNS, shared.HISTORY_MAX_TURNS);
    assert.equal(appProtocol.HISTORY_TURN_MAX_CHARS, shared.HISTORY_TURN_MAX_CHARS);
  });

  test('scanning the QR code pairs the phone', async () => {
    const { code } = t.core.openPairing();
    const uri = pairUri({ host: '127.0.0.1', port: t.core.listenPort, code, name: t.core.identity.name, id: t.core.identity.id });
    const target = parsePairUri(uri);
    assert.ok(target);
    assert.equal(target.code, code);
    assert.equal(target.name, t.core.identity.name);
    const result = await pairWithDevice(target, 'Test iPhone');
    saved = result.saved;
    assert.equal(saved.id, t.core.identity.id);
    assert.equal(saved.link, 'wifi');
    client = BevelClient.forDevice(saved);
  });

  test('a code for a different Bevel is refused before pairing', async () => {
    const { code } = t.core.openPairing();
    await assert.rejects(pairWithDevice({ host: '127.0.0.1', port: t.core.listenPort, code, id: 'bvl_someoneelse' }, 'x'), (e: unknown) => e instanceof BevelError && e.code === 'pairing_invalid');
    t.core.pairing.close();
  });

  test('bad QR codes are ignored', () => {
    assert.equal(parsePairUri('https://example.com'), null);
    assert.equal(parsePairUri('bevel://pair?h=1.2.3.4&c=12'), null);
  });

  test('device info and an answer that streams with sources', async () => {
    const device = await client.device();
    assert.equal(device.pack?.business, 'Demo Supply Co.');

    let sources: Source[] = [];
    let text = '';
    let conversationId = '';
    let done = false;
    const h = client.ask('What is the delivery fee within 15 miles?', undefined, {
      onStart: (e) => (conversationId = e.conversationId),
      onSources: (s) => (sources = s),
      onToken: (piece) => (text += piece),
      onDone: () => (done = true),
      onError: (err) => assert.fail(err.message),
    });
    await h.finished;
    assert.ok(done);
    assert.match(text, /\$35/);
    assert.ok(sources.length > 0);

    const list = await client.conversations();
    assert.equal(list[0].id, conversationId);
    const convo = await client.conversation(conversationId);
    assert.equal(convo.messages.length, 2);
  });

  test('errors from the device arrive as BevelError with the same code', async () => {
    let caught: BevelError | null = null;
    await client.ask('   ', undefined, { onError: (e) => (caught = e) }).finished;
    assert.equal((caught as BevelError | null)?.code, 'bad_request');
    await assert.rejects(client.conversation('cv_missing'), (e: unknown) => e instanceof BevelError && e.code === 'not_found' && e.status === 404);
  });

  test('check for updates, then install', async () => {
    const check = await client.checkUpdates();
    assert.equal(check.status, 'available');
    const applied = await client.applyUpdate();
    assert.equal(applied.installed, '1.1.0');
    assert.equal((await client.checkUpdates()).status, 'up-to-date');
  });

  test('an unreachable Bevel gives a clear error', async () => {
    const offline = BevelClient.forDevice({ ...saved, host: '127.0.0.1', port: 1 });
    await assert.rejects(offline.device(), (e: unknown) => e instanceof BevelError && e.code === 'unreachable');
    let err: BevelError | null = null;
    await offline.ask('hello', undefined, { onError: (e) => (err = e) }).finished;
    assert.ok(err);
  });

  test('Bluetooth says it is not available yet', async () => {
    assert.ok(createLink({ link: 'bluetooth', host: '', port: 0, token: null }) instanceof BluetoothLink);
    const bt = BevelClient.forDevice({ ...saved, link: 'bluetooth' });
    await assert.rejects(bt.device(), (e: unknown) => e instanceof BevelError && e.code === 'not_available');
  });

  test('unpairing revokes this phone', async () => {
    const phones = await client.phones();
    assert.ok(phones.some((p) => p.current && p.name === 'Test iPhone'));
    await client.unpair();
    await assert.rejects(client.device(), (e: unknown) => e instanceof BevelError && e.code === 'unauthorized');
  });
});

describe('Finding the Bevel again', () => {
  const pairTo = async (t: TestCore, install: string) => {
    const { code } = t.core.openPairing();
    return (await pairWithDevice({ host: '127.0.0.1', port: t.core.listenPort, code }, 'Finder', install)).saved;
  };

  test('it is found among other addresses, another Bevel and an impostor, and only itself is accepted', async () => {
    const mine = await startCore({ pack: null });
    const other = await startCore({ pack: null });
    // Copies this Bevel's id, but can't answer sealed requests.
    const impostor = createHttpServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(req.url === '/v1/hello' ? { id: mine.core.identity.id, name: 'Copy', apiVersion: 2 } : { n: 'AAAA', c: 'AAAA' }));
    });
    await new Promise<void>((r) => impostor.listen(0, '127.0.0.1', () => r()));
    const at = (port: number) => ({ host: '127.0.0.1', port });
    const fake = (impostor.address() as AddressInfo).port;
    try {
      const saved = await pairTo(mine, 'install_finder_0000000001');
      const moved = { ...saved, port: 9 };
      const r = await findDevice(moved, [at(1), at(other.core.listenPort), at(fake), at(mine.core.listenPort)], { concurrency: 1 });
      assert.equal(r.saved?.port, mine.core.listenPort);
      assert.equal(r.saved?.key, saved.key);
      assert.equal((await findDevice(moved, [at(1), at(other.core.listenPort), at(fake)])).saved, null);
      await assert.rejects(verifyAt(saved, at(fake)), 'Change address has the same check');
      await assert.rejects(verifyAt(saved, at(other.core.listenPort)), /different Bevel/);
      assert.equal((await findDevice({ ...moved, key: undefined }, [at(mine.core.listenPort)])).saved, null, 'never without a pairing key');

      mine.core.removePhone(saved.phoneId);
      const gone = await findDevice(moved, [at(mine.core.listenPort)]);
      assert.equal(gone.saved, null);
      assert.equal(gone.issue?.code, 'unauthorized');
    } finally {
      await mine.close();
      await other.close();
      await new Promise<void>((r) => impostor.close(() => r()));
    }
  });

  test('a wrong phone clock is reported as that, not as being unpaired', async () => {
    const t = await startCore({ pack: null });
    const realNow = Date.now;
    try {
      const saved = await pairTo(t, 'install_finder_0000000002');
      const { key, phoneId, token } = saved;
      Date.now = () => realNow() - 10 * 60_000;
      const env = sealRequest(keyFromBase64(key as string), phoneId, { method: 'GET', path: '/v1/device', token });
      Date.now = realNow;
      const res = await fetch(`${t.base}/v1/secure`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(env) });
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'clock');
    } finally {
      Date.now = realNow;
      await t.close();
    }
  });

  test('only the phone’s own private network is searched, nearest the last address first', () => {
    const hosts = nearbyHosts('192.168.1.50', '192.168.1.154');
    assert.equal(hosts.length, 253);
    assert.equal(hosts[0], '192.168.1.154');
    assert.ok(!hosts.includes('192.168.1.50') && hosts.every((h) => h.startsWith('192.168.1.')));
    for (const ip of ['8.8.8.8', '172.32.0.1', '0.0.0.0', '', 'fe80::1']) assert.deepEqual(nearbyHosts(ip, '192.168.1.154'), []);
  });
});
