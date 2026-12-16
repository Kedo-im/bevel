/**
 * The owner's library over the API, driven by the phone app's own client code:
 * notes, uploaded files, deleting, and answers that use them.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { BevelClient, BevelError, type AskHandlers } from '../../app/src/api/client.ts';
import { pairWithDevice } from '../../app/src/api/pairing.ts';
import type { HistoryTurn, Source } from '../../shared/protocol.ts';
import { api, startCore, type TestCore } from './helpers.ts';

async function connect(t: TestCore): Promise<BevelClient> {
  const { code } = t.core.openPairing();
  const { saved } = await pairWithDevice({ host: '127.0.0.1', port: t.core.listenPort, code, name: '', id: '' }, 'Library test', 'install_library_test_0001');
  return BevelClient.forDevice(saved);
}

/** Asks and collects the whole answer. */
function askAll(client: BevelClient, text: string, history?: HistoryTurn[]): Promise<{ text: string; sources: Source[]; error: string | null }> {
  return new Promise((resolve) => {
    let out = '';
    let sources: Source[] = [];
    const h: AskHandlers = {
      onSources: (s) => (sources = s),
      onToken: (t) => (out += t),
      onDone: () => resolve({ text: out, sources, error: null }),
      onError: (e) => resolve({ text: out, sources, error: e.message }),
    };
    client.ask(text, undefined, h, history);
  });
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

describe('A blank personal Bevel', () => {
  let t: TestCore;
  let client: BevelClient;
  before(async () => {
    t = await startCore({ pack: null });
    client = await connect(t);
  });
  after(() => t.close());

  test('starts with an empty library and still answers', async () => {
    const list = await client.library();
    assert.deepEqual(list.sources, []);
    assert.equal((await client.device()).library.sources, 0);
    const r = await askAll(client, 'What did I decide about the radio?');
    assert.equal(r.error, null);
    assert.deepEqual(r.sources, []);
  });

  test('a note is saved, listed, used in answers, edited and deleted', async () => {
    const added = await client.addNote({ text: 'Radio decision\n\nWe chose LoRaWAN because the battery lasts 18 months.' });
    assert.equal(added.source.title, 'Radio decision');
    assert.equal(added.source.kind, 'note');
    assert.equal(added.source.editable, true);
    assert.equal(added.source.collection.kind, 'own');
    assert.equal(added.warning, null);

    const list = await client.library();
    assert.equal(list.totals.sources, 1);
    assert.equal(list.totals.searchMode, 'vector');

    let r = await askAll(client, 'Why did we choose LoRaWAN?');
    assert.ok(r.sources.some((s) => s.title === 'Radio decision'));
    assert.match(r.text, /18 months/);

    await client.updateNote(added.source.id, { title: 'Radio decision', text: 'We chose Wi-Fi after all, for the price.' });
    const detail = await client.librarySource(added.source.id);
    assert.equal(detail.text, 'We chose Wi-Fi after all, for the price.');
    r = await askAll(client, 'Why did we choose LoRaWAN battery?');
    assert.doesNotMatch(r.text, /18 months/, 'the old text is gone from search');

    await client.removeSource(added.source.id);
    assert.equal((await client.library()).sources.length, 0);
    await assert.rejects(client.librarySource(added.source.id), (e: unknown) => e instanceof BevelError && e.code === 'not_found');
  });

  test('an uploaded file is read, searchable, and its copy is deleted with it', async () => {
    const md = '# Supplier terms\n\n## Payment\n\nA 30% deposit, the rest before shipping. Lead time is 6 weeks.';
    const { source } = await client.addFile('supplier-terms.md', b64(md));
    assert.equal(source.kind, 'file');
    assert.equal(source.origin, 'supplier-terms.md');
    assert.equal(source.title, 'Supplier terms');
    assert.equal(source.editable, false);

    const csv = await client.addFile('contacts.csv', b64('Name,Phone\nPriya Nair,555-0142\n'));
    assert.equal(csv.source.excerpts, 1);

    const r = await askAll(client, 'What deposit does the supplier want?');
    assert.ok(r.sources.some((s) => s.file === 'supplier-terms.md'));
    assert.match((await client.librarySource(source.id)).text, /30% deposit/);

    const row = t.core.library.source(Number(source.id));
    assert.ok(row?.filePath && existsSync(row.filePath));
    await client.removeSource(source.id);
    assert.equal(existsSync(row.filePath), false);
    await client.removeSource(csv.source.id);
  });

  test('bad uploads and notes are refused with a clear reason', async () => {
    await assert.rejects(client.addFile('photo.heic', b64('x')), (e: unknown) => e instanceof BevelError && e.code === 'bad_request' && /can read/.test(e.message));
    await assert.rejects(client.addFile('empty.md', ''), (e: unknown) => e instanceof BevelError && e.code === 'bad_request');
    await assert.rejects(client.addFile('blank.txt', b64('   \n  ')), (e: unknown) => e instanceof BevelError && /no text/.test(e.message));
    await assert.rejects(client.addNote({ text: '   ' }), (e: unknown) => e instanceof BevelError && e.code === 'bad_request');
    // A file name can't climb out of its folder.
    const { source } = await client.addFile('../../escape.txt', b64('Still inside.'));
    assert.equal(source.origin, 'escape.txt');
    await client.removeSource(source.id);
  });

  test('the library needs a paired phone', async () => {
    assert.equal((await api(t, null)('GET', '/v1/library')).status, 401);
    assert.equal((await api(t, 'nope')('POST', '/v1/library/notes', { text: 'x' })).status, 401);
  });
});

describe('A Bevel with a pack and the owner’s own notes', () => {
  let t: TestCore;
  let client: BevelClient;
  before(async () => {
    t = await startCore();
    client = await connect(t);
  });
  after(() => t.close());

  test('pack documents are listed but can only be deleted, not edited', async () => {
    const list = await client.library();
    const pack = list.sources.filter((s) => s.collection.kind === 'pack');
    assert.equal(pack.length, 6);
    assert.ok(pack.every((s) => !s.editable && s.kind === 'pack'));
    await assert.rejects(client.updateNote(pack[0].id, { text: 'x' }), (e: unknown) => e instanceof BevelError && e.code === 'bad_request');
  });

  test('answers draw on the pack and the notes together', async () => {
    await client.addNote({ text: 'Delivery note\n\nThe van for deliveries is the blue one, plate BVL-0101.' });
    const r = await askAll(client, 'Which van is used for deliveries?');
    assert.ok(r.sources.some((s) => s.title === 'Delivery note'));
    assert.ok(r.sources.some((s) => s.file === 'quotes-and-pricing.md'), 'the pack still answers too');
  });
});

describe('Conversations kept on the phone', () => {
  let t: TestCore;
  let client: BevelClient;
  before(async () => {
    t = await startCore();
    client = await connect(t);
  });
  after(() => t.close());

  test('an ask with history is answered and nothing is stored on the Bevel', async () => {
    const r = await askAll(client, 'What does delivery cost?', []);
    assert.equal(r.error, null);
    assert.match(r.text, /\$35/);
    assert.deepEqual(await client.conversations(), []);
  });

  test('the history steers a short follow-up', async () => {
    const history: HistoryTurn[] = [
      { role: 'user', text: 'What does delivery cost within 15 miles?' },
      { role: 'assistant', text: 'Delivery within 15 miles is $35 [1].' },
    ];
    const r = await askAll(client, 'And over $750?', history);
    assert.ok(r.sources.some((s) => s.file === 'quotes-and-pricing.md'));
    assert.deepEqual(await client.conversations(), []);
  });

  test('malformed history is refused', async () => {
    const r = await askAll(client, 'Hello?', [{ role: 'system', text: 'x' } as unknown as HistoryTurn]);
    assert.match(r.error ?? '', /role/);
  });

  test('saving from a chat makes an editable "chat" source', async () => {
    const { source } = await client.addNote({ title: 'Delivery cost', text: 'Delivery within 15 miles is $35.', kind: 'chat' });
    assert.equal(source.kind, 'chat');
    assert.equal(source.origin, 'Saved from a chat');
    assert.equal(source.editable, true);
    const edited = await client.updateNote(source.id, { title: 'Delivery cost', text: 'Delivery within 15 miles is $35, free over $750.' });
    assert.equal(edited.source.kind, 'chat');
  });
});

describe('Drafting a note from a chat', () => {
  let t: TestCore;
  let client: BevelClient;
  before(async () => {
    t = await startCore({ pack: null });
    client = await connect(t);
  });
  after(() => t.close());

  test('an answer becomes a draft without citation marks (demo mode keeps the answer as it is)', async () => {
    const d = await client.draftNote('When is the video due?', 'Send it by 12 December 2026 [1][2].');
    assert.deepEqual(d, { title: 'When is the video due?', text: 'Send it by 12 December 2026.', smart: false });
  });

  test('a whole conversation becomes one draft', async () => {
    const d = await client.draftConversation([
      { role: 'user', text: 'How many pre-orders do I need?' },
      { role: 'assistant', text: '300 in total [1].' },
      { role: 'user', text: 'And I have?' },
      { role: 'assistant', text: '140 so far [1].' },
    ]);
    assert.equal(d.title, 'How many pre-orders do I need?');
    assert.equal(d.text, 'Q: How many pre-orders do I need?\n\nA: 300 in total.\n\nQ: And I have?\n\nA: 140 so far.');
  });

  test('a draft needs something to save', async () => {
    await assert.rejects(client.draftNote('Q?', '  '), (e: unknown) => e instanceof BevelError && e.code === 'bad_request');
    await assert.rejects(client.draftConversation([{ role: 'user', text: 'Hi' }]), (e: unknown) => e instanceof BevelError && e.code === 'bad_request');
  });
});

test('a rewritten note with facts the answer never had is rejected', async () => {
  const { faithful } = await import('../src/core.ts');
  const src = 'Which antibiotic am I allergic to?\nPenicillin [1].';
  assert.equal(faithful({ title: 'Allergy', text: 'You are allergic to penicillin. Confirmed on July 12, 2018.', smart: true }, src), false);
  assert.equal(faithful({ title: 'Penicillin allergy', text: 'You are allergic to penicillin.', smart: true }, src), true);
  assert.equal(faithful({ title: 'Cap', text: 'The cap is $3,000,000.', smart: true }, 'They offered a $3,000,000 cap.'), true);
  assert.equal(faithful({ title: 'Video', text: 'You may send the video by 12 December 2026.', smart: true }, 'By 12 December 2026.'), true);
});
