import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SENSITIVE, asksWhat, firstPerson, hide, namesToHide, numbered, orderNeeds, parseNeeds, passage, restore } from '../src/delegate/brief.ts';
import { api, ask, pairPhone, startCore } from './helpers.ts';

const places = new Set(['ghana', 'accra']);

test('what the model says it needs is checked: malformed lists and questions about identity are dropped', () => {
  assert.deepEqual(parseNeeds('Sure: {"needs":[{"question":"What are you launching?","options":["An app","Other"]},{"question":"What is your phone number?","options":[]},{"question":"no mark","options":[]},{"question":"What are you launching?"}]}'), [{ question: 'What are you launching?', options: ['An app'] }]);
  for (const bad of ['', 'none', '{"needs":"x"}', '{broken', '{"needs":[1]}']) assert.deepEqual(parseNeeds(bad), []);
});

test('people, firms and products are hidden and put back; places, technologies and ordinary words stay', () => {
  const text = 'Company name is Quillmoss. The Quillmoss Sprout is a small sensor. What Rowan offered: $250,000. Dr. Ortiz said walk. Price set at $39. Uses LoRaWAN in Ghana.';
  const names = namesToHide(text, 'COMPANY: Quillmoss\nPRODUCT: Quillmoss Sprout\nPERSON: Rowan\nPUBLIC: LoRaWAN\nPRODUCT: sensor', 'Compare LoRaWAN', places, `${text} the price, a company`);
  const out = hide(text, names);
  assert.ok(!/Quillmoss|Sprout|Rowan|Ortiz/.test(out), out);
  assert.ok(/LoRaWAN in Ghana/.test(out) && /Price set at \$39/.test(out) && /small sensor/.test(out), out);
  assert.equal(restore(out, names), text);
  assert.equal(restore('Use \\[Product 1\\] and Person 2.', [{ token: '[Product 1]', name: 'Sprout' }, { token: '[Person 2]', name: 'Ama' }]), 'Use Sprout and Ama.');
  assert.equal(hide('Rowan called', [{ token: '[Person 1]', name: 'Rowan Achebe' }]), '[Person 1] called');
  assert.deepEqual(numbered([{ token: '[Person 1]', name: 'A B' }, { token: '[Person 1]', name: 'C D' }, { token: '[Person 1]', name: 'a b' }]).map((n) => n.token), ['[Person 1]', '[Person 2]']);
  // A name the model missed is hidden anyway, inside a sentence.
  assert.ok(!hide('The deal with Fieldstone Angels closes.', namesToHide('The deal with Fieldstone Angels closes.', 'NONE', '', places)).includes('Fieldstone'));
});

test('a supplier list, units and codes from a real document: firms are hidden, the rest isn’t', () => {
  const text = 'Founder approval gate: approve the shortlist (Seeed + Peakingtech + Firefly first). Budget from Jan 2025. Order Radxa CM5 16 GB RAM with NVMe; run 1.5B and 3B.';
  const out = hide(text, namesToHide(text, 'PUBLIC: Seeed\nPUBLIC: Peakingtech\nPUBLIC: Firefly\nPRODUCT: 1.5B\nPRODUCT: GB RAM', 'Plan my launch', places));
  assert.ok(!/Seeed|Peakingtech|Firefly|Radxa/.test(out), out);
  assert.ok(/^Founder approval gate/.test(out) && /Jan 2025/.test(out) && /CM5 16 GB RAM with .*; run 1\.5B and 3B/.test(out), out);
});

test('names in a PDF: one listed with its web address, and one that only starts sentences, are still hidden; ordinary words aren’t', () => {
  const notes = 'Bevel — Shenzhen strategy.\nBevel uses a CM5.\n3 Peakingtech / NPI partner / www.peakingtech.com\nChinese-speaking partner.\nLibrary of parts.';
  const out = hide(notes, namesToHide(notes, 'PUBLIC: Peakingtech', 'Plan my launch', places));
  assert.ok(!/Bevel|Peakingtech/.test(out), out);
  assert.ok(/Chinese-speaking/.test(out) && /Library of parts/.test(out), out);
});

test('lines a PDF broke mid-sentence are joined', () => {
  const p = passage({ title: 'Plan.pdf', heading: null, text: 'MOQ PCB/PCBA\nonline, turnkey in ~7\nworking days with\nOpen Parts Library\n(150,000+ parts), CNC\n3D print, stencils.' });
  assert.equal(p.text, 'MOQ PCB/PCBA online, turnkey in ~7 working days with Open Parts Library (150,000+ parts), CNC 3D print, stencils.');
});

test('a passage goes as written, without secrets or contacts; private lines and private notes are kept apart', () => {
  const p = passage({ title: 'Sprout', heading: 'Product', text: 'The Sprout is a small soil sensor.\nLaunch dashboard password is tomato-77. Call 555-010-0199 to confirm.\nMy salary is $90,000. Battery lasts two seasons.' });
  assert.deepEqual(p, { text: 'Product: The Sprout is a small soil sensor.\nBattery lasts two seasons.', secret: 'Product: My salary is $90,000.' });
  assert.deepEqual(passage({ title: 'Finances 2026', heading: null, text: 'Spending is $3,100 a month.' }), { text: '', secret: 'Spending is $3,100 a month.' });
  assert.ok(SENSITIVE.test('Savings: $42,000') && SENSITIVE.test('Allergic to penicillin') && !SENSITIVE.test('Price is $39'));
});

test('what it’s about is asked first, and questions are put to the library as the owner would', () => {
  for (const q of ['What are you launching?', 'What does your company do?', 'What is your product?', 'What is the project about?']) assert.equal(asksWhat(q), true, q);
  for (const q of ['What stage is the product at today?', 'What is the price?', 'What is your budget for the launch?', 'Who are your customers?', 'What equipment do you have?']) assert.equal(asksWhat(q), false, q);
  assert.deepEqual(orderNeeds([{ question: 'What is the price?' }, { question: 'What are you launching?' }]).map((n) => n.question), ['What are you launching?', 'What is the price?']);
  assert.equal(firstPerson('When do you want to launch, and what is your budget?'), 'When do I want to launch, and what is my budget?');
  assert.equal(firstPerson('What are you launching?'), 'What am I launching?');
});

test('Bevel finds what’s needed in the library, asks only for the rest, and hides the owner’s names from the first step', async () => {
  const t = await startCore({ pack: null });
  try {
    const { token } = await pairPhone(t);
    const call = api(t, token);
    await call('POST', '/v1/library/notes', { title: 'Sprout', text: 'The Quillmoss Sprout is a small soil sensor.' });
    await call('POST', '/v1/library/notes', { title: 'Selling', text: 'The price is $39 for each Sprout.' });
    await call('POST', '/v1/library/notes', { title: 'Money', text: 'Savings are $42,000 in the bank.' });
    const core = t.core as unknown as { provider: object; complete: (s: string, u: string) => Promise<string>; cloud: object; library: { search: () => unknown[] } };
    Object.defineProperty(core.provider, 'kind', { value: 'ollama', configurable: true });
    // The demo model's vectors mean nothing, so keywords find the notes.
    Object.defineProperty(core.provider, 'embed', { value: async () => Promise.reject(new Error('none')), configurable: true });
    let asked = '';
    core.cloud = { needs: async (q: string) => ((asked = q), [{ question: 'What is the price?', options: [] }, { question: 'What are you launching?', options: [] }, { question: 'What is your savings budget?', options: [] }, { question: 'When do you want to launch?', options: ['Spring'] }]) };
    core.complete = async (s, u) => {
      if (s.startsWith('List every name')) return 'PRODUCT: Quillmoss Sprout\nCOMPANY: Quillmoss';
      const need = u.match(/Question: (.*)/)?.[1] ?? 'what';
      const text = u.split(/Passage from [^:]*: /)[1] ?? '';
      return (/what/.test(need) ? /soil/ : /price/.test(need) ? /\$39/ : /budget/.test(need) ? /Savings/ : /never/).test(text) ? 'YES' : 'NO';
    };
    const b = (await call('POST', '/v1/lookup/brief', { question: 'Plan the Quillmoss launch', destination: 'bevel-ai', task: 'plan', history: [] })).data;
    assert.ok(!asked.includes('Quillmoss'), asked);
    assert.deepEqual(b.missing, [], 'with enough found, the owner isn’t asked');
    assert.ok(!JSON.stringify([b.query, b.facts.map((f: { send: string }) => f.send)]).includes('Quillmoss'));
    assert.deepEqual(b.facts.map((f: { sensitive?: boolean }) => !!f.sensitive), [false, false, true]);
    assert.deepEqual(b.facts.map((f: { send: string }) => f.send), ['The [Product 1] is a small soil sensor.', 'The price is $39 for each [Product 1].', 'Savings are $42,000 in the bank.']);
    const again = (await call('POST', '/v1/lookup/brief', { question: 'Plan the Quillmoss launch', destination: 'bevel-ai', task: 'plan', needs: b.needs, answers: [{ question: 'When do you want to launch?', text: 'March' }] })).data;
    assert.deepEqual([again.missing, again.facts.find((f: { from: string }) => f.from === 'you').send], [[], 'When do you want to launch? March']);
    // A note added while Bevel worked goes first, and steers the lookup.
    const noted = (await call('POST', '/v1/lookup/brief', { question: 'Plan the Quillmoss launch', destination: 'bevel-ai', task: 'plan', needs: b.needs, answers: [{ question: 'A note from the owner', text: 'Only the US market' }] })).data;
    assert.equal(noted.facts[0].send, 'A note from the owner: Only the US market');
    assert.equal((await call('POST', '/v1/lookup/brief', { question: 'x', destination: 'wikipedia' })).status, 400);
  } finally {
    await t.close();
  }
});

test('the test recording is off until turned on, says it’s on, and is deleted when turned off', async () => {
  const t = await startCore();
  const file = join(t.dataDir, 'test-recording.jsonl');
  try {
    const { token } = await pairPhone(t);
    const call = api(t, token);
    await ask(t, token, 'What is the return window?');
    assert.equal(existsSync(file), false);
    assert.equal((await api(t, null)('PUT', '/v1/recording', { on: true })).status, 401);
    assert.deepEqual((await call('PUT', '/v1/recording', { on: true })).data, { on: true });
    assert.equal((await call('GET', '/v1/device')).data.recording, true);
    await ask(t, token, 'What is the return window?');
    await call('POST', '/v1/clarify', { question: 'best lawyer' });
    const kinds = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).kind);
    assert.deepEqual(kinds, ['answer', 'clarify']);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    await call('PUT', '/v1/recording', { on: false });
    assert.deepEqual([existsSync(file), (await call('GET', '/v1/device')).data.recording], [false, undefined]);
  } finally {
    await t.close();
  }
  const real = await startCore({ testMode: false });
  const { token } = await pairPhone(real);
  assert.deepEqual((await api(real, token)('PUT', '/v1/recording', { on: true })).data, { on: false }, 'never on a real device');
  await real.close();
});
