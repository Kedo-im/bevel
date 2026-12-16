/**
 * Encryption at rest (docs/SECURITY.md): turning it on, the locked state after a restart,
 * unlocking with a phone or the recovery key, and backups that restore onto a new Bevel.
 */
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { newKey, sealToExchange, toBase64 } from '../../shared/secure.ts';
import { Library } from '../src/knowledge/library.ts';
import { SealedLibrary } from '../src/knowledge/sealed.ts';
import { api, ask, pairPhone, startCore, type TestCore } from './helpers.ts';

type Phone = Awaited<ReturnType<typeof pairPhone>>;

/** Seals the phone's unlock secret (and recovery key, if any) to this run's exchange key, as the app does. */
async function secret(t: TestCore, p: Phone, what: string, value: Record<string, string>) {
  const status = (await api(t, p.token)('GET', '/v1/vault')).data;
  return sealToExchange(status.exchangeKey, `bevel-vault-v1|${what}|${p.phoneId}`, value);
}

/** Turns protection on as the app does: get the recovery key, then confirm it's saved. */
async function protect(t: TestCore, p: Phone, u: string): Promise<string> {
  const call = api(t, p.token);
  const r = await call('POST', '/v1/vault/setup', await secret(t, p, 'setup', { u }));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const done = await call('POST', '/v1/vault/confirm', await secret(t, p, 'confirm', { u, recoveryKey: r.data.recoveryKey }));
  assert.equal(done.data.state, 'unlocked', JSON.stringify(done.data));
  return r.data.recoveryKey;
}

function allFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? allFiles(join(dir, n)) : [join(dir, n)]));
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

describe('Encryption at rest', () => {
  let t: TestCore;
  let me: Phone;
  const unlock = toBase64(newKey());
  let recoveryKey = '';
  const open: TestCore[] = [];
  after(async () => {
    for (const c of open) await c.close();
  });

  test('turning it on encrypts the library, files and pack, and leaves no plain copy', async () => {
    t = await startCore();
    me = await pairPhone(t, 'Owner', 'install_vault_owner_0001');
    const call = api(t, me.token);
    assert.equal((await call('GET', '/v1/vault')).data.state, 'off');
    await call('POST', '/v1/library/notes', { text: 'Bike lock\n\nThe garage bike lock code is 4471.' });
    await call('POST', '/v1/library/files', { name: 'supplier.md', data: b64('# Supplier\n\nPriya Nair quoted 11.40 per board.') });

    // Getting a recovery key changes nothing yet, and a wrong one doesn't confirm.
    await call('POST', '/v1/vault/setup', await secret(t, me, 'setup', { u: unlock }));
    assert.equal((await call('GET', '/v1/vault')).data.state, 'off');
    assert.ok(!existsSync(join(t.dataDir, 'vault.json')) && existsSync(join(t.dataDir, 'library.db')));
    assert.equal((await call('POST', '/v1/vault/confirm', await secret(t, me, 'confirm', { u: unlock, recoveryKey: 'nope' }))).status, 400);
    recoveryKey = await protect(t, me, unlock);
    assert.match(recoveryKey, /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);

    assert.equal(existsSync(join(t.dataDir, 'library.db')), false);
    assert.ok(existsSync(join(t.dataDir, 'library.snapshot')));
    const files = [...allFiles(join(t.dataDir, 'files')), ...allFiles(join(t.dataDir, 'packs'))];
    assert.ok(files.length > 0 && files.every((f) => f.endsWith('.bvenc')), 'every file is sealed');
    for (const f of [join(t.dataDir, 'library.snapshot'), ...files]) {
      const raw = readFileSync(f).toString('latin1');
      assert.ok(!raw.includes('4471') && !raw.includes('Priya') && !raw.includes('restocking'), `${f} has no plain text`);
    }

    // Everything still works while unlocked, and new notes are encrypted as they're saved.
    const msgs = await ask(t, me.token, 'What is the bike lock code?');
    assert.match(msgs.filter((m) => m.type === 'token').map((m) => (m as { text: string }).text).join(''), /4471/);
    await call('POST', '/v1/library/notes', { text: 'Wi-Fi\n\nThe studio Wi-Fi password is pineapple-77.' });
    assert.ok(!readFileSync(join(t.dataDir, 'library.log')).toString('latin1').includes('pineapple'));
    assert.equal((await call('GET', '/v1/device')).data.vault, 'unlocked');
  });

  test('after a restart the Bevel is locked, and refuses everything that needs the library', async () => {
    await t.close(true);
    t = await startCore({ reuse: t.dataDir });
    const call = api(t, me.token);
    const device = (await call('GET', '/v1/device')).data;
    assert.equal(device.vault, 'locked');
    assert.equal(device.library.sources, 0);
    assert.equal((await call('GET', '/v1/library')).data.error.code, 'locked');
    const msgs = await ask(t, me.token, 'What is the bike lock code?');
    const last = msgs.at(-1);
    assert.ok(last?.type === 'error' && last.code === 'locked');
  });

  test('a wrong secret doesn’t unlock it; the right one does, with everything back', async () => {
    const call = api(t, me.token);
    let r = await call('POST', '/v1/vault/unlock', await secret(t, me, 'unlock', { u: toBase64(newKey()) }));
    assert.equal(r.data.error.code, 'locked');
    r = await call('POST', '/v1/vault/unlock', await secret(t, me, 'unlock', { u: unlock }));
    assert.equal(r.data.state, 'unlocked');
    const list = (await call('GET', '/v1/library')).data;
    const titles = list.sources.map((s: { title: string }) => s.title);
    assert.ok(titles.includes('Bike lock') && titles.includes('Wi-Fi') && titles.includes('Supplier'));
    const supplier = list.sources.find((s: { title: string }) => s.title === 'Supplier');
    assert.match((await call('GET', `/v1/library/sources/${supplier.id}`)).data.text, /11\.40/);
    const msgs = await ask(t, me.token, 'What is the studio Wi-Fi password?');
    assert.match(msgs.filter((m) => m.type === 'token').map((m) => (m as { text: string }).text).join(''), /pineapple-77/);
  });

  test('a secret sealed for another Bevel, or replayed from another run, is refused', async () => {
    const other = await startCore({ pack: null });
    open.push(other);
    const status = (await api(other, (await pairPhone(other)).token)('GET', '/v1/vault')).data;
    const forOther = sealToExchange(status.exchangeKey, `bevel-vault-v1|unlock|${me.phoneId}`, { u: unlock });
    const r = await api(t, me.token)('POST', '/v1/vault/unlock', forOther);
    assert.equal(r.status, 400);
  });

  test('a new phone needs the recovery key once, then unlocks by itself', async () => {
    const phone2 = await pairPhone(t, 'New phone', 'install_vault_second_0002');
    const unlock2 = toBase64(newKey());
    await t.close(true);
    t = await startCore({ reuse: t.dataDir });
    const call = api(t, phone2.token);
    let r = await call('POST', '/v1/vault/unlock', await secret(t, phone2, 'unlock', { u: unlock2 }));
    assert.match(r.data.error.message, /recovery key/);
    r = await call('POST', '/v1/vault/recover', await secret(t, phone2, 'recover', { u: unlock2, recoveryKey: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH' }));
    assert.equal(r.data.error.code, 'locked', 'a wrong recovery key');
    // Typed in lower case with spaces: still accepted.
    r = await call('POST', '/v1/vault/recover', await secret(t, phone2, 'recover', { u: unlock2, recoveryKey: recoveryKey.toLowerCase().replace(/-/g, ' ') }));
    assert.equal(r.data.state, 'unlocked');
    assert.equal(r.data.enrolled, true);

    await t.close(true);
    t = await startCore({ reuse: t.dataDir });
    r = await api(t, phone2.token)('POST', '/v1/vault/unlock', await secret(t, phone2, 'unlock', { u: unlock2 }));
    assert.equal(r.data.state, 'unlocked');

    // Unpairing a phone takes away its unlock.
    assert.equal((await api(t, phone2.token)('POST', '/v1/unpair')).status, 204);
    assert.equal(t.core.vault.hasPhone(phone2.phoneId), false);
  });

  test('a record cut off by a crash is ignored, and the rest of the library opens', async () => {
    await t.close(true);
    appendFileSync(join(t.dataDir, 'library.log'), Buffer.from([0, 0, 1, 0, 9, 9, 9]));
    t = await startCore({ reuse: t.dataDir });
    const r = await api(t, me.token)('POST', '/v1/vault/unlock', await secret(t, me, 'unlock', { u: unlock }));
    assert.equal(r.data.state, 'unlocked');
    assert.equal((await api(t, me.token)('GET', '/v1/library')).data.sources.filter((s: { kind: string }) => s.kind === 'note').length, 2);
  });

  test('a backup restores onto a new Bevel with the recovery key, and only with it', async () => {
    const backup = (await api(t, me.token)('POST', '/v1/vault/backup')).data;
    assert.equal(backup.format, 'bevel-backup');
    assert.ok(!Buffer.from(backup.payload, 'base64').toString('latin1').includes('4471'), 'the backup is encrypted');

    const fresh = await startCore({ pack: null });
    open.push(fresh);
    const owner = await pairPhone(fresh, 'Owner, new Bevel', 'install_vault_owner_0001');
    const unlock3 = toBase64(newKey());
    let r = await api(fresh, owner.token)('POST', '/v1/vault/restore', { backup, secret: await secret(fresh, owner, 'restore', { u: unlock3, recoveryKey: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH' }) });
    assert.match(r.data.error.message, /doesn’t open/);
    r = await api(fresh, owner.token)('POST', '/v1/vault/restore', { backup, secret: await secret(fresh, owner, 'restore', { u: unlock3, recoveryKey }) });
    assert.equal(r.data.state, 'unlocked', JSON.stringify(r.data));

    const list = (await api(fresh, owner.token)('GET', '/v1/library')).data;
    const supplier = list.sources.find((s: { title: string }) => s.title === 'Supplier');
    assert.ok(supplier, 'the uploaded file came across');
    assert.ok(allFiles(join(fresh.dataDir, 'files')).every((f) => f.endsWith('.bvenc')));
    const msgs = await ask(fresh, owner.token, 'What is the bike lock code?');
    assert.match(msgs.filter((m) => m.type === 'token').map((m) => (m as { text: string }).text).join(''), /4471/);

    // The restored Bevel locks after a restart and opens with the new phone's secret.
    await fresh.close(true);
    const again = await startCore({ reuse: fresh.dataDir });
    open.splice(open.indexOf(fresh), 1, again);
    r = await api(again, owner.token)('POST', '/v1/vault/unlock', await secret(again, owner, 'unlock', { u: unlock3 }));
    assert.equal(r.data.state, 'unlocked');
  });

  test('cleanup', async () => {
    await t.close();
  });
});

describe('The app’s own vault code against Bevel Core', () => {
  test('protect, restart, unlock, back up and restore, with the app client', async () => {
    const { BevelClient } = await import('../../app/src/api/client.ts');
    const { pairWithDevice } = await import('../../app/src/api/pairing.ts');
    const connect = async (t: TestCore, install: string) => {
      const { code } = t.core.openPairing();
      const { saved } = await pairWithDevice({ host: '127.0.0.1', port: t.core.listenPort, code }, 'App phone', install);
      return { saved, client: BevelClient.forDevice(saved) };
    };
    let t = await startCore({ pack: null });
    let { saved, client } = await connect(t, 'install_app_vault_0000001');
    await client.addNote({ text: 'Allergy\n\nAllergic to penicillin.' });
    const secretKey = newKey();
    const { recoveryKey } = await client.vaultSetup(secretKey);
    await client.vaultConfirm(secretKey, recoveryKey);

    await t.close(true);
    t = await startCore({ reuse: t.dataDir });
    client = BevelClient.forDevice({ ...saved, port: t.core.listenPort });
    assert.equal((await client.device()).vault, 'locked');
    assert.equal((await client.vaultUnlock(secretKey)).state, 'unlocked');
    const backup = await client.backup();

    const fresh = await startCore({ pack: null });
    const other = await connect(fresh, 'install_app_vault_0000002');
    const restored = await other.client.restore(backup, newKey(), recoveryKey);
    assert.equal(restored.state, 'unlocked');
    assert.ok((await other.client.library()).sources.some((s) => s.title === 'Allergy'));
    await fresh.close();
    await t.close();
  });
});

describe('Updates with the library encrypted', () => {
  test('an update installs sealed, and rolling back opens the sealed older version', async () => {
    const { SAMPLE_UPDATES } = await import('./helpers.ts');
    const t = await startCore({ updateSource: SAMPLE_UPDATES });
    try {
      const p = await pairPhone(t, 'Owner', 'install_vault_updates_001');
      const call = api(t, p.token);
      await protect(t, p, toBase64(newKey()));
      assert.equal((await call('POST', '/v1/updates/apply')).data.installed, '1.1.0');
      const packFiles = allFiles(join(t.dataDir, 'packs'));
      assert.ok(packFiles.every((f) => f.endsWith('.bvenc')), 'the new version is sealed too');
      const r = await call('POST', '/v1/updates/rollback');
      assert.equal(r.data.installed, '1.0.0', JSON.stringify(r.data));
      assert.equal(r.data.pack.documents, 6);
      assert.ok(allFiles(join(t.dataDir, 'packs')).every((f) => f.endsWith('.bvenc')));
    } finally {
      await t.close();
    }
  });
});

describe('Crashes and edits with the library encrypted', () => {
  const one = (text: string) => [{ id: 'a', file: 'Note', title: 'n', heading: null, text }];
  const src = { kind: 'note' as const, origin: 'Note', title: 'n', docKind: 'markdown' as const, chars: 5, body: 'x', filePath: null };
  const work: string[] = [];
  after(() => work.forEach((d) => rmSync(d, { recursive: true, force: true })));
  const fresh = () => {
    const dir = mkdtempSync(join(tmpdir(), 'bevel-sealed-'));
    work.push(dir);
    const key = newKey();
    SealedLibrary.create(dir, key, new Library(':memory:', null).db).close();
    const open = () => {
      const sealed = SealedLibrary.open(dir, key);
      const lib = new Library(sealed.db, null);
      lib.onWrite = () => sealed.commit();
      return { sealed, lib };
    };
    return { dir, open };
  };

  test('removing the added collection takes its documents and files, stays removed after a restart, and keeps the owner’s notes', async () => {
    let t = await startCore();
    const p = await pairPhone(t);
    const u = toBase64(newKey());
    let call = api(t, p.token);
    await call('POST', '/v1/library/notes', { title: 'Mine', text: 'The spare key is with Ama.' });
    await protect(t, p, u);
    assert.ok((await call('GET', '/v1/device')).data.pack);
    assert.equal((await call('DELETE', '/v1/pack')).status, 204);
    assert.equal((await call('DELETE', '/v1/pack')).status, 409);
    assert.equal((await api(t, null)('DELETE', '/v1/pack')).status, 401);
    await t.close(true);
    t = await startCore({ reuse: t.dataDir });
    call = api(t, p.token);
    await call('POST', '/v1/vault/unlock', await secret(t, p, 'unlock', { u }));
    const d = (await call('GET', '/v1/device')).data;
    assert.deepEqual([d.vault, d.pack, d.library.sources], ['unlocked', null, 1]);
    assert.deepEqual((await call('GET', '/v1/library')).data.sources.map((x: { title: string }) => x.title), ['Mine']);
    assert.ok(!allFiles(join(t.dataDir, 'packs')).some((x) => x.includes('demo-supply')));
    assert.ok(!JSON.stringify(await ask(t, p.token, 'What is the return window?')).includes('demo-supply'));
    await t.close();
  });

  test('an edited note is found by its new words, and only those, after a restart', () => {
    const { open } = fresh();
    const id = open().lib.addSource(src, one('code alpha'), null, null);
    open().lib.updateSource(id, { title: 'n', chars: 5, body: 'x' }, one('code bravo'), null, null);
    let { lib } = open();
    assert.equal(lib.search('bravo', null, 3).length, 1);
    assert.equal(lib.search('alpha', null, 3).length, 0);
    lib.updateSource(id, { title: 'n', chars: 5, body: 'x' }, one('code charlie'), null, null);
    lib = open().lib;
    assert.deepEqual(['charlie', 'bravo'].map((w) => lib.search(w, null, 3).length), [1, 0]);
  });

  test('notes added after a crash cut a record off survive the next restart', () => {
    const { dir, open } = fresh();
    open().lib.addSource(src, one('first'), null, null);
    appendFileSync(join(dir, 'library.log'), Buffer.from([0, 0, 1, 0, 9, 9]));
    open().lib.addSource(src, one('second'), null, null);
    assert.equal(open().lib.totals().sources, 2);
  });

  test('a crash between a new snapshot and its empty log loses nothing', () => {
    const { dir, open } = fresh();
    const a = open();
    a.lib.addSource(src, one('first'), null, null);
    const oldLog = readFileSync(join(dir, 'library.log'));
    a.sealed.compact();
    writeFileSync(join(dir, 'library.log'), oldLog);
    open().lib.addSource(src, one('second'), null, null);
    assert.equal(open().lib.totals().sources, 2);
  });

  test('a setup interrupted before it finished leaves the plain library in use', async () => {
    let t = await startCore();
    const p = await pairPhone(t, 'Owner', 'install_vault_crash_0001');
    await api(t, p.token)('POST', '/v1/library/notes', { text: 'Kept through a crash.' });
    const before = (await api(t, p.token)('GET', '/v1/library')).data.totals.sources;
    await t.close(true);
    // Encrypted copies were written, but not vault.json.
    const pack = allFiles(join(t.dataDir, 'packs'))[0];
    writeFileSync(join(t.dataDir, 'library.snapshot'), 'half');
    writeFileSync(`${pack}.bvenc`, 'half');
    t = await startCore({ reuse: t.dataDir });
    assert.equal((await api(t, p.token)('GET', '/v1/library')).data.totals.sources, before);
    assert.ok(!existsSync(join(t.dataDir, 'library.snapshot')) && !existsSync(`${pack}.bvenc`) && existsSync(pack));
    await t.close();
  });

  test('an encrypted library whose vault.json is missing is never overwritten', async () => {
    let t = await startCore();
    const p = await pairPhone(t, 'Owner', 'install_vault_crash_0003');
    const u = toBase64(newKey());
    await protect(t, p, u);
    await t.close(true);
    const vault = readFileSync(join(t.dataDir, 'vault.json'));
    const snapshot = readFileSync(join(t.dataDir, 'library.snapshot'));
    rmSync(join(t.dataDir, 'vault.json'));
    await assert.rejects(startCore({ reuse: t.dataDir }), /vault\.json is missing/);
    await assert.rejects(startCore({ reuse: t.dataDir }), /vault\.json is missing/, 'the second start too');
    assert.ok(readFileSync(join(t.dataDir, 'library.snapshot')).equals(snapshot));
    writeFileSync(join(t.dataDir, 'vault.json'), vault);
    t = await startCore({ reuse: t.dataDir });
    assert.equal((await api(t, p.token)('POST', '/v1/vault/unlock', await secret(t, p, 'unlock', { u }))).data.state, 'unlocked');
    await t.close();
  });

  test('a crash before the plain files were removed is finished at the next unlock', async () => {
    let t = await startCore();
    const p = await pairPhone(t, 'Owner', 'install_vault_crash_0002');
    const u = toBase64(newKey());
    const pack = allFiles(join(t.dataDir, 'packs'))[0];
    const plain = readFileSync(pack);
    await protect(t, p, u);
    await t.close(true);
    writeFileSync(pack, plain);
    writeFileSync(join(t.dataDir, 'library.db'), 'old');
    t = await startCore({ reuse: t.dataDir });
    await api(t, p.token)('POST', '/v1/vault/unlock', await secret(t, p, 'unlock', { u }));
    assert.ok(!existsSync(pack) && !existsSync(join(t.dataDir, 'library.db')));
    assert.equal((await api(t, p.token)('GET', '/v1/library')).data.sources.length, 6);
    await t.close();
  });
});
