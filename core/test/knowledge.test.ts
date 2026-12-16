import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chunkDoc } from '../src/knowledge/chunk.ts';
import { compareVersions, loadPack, migrateLegacyPack, readManifest } from '../src/knowledge/pack.ts';
import { parseCsv, readPackDocs } from '../src/knowledge/reader.ts';
import { Library, quantize } from '../src/knowledge/library.ts';
import type { Chunk } from '../src/knowledge/chunk.ts';
import { hashEmbed, tokenize } from '../src/knowledge/text.ts';
import { parseExcerpts } from '../src/llm/mock.ts';
import { systemPrompt } from '../src/assistant.ts';
import { SAMPLE_PACK } from './helpers.ts';

test('CSV parsing handles quotes, commas and blank cells', () => {
  const rows = parseCsv('a,b,c\n"x, y","say ""hi""",\r\n1,2,3\n');
  assert.deepEqual(rows, [
    ['a', 'b', 'c'],
    ['x, y', 'say "hi"', ''],
    ['1', '2', '3'],
  ]);
});

test('tokenize keeps numbers and drops stopwords', () => {
  // "hp" stays as is: short words aren't folded.
  assert.deepEqual(tokenize('What is the 3-year warranty on a 1/2 HP pump?'), ['3', 'year', 'warranty', '1', '2', 'hp', 'pump']);
});

test('the sample pack reads every document, including the CSV', async () => {
  const { docs, skipped } = await readPackDocs(SAMPLE_PACK);
  assert.deepEqual(skipped, []);
  assert.deepEqual(
    docs.map((d) => d.file),
    ['about.md', 'products.csv', 'quotes-and-pricing.md', 'returns-policy.md', 'staff-faq.md', 'warranties.md'],
  );
  const csv = docs.find((d) => d.kind === 'table');
  assert.match(csv?.text ?? '', /SKU: SP-050; Product: 1\/2 HP submersible sump pump/);
});

test('chunks keep the nearest heading and stay under the size limit', async () => {
  const { docs } = await readPackDocs(SAMPLE_PACK);
  const chunks = docs.flatMap((d) => chunkDoc(d));
  assert.ok(chunks.length > 10);
  assert.ok(chunks.every((c) => c.text.length <= 900));
  const window = chunks.find((c) => c.file === 'returns-policy.md' && c.heading === 'Return window');
  assert.ok(window, 'expected a "Return window" excerpt');
  assert.match(window.text, /14 days/);
});

/** An in-memory library holding the sample pack, optionally with demo vectors. */
async function sampleLibrary(withVectors: boolean, model = 'demo-embed'): Promise<{ lib: Library; chunks: Chunk[] }> {
  const { docs } = await readPackDocs(SAMPLE_PACK);
  const chunks = docs.flatMap((d) => chunkDoc(d));
  const lib = new Library(':memory:', model);
  lib.replaceCollection(
    { id: 'demo-supply', kind: 'pack', name: 'Sample', version: '1.0.0', manifest: null, filesDir: null },
    docs.map((d) => ({ kind: 'pack', origin: d.file, title: d.title, docKind: d.kind, chars: d.text.length })),
    chunks,
    withVectors ? chunks.map((c) => hashEmbed(`${c.title}\n${c.text}`)) : null,
    withVectors ? model : null,
  );
  return { lib, chunks };
}

test('keyword search finds the right policy', async () => {
  const { lib: index } = await sampleLibrary(false);
  const [top] = index.search('How many days does a customer have to return something?', null, 3);
  assert.equal(top.chunk.file, 'returns-policy.md');
  const [sku] = index.search('price of SP-050', null, 3);
  assert.equal(sku.chunk.file, 'products.csv');
});

test('hybrid search with vectors finds the pump warranty', async () => {
  const { lib: index } = await sampleLibrary(true);
  assert.ok(index.hasVectors);
  const q = 'Is the sump pump still under warranty after two years?';
  const hits = index.search(q, hashEmbed(q), 3);
  assert.ok(hits.some((h) => h.chunk.file === 'warranties.md' && h.chunk.heading === 'Pumps'), hits.map((h) => h.chunk.file).join());
});

test('plurals match singulars', () => {
  assert.deepEqual(tokenize('warranties pumps boxes glass days'), ['warranty', 'pump', 'box', 'glass', 'day']);
});

test('demo mode reads back the excerpts from the system prompt', async () => {
  const { lib: index } = await sampleLibrary(false);
  const hits = index.search('delivery fee', null, 2);
  const prompt = systemPrompt(readManifest(SAMPLE_PACK), hits);
  const excerpts = parseExcerpts(prompt);
  assert.equal(excerpts.length, hits.length);
  assert.equal(excerpts[0].n, 1);
  assert.match(excerpts[0].text, /\$35/);
});

test('versions compare numerically', () => {
  assert.equal(compareVersions('1.10.0', '1.9.3'), 1);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.9', '1'), -1);
});

test('manifests are validated', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bevel-manifest-'));
  writeFileSync(join(dir, 'bevel-pack.json'), JSON.stringify({ id: 'Bad Id', name: 'x', business: 'x', version: '1.0.0' }));
  assert.throws(() => readManifest(dir), /lowercase/);
  writeFileSync(join(dir, 'bevel-pack.json'), JSON.stringify({ id: 'ok', name: 'x', business: 'x' }));
  assert.throws(() => readManifest(dir), /"version"/);
});

test('the library replaces a collection in one step and keeps the full-text index in sync', async () => {
  const { lib, chunks } = await sampleLibrary(true);
  assert.equal(lib.size, chunks.length);
  assert.equal(lib.search('restocking fee', null, 3)[0].chunk.file, 'returns-policy.md');
  // Replace with one tiny document: the old excerpts must be gone from keyword search too.
  lib.replaceCollection(
    { id: 'demo-supply', kind: 'pack', name: 'Sample', version: '2.0.0', manifest: null, filesDir: null },
    [{ kind: 'pack', origin: 'only.md', title: 'Only', docKind: 'text', chars: 20 }],
    [{ id: 'x', file: 'only.md', title: 'Only', heading: null, text: 'Gift cards never expire.' }],
    [hashEmbed('Only\nGift cards never expire.')],
    'demo-embed',
  );
  assert.equal(lib.size, 1);
  assert.deepEqual(lib.search('restocking fee', null, 3), []);
  assert.equal(lib.search('gift card', null, 3)[0].chunk.file, 'only.md');
  assert.ok(lib.removeCollection('demo-supply'));
  assert.equal(lib.size, 0);
  assert.equal(lib.activePack(), null);
});

test('vectors from a different embedding model are ignored, and search falls back to keywords', async () => {
  const { lib } = await sampleLibrary(true, 'demo-embed');
  assert.ok(lib.hasVectors);
  const other = new Library(':memory:', 'another-model');
  other.replaceCollection(
    { id: 'p', kind: 'pack', name: 'P', version: '1', manifest: null, filesDir: null },
    [{ kind: 'pack', origin: 'a.md', title: 'A', docKind: 'text', chars: 10 }],
    [{ id: 'a', file: 'a.md', title: 'A', heading: null, text: 'Returns within 14 days.' }],
    [hashEmbed('Returns within 14 days.')],
    'demo-embed',
  );
  assert.equal(other.hasVectors, false);
  assert.equal(other.search('returns', hashEmbed('returns'), 3)[0].chunk.file, 'a.md');
});

test('int8 vectors keep cosine similarity close to float32', () => {
  const a = hashEmbed('sump pump warranty three years');
  const b = hashEmbed('pump warranty claim');
  const exact = a.reduce((s, x, i) => s + x * b[i], 0);
  const qa = quantize(a);
  const approx = Array.from(qa.data).reduce((s, x, i) => s + x * b[i], 0) * qa.scale;
  assert.ok(Math.abs(exact - approx) < 0.02, `${exact} vs ${approx}`);
});

test('a v0.1 pack folder with index.json moves into the library with its vectors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bevel-legacy-'));
  mkdirSync(join(dir, 'files'));
  const v = Buffer.from(new Float32Array(hashEmbed('Delivery within 15 miles is $35.')).buffer).toString('base64');
  writeFileSync(
    join(dir, 'index.json'),
    JSON.stringify({
      format: 1,
      manifest: { id: 'old-pack', name: 'Old', business: 'Old Co.', version: '1.0.0' },
      builtAt: '2026-11-01T00:00:00.000Z',
      embedModel: 'demo-embed',
      documents: [{ file: 'delivery.md', title: 'Delivery', kind: 'text', chars: 30 }],
      skipped: [],
      chunks: [{ id: 'c1', file: 'delivery.md', title: 'Delivery', heading: null, text: 'Delivery within 15 miles is $35.', v }],
    }),
  );
  const lib = new Library(':memory:', 'demo-embed');
  assert.ok(migrateLegacyPack(lib, dir));
  assert.equal(migrateLegacyPack(lib, dir), false, 'only once');
  const pack = loadPack(lib);
  assert.equal(pack?.info.id, 'old-pack');
  assert.equal(pack?.info.searchMode, 'vector');
  assert.equal(pack?.index.search('delivery cost', hashEmbed('delivery cost'), 1)[0].chunk.file, 'delivery.md');
});

test('a personal library gets the personal prompt', async () => {
  const lib = resolve(import.meta.dirname, '../../sample-library');
  const manifest = readManifest(lib);
  assert.equal(manifest.kind, 'personal');
  const prompt = systemPrompt(manifest, []);
  assert.match(prompt, /isn't in your library yet/);
  assert.doesNotMatch(prompt, /in the business/);
  assert.match(systemPrompt(readManifest(SAMPLE_PACK), []), /in the business might know/);
});

test('the sample library reads documents from its subfolders', async () => {
  const { docs, skipped } = await readPackDocs(resolve(import.meta.dirname, '../../sample-library'));
  assert.deepEqual(skipped, []);
  assert.ok(docs.some((d) => d.file === 'health/health-notes.md'));
  assert.ok(docs.some((d) => d.file === 'contacts.csv' && d.kind === 'table'));
});

test('a long run of text with no sentence breaks is split, not cut off', () => {
  const text = Array.from({ length: 600 }, (_, i) => `word${i}`).join(' ');
  const chunks = chunkDoc({ file: 'scan.pdf', title: 'Scan', kind: 'pdf', text });
  assert.ok(chunks.length > 3);
  assert.ok(chunks.every((c) => c.text.length <= 900));
  const joined = chunks.map((c) => c.text).join(' ');
  assert.match(joined, /word599/, 'the end of the text is kept');
  assert.equal(joined.split(' ').length, 600);
});
