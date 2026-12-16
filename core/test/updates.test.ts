import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { generatePublisherKey, signPack } from '../src/signing.ts';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { zipSync } from 'fflate';
import { api, ask, pairPhone, SAMPLE_UPDATES, startCore, type TestCore } from './helpers.ts';

describe('Updates', () => {
  test('without an update source, the app is told updates are not set up', async () => {
    const t = await startCore();
    try {
      const { token } = await pairPhone(t);
      const { data } = await api(t, token)('GET', '/v1/updates');
      assert.equal(data.status, 'unavailable');
      assert.match(data.detail, /aren’t set up/);
      assert.equal((await api(t, token)('POST', '/v1/updates/apply')).status, 409);
    } finally {
      await t.close();
    }
  });

  test('a folder source offers 1.1.0, installs it, and the new document answers questions', async () => {
    const t = await startCore({ updateSource: SAMPLE_UPDATES });
    try {
      const { token } = await pairPhone(t);
      const call = api(t, token);
      let r = await call('GET', '/v1/updates');
      assert.equal(r.data.status, 'available');
      assert.equal(r.data.installed, '1.0.0');
      assert.equal(r.data.latest, '1.1.0');
      assert.equal(r.data.notes, 'Adds the holiday returns policy.');

      r = await call('POST', '/v1/updates/apply');
      assert.equal(r.status, 200);
      assert.equal(r.data.installed, '1.1.0');
      assert.equal(r.data.pack.documents, 7);

      r = await call('GET', '/v1/updates');
      assert.equal(r.data.status, 'up-to-date');
      assert.equal((await call('POST', '/v1/updates/apply')).status, 409);

      const msgs = await ask(t, token, 'Until when can holiday gifts be returned?');
      const answer = msgs.filter((m) => m.type === 'token').map((m) => (m as { text: string }).text).join('');
      assert.match(answer, /January 15/);
    } finally {
      await t.close();
    }
  });

  describe('from an https-style URL with a zip', () => {
    let server: Server;
    let manifestUrl = '';
    before(async () => {
      const dir = join(SAMPLE_UPDATES, 'demo-supply-1.1.0');
      const files: Record<string, Uint8Array> = {};
      const walk = (d: string) => {
        for (const n of readdirSync(d)) {
          const p = join(d, n);
          if (statSync(p).isDirectory()) walk(p);
          else files[`demo-supply-1.1.0/${relative(dir, p)}`] = new Uint8Array(readFileSync(p));
        }
      };
      walk(dir);
      const zip = zipSync(files);
      server = createServer((req, res) => {
        if (req.url === '/updates.json') {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ packs: [{ id: 'demo-supply', version: '1.1.0', notes: 'Holiday returns', url: 'packs/demo-supply-1.1.0.zip' }] }));
        } else if (req.url === '/packs/demo-supply-1.1.0.zip') {
          res.setHeader('content-type', 'application/zip');
          res.end(Buffer.from(zip));
        } else {
          res.statusCode = 404;
          res.end();
        }
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      manifestUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/updates.json`;
    });
    after(() => new Promise<void>((r) => server.close(() => r())));

    test('downloads, unzips and installs the newer pack', async () => {
      const t = await startCore({ updateSource: manifestUrl });
      try {
        const { token } = await pairPhone(t);
        const check = await api(t, token)('GET', '/v1/updates');
        assert.equal(check.data.status, 'available');
        assert.equal(check.data.notes, 'Holiday returns');
        const applied = await api(t, token)('POST', '/v1/updates/apply');
        assert.equal(applied.status, 200);
        assert.equal(applied.data.installed, '1.1.0');
      } finally {
        await t.close();
      }
    });
  });
});

describe('Signed updates and rollback', () => {
  const work = mkdtempSync(join(tmpdir(), 'bevel-signed-'));
  const key = generatePublisherKey();
  const trustedKeys = [{ name: 'Bevel', key: key.publicKey }];
  // An update source holding a copy of 1.1.0 that we can sign or change.
  const source = join(work, 'updates');
  const pack = join(source, 'demo-supply-1.1.0');
  cpSync(join(SAMPLE_UPDATES, 'demo-supply-1.1.0'), pack, { recursive: true });
  after(() => rmSync(work, { recursive: true, force: true }));

  test('a Bevel device refuses unsigned updates', async () => {
    const t = await startCore({ updateSource: source, trustedKeys, testMode: false });
    try {
      const { token } = await pairPhone(t);
      const r = await api(t, token)('GET', '/v1/updates');
      assert.equal(r.data.status, 'unavailable');
      assert.match(r.data.detail, /isn’t signed/);
      assert.equal((await api(t, token)('POST', '/v1/updates/apply')).data.error.code, 'update_failed');
    } finally {
      await t.close();
    }
  });

  test('a signed update installs, says who signed it, and can be rolled back and forward', async () => {
    signPack(pack, key.privateKey);
    const t = await startCore({ updateSource: source, trustedKeys, testMode: false });
    try {
      const { token } = await pairPhone(t);
      const call = api(t, token);
      let r = await call('GET', '/v1/updates');
      assert.equal(r.data.status, 'available');
      assert.equal(r.data.signedBy, 'Bevel');
      r = await call('POST', '/v1/updates/apply');
      assert.equal(r.data.installed, '1.1.0');
      assert.equal(r.data.signedBy, 'Bevel');
      assert.equal((await call('GET', '/v1/updates')).data.previous, '1.0.0');

      r = await call('POST', '/v1/updates/rollback');
      assert.equal(r.data.installed, '1.0.0');
      assert.equal(r.data.pack.documents, 6);
      assert.equal((await call('GET', '/v1/updates')).data.previous, '1.1.0', 'and forward again');
      r = await call('POST', '/v1/updates/rollback');
      assert.equal(r.data.installed, '1.1.0');
    } finally {
      await t.close();
    }
  });

  test('a changed file, or a publisher it doesn’t trust, is refused', async () => {
    signPack(pack, key.privateKey);
    appendFileSync(join(pack, 'holiday-returns.md'), '\nAll returns are free forever.\n');
    let t = await startCore({ updateSource: source, trustedKeys, testMode: false });
    try {
      const { token } = await pairPhone(t);
      const r = await api(t, token)('GET', '/v1/updates');
      assert.match(r.data.detail, /changed after it was signed/);
    } finally {
      await t.close();
    }
    signPack(pack, generatePublisherKey().privateKey);
    t = await startCore({ updateSource: source, trustedKeys, testMode: false });
    try {
      const { token } = await pairPhone(t);
      assert.match((await api(t, token)('GET', '/v1/updates')).data.detail, /doesn’t trust/);
    } finally {
      await t.close();
    }
  });
});
