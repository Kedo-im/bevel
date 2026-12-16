/**
 * My Data's categories (docs/MYDATA.md): where sources go, moving them, what the category
 * lets leave the Bevel, passwords kept out of everything, and older libraries opening safely.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { BevelClient, BevelError } from '../../app/src/api/client.ts';
import { pairWithDevice } from '../../app/src/api/pairing.ts';
import * as appProtocol from '../../app/src/api/protocol.ts';
import * as shared from '../../shared/protocol.ts';
import { newKey } from '../../shared/secure.ts';
import { passage } from '../src/delegate/brief.ts';
import { Library } from '../src/knowledge/library.ts';
import { SealedLibrary } from '../src/knowledge/sealed.ts';
import { api, startCore, type TestCore } from './helpers.ts';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const refused = (e: unknown) => e instanceof BevelError && e.code === 'bad_request';

test('the app mirrors the categories', () => {
  assert.deepEqual(appProtocol.DATA_CATEGORIES, shared.DATA_CATEGORIES);
  assert.equal(appProtocol.DEFAULT_CATEGORY, shared.DEFAULT_CATEGORY);
});

describe('Categories over the API', () => {
  let t: TestCore;
  let client: BevelClient;
  before(async () => {
    t = await startCore({ pack: null });
    const { code } = t.core.openPairing();
    const { saved } = await pairWithDevice({ host: '127.0.0.1', port: t.core.listenPort, code, name: '', id: '' }, 'My Data test', 'install_mydata_test_0001');
    client = BevelClient.forDevice(saved);
  });
  after(() => t.close());

  test('every category is listed in order, and a note without one goes to Knowledge', async () => {
    let list = await client.library();
    assert.deepEqual(list.categories.map((c) => c.id), shared.DATA_CATEGORIES.map((c) => c.id));
    assert.ok(list.categories.every((c) => c.sources === 0));
    const plain = await client.addNote({ text: 'Pitch\n\nThe moat is the data that never leaves the device.' });
    assert.equal(plain.source.category, 'knowledge');
    const allergy = await client.addNote({ text: 'Allergy\n\nAllergic to penicillin since 2019.', category: 'health' });
    assert.equal(allergy.source.category, 'health');
    const cv = await client.addFile('cv.md', b64('# CV\n\nLead engineer at Northfold, 2021 to 2025.'), 'work');
    assert.equal(cv.source.category, 'work');
    list = await client.library();
    const count = (id: string) => list.categories.find((c) => c.id === id)?.sources;
    assert.deepEqual([count('knowledge'), count('health'), count('work'), count('money')], [1, 1, 1, 0]);
  });

  test('a source moves to another category, keeping its text and its place in search', async () => {
    const note = await client.addNote({ text: 'Car\n\nThe Honda is due for its service in March.' });
    const moved = await client.moveSource(note.source.id, 'travel');
    assert.equal(moved.category, 'travel');
    assert.match((await client.librarySource(note.source.id)).text, /The Honda is due for its service in March./);
    assert.ok(t.core.library.search('Honda service', null, 3).some((h) => h.chunk.category === 'travel'));
  });

  test('unknown categories and passwords are refused, and nothing is saved', async () => {
    const before = (await client.library()).totals.sources;
    await assert.rejects(client.addNote({ text: 'x', category: 'secrets' as never }), refused);
    await assert.rejects(client.addNote({ text: 'Bank login: hunter2', category: 'passwords' }), refused);
    await assert.rejects(client.addFile('pw.txt', b64('hunter2'), 'passwords'), refused);
    const note = await client.addNote({ text: 'Router\n\nThe router is in the hall.' });
    await assert.rejects(client.moveSource(note.source.id, 'passwords'), refused);
    assert.equal((await client.librarySource(note.source.id)).category, 'knowledge');
    assert.equal((await client.library()).totals.sources, before + 1);
    // An app from before categories still works, and its sources go to Knowledge.
    const old = await api(t, null)('GET', '/v1/hello');
    assert.equal(old.status, 200);
  });
});

describe('What a category lets out', () => {
  test('a passage from a sensitive category is all private; from Knowledge, only its private lines are', () => {
    const text = 'Spending is $3,100 a month. The launch is in May.';
    assert.deepEqual(passage({ title: 'Plan', heading: null, text, category: 'money' }), { text: '', secret: text });
    assert.deepEqual(passage({ title: 'Plan', heading: null, text, category: 'health' }), { text: '', secret: text });
    assert.deepEqual(passage({ title: 'Plan', heading: null, text, category: 'knowledge' }), { text, secret: '' });
    assert.deepEqual(passage({ title: 'Plan', heading: null, text, category: 'travel' }), { text, secret: '' });
    // Not yet sorted: a note whose title says it's private still is.
    assert.equal(passage({ title: 'Finances 2026', heading: null, text, category: 'knowledge' }).text, '');
  });

  test('passwords give nothing, even as a secret', () => {
    assert.deepEqual(passage({ title: 'Bank', heading: null, text: 'Login hunter2', category: 'passwords' }), { text: '', secret: '' });
  });

  test('passwords are never found by search, by keyword or by count', () => {
    const lib = new Library(':memory:', null);
    const src = { kind: 'note' as const, origin: 'Note', title: 'Bank', docKind: 'markdown' as const, chars: 20, body: 'x', filePath: null };
    lib.addSource({ ...src, category: 'passwords' }, [{ id: 'a', file: 'Note', title: 'Bank', heading: null, text: 'Northbank login zebra-42' }], null, null);
    lib.addSource({ ...src, title: 'Branch', category: 'money' }, [{ id: 'b', file: 'Note', title: 'Branch', heading: null, text: 'Northbank branch on Main Street' }], null, null);
    assert.deepEqual(lib.search('Northbank zebra', null, 5).map((h) => h.chunk.title), ['Branch']);
    assert.deepEqual(lib.mentions(['zebra-42', 'Northbank']), [{ phrase: 'Northbank', sources: 1 }]);
    lib.close();
  });
});

describe('A library from before categories', () => {
  const dirs: string[] = [];
  after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  /** An encrypted library whose sources table has no category column, with one note. */
  const oldSealed = () => {
    const dir = mkdtempSync(join(tmpdir(), 'bevel-mydata-'));
    dirs.push(dir);
    const key = newKey();
    const lib = new Library(':memory:', null);
    lib.addSource({ kind: 'note', origin: 'Note', title: 'Old', docKind: 'markdown', chars: 9, body: 'old note', filePath: null }, [{ id: 'o', file: 'Note', title: 'Old', heading: null, text: 'old note alpha' }], null, null);
    lib.db.exec('ALTER TABLE sources DROP COLUMN category');
    SealedLibrary.create(dir, key, lib.db).close();
    return { dir, key };
  };
  const add = (lib: Library, text: string) =>
    lib.addSource({ kind: 'note', origin: 'Note', title: text, docKind: 'markdown', chars: text.length, body: text, filePath: null, category: 'health' }, [{ id: text, file: 'Note', title: text, heading: null, text }], null, null);

  test('opens in Knowledge, and changes after it survive a restart once a new snapshot is written', () => {
    const { dir, key } = oldSealed();
    let sealed = SealedLibrary.open(dir, key);
    let lib = new Library(sealed.db, null);
    assert.equal(lib.migrated, true);
    if (lib.migrated) sealed.compact(); // as Core does (useSealed)
    lib.onWrite = () => sealed.commit();
    assert.equal(lib.listSources()[0].category, 'knowledge');
    add(lib, 'bravo note');
    sealed.close();

    sealed = SealedLibrary.open(dir, key);
    lib = new Library(sealed.db, null);
    assert.equal(lib.migrated, false);
    assert.deepEqual(lib.listSources().map((s) => [s.title, s.category]).sort(), [['Old', 'knowledge'], ['bravo note', 'health']]);
    sealed.close();
  });

  test('without the new snapshot, the next start can’t replay the log (why Core writes one)', () => {
    const { dir, key } = oldSealed();
    const sealed = SealedLibrary.open(dir, key);
    const lib = new Library(sealed.db, null);
    lib.onWrite = () => sealed.commit();
    add(lib, 'charlie note');
    sealed.close();
    let lost = false;
    try {
      const again = SealedLibrary.open(dir, key);
      const sources = new Library(again.db, null).listSources().map((s) => s.title);
      lost = !sources.includes('charlie note');
      again.close();
    } catch {
      lost = true;
    }
    assert.ok(lost);
  });
});

describe('Sort your data', () => {
  let t: TestCore;
  let client: BevelClient;
  before(async () => {
    t = await startCore({ pack: null });
    const { code } = t.core.openPairing();
    const { saved } = await pairWithDevice({ host: '127.0.0.1', port: t.core.listenPort, code, name: '', id: '' }, 'Sort test', 'install_mydata_sort_0001');
    client = BevelClient.forDevice(saved);
  });
  after(() => t.close());

  test('suggests a category for notes in Knowledge, moving or keeping each one ends its suggestion', async () => {
    const health = await client.addNote({ text: 'Health notes\n\nAllergic to penicillin. My doctor is Dr Imani Osei.' });
    const money = await client.addFile('budget.md', b64('# Budget\n\nSavings of £8,000; the mortgage is £950 a month.'));
    await client.addNote({ text: 'Pricing with a subscription\n\nHardware plus a subscription works when the service is real.' });
    await client.addNote({ text: 'Allergy\n\nPollen allergy, worst in May; antihistamine medication helps.', category: 'health' });

    const { suggestions } = await client.categorySuggestions();
    assert.deepEqual(
      suggestions.map((s) => [s.title, s.category]).sort(),
      [['Budget', 'money'], ['Health notes', 'health']],
      'one word isn’t enough, and sources already sorted aren’t suggested',
    );
    assert.ok(suggestions.find((s) => s.category === 'health')?.words.includes('doctor'));

    await client.moveSource(health.source.id, 'health');
    await client.dismissSuggestions([money.source.id]);
    assert.deepEqual((await client.categorySuggestions()).suggestions, []);
    assert.equal((await client.librarySource(money.source.id)).category, 'knowledge', 'dismissing keeps it where it is');
    await assert.rejects(client.dismissSuggestions([]), refused);
  });
});
