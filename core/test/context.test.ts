import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Turn } from '../src/assistant.ts';
import { bestLead, checkResolved, contactsIn, contextLines, earlier, fromLibrary, leadFor, leansOnChat, saidBefore } from '../src/delegate/context.ts';
import { api, pairPhone, startCore } from './helpers.ts';

const chat: Turn[] = [
  { role: 'user', text: 'What am I allergic to?' },
  { role: 'assistant', text: 'You are allergic to penicillin [1]. It caused hives in 2019 [1].' },
];
const laptop: Turn[] = [
  { role: 'user', text: 'best laptop (CAD)' },
  { role: 'assistant', text: 'That isn’t in your library yet.\n\n(From the web) The Lenovo Legion Pro leads for CAD [1].' },
];

test('a reference is filled in only when nothing is lost or added', () => {
  assert.equal(checkResolved('How much is it?', 'How much is the Lenovo Legion Pro?', laptop), 'How much is the Lenovo Legion Pro?');
  // Both local models really did this.
  assert.equal(checkResolved('Can I take that amoxicillin?', 'Can I take penicillin?', chat), 'Can I take that amoxicillin?');
  assert.equal(checkResolved('Is it dangerous?', 'Is it dangerous for children?', chat), 'Is it dangerous?', 'an added word');
  assert.equal(checkResolved('How bad was it?', 'How bad was the 2019 hives?', chat), 'How bad was it?', 'an amount from the notes');
  assert.equal(checkResolved('And that?', '', chat), 'And that?');
  assert.equal(leansOnChat('How much is it?'), true);
  assert.equal(leansOnChat('What is the capital of Peru?'), false);
});

test('words taken from the library are found, so they wait for the owner; the web’s and the owner’s own don’t', () => {
  assert.deepEqual(fromLibrary('Is penicillin dangerous?', 'Is it dangerous?', chat), ['penicillin']);
  assert.deepEqual(fromLibrary('How much is the Lenovo Legion Pro?', 'How much is it?', laptop), []);
});

test('the line above an answer is a sentence from the chat, never an unrelated or repeated one', () => {
  assert.deepEqual(saidBefore(chat), ['You are allergic to penicillin.']);
  assert.deepEqual(saidBefore(earlier([...chat, { role: 'user', text: 'Q?' }, { role: 'assistant', text: 'That isn’t in your library yet.' }], 'Q?')), ['You are allergic to penicillin.']);
  assert.equal(bestLead(['a', 'b'], [1, 0], [[0.3, 0.95], [0.9, 0.1]]), 'b');
  assert.equal(bestLead(['a'], [1, 0], [[0.3, 0.95]]), null);
  assert.equal(leadFor('You are allergic to penicillin, so avoid it.', 'You are allergic to penicillin.'), null);
});

test('the chat stays on the Bevel: only the fuller question goes in the plan, and waits when it has library words', async () => {
  const t = await startCore({ pack: null });
  try {
    const { token } = await pairPhone(t);
    const call = api(t, token);
    const core = t.core as unknown as { provider: object; complete: (s: string, u: string) => Promise<string> };
    Object.defineProperty(core.provider, 'kind', { value: 'ollama', configurable: true });
    core.complete = async (s, u) => (s.startsWith('Replace words') ? (u.includes('Legion') ? 'How much is the Lenovo Legion Pro?' : 'Is penicillin dangerous?') : s.startsWith('Which source') ? 'ENCYCLOPEDIA' : (u.split('Question: ').at(-1) ?? u));
    let plan = (await call('POST', '/v1/lookup/plan', { question: 'Is it dangerous?', history: chat })).data;
    assert.deepEqual([plan.question, plan.check, plan.confirm], ['Is penicillin dangerous?', ['penicillin'], true]);
    assert.ok(!plan.query.includes('hives') && !plan.query.includes('2019'));
    plan = (await call('POST', '/v1/lookup/plan', { question: 'How much is it?', history: laptop })).data;
    assert.equal(plan.question, 'How much is the Lenovo Legion Pro?');
    plan = (await call('POST', '/v1/lookup/plan', { question: 'What is the capital of Peru?', history: chat })).data;
    assert.equal(plan.question, undefined);
    assert.equal((await call('POST', '/v1/lookup/plan', { question: 'x', history: 'no' })).status, 400);
  } finally {
    await t.close();
  }
});

test('what was stated in the chat is found, with where it came from, and never contacts or secrets', () => {
  const said = contextLines(
    [
      { role: 'user', text: 'The sensor has to run on two AA batteries.' },
      { role: 'assistant', text: 'Noted.\n\nThat isn’t in your library yet.\n\n(From the web) Here are some:\n- LoRaWAN suits farms without cell coverage [2].\n- Call the maker on 555-010-0199 about it.' },
      { role: 'user', text: 'What did Shenfab quote?' },
      { role: 'assistant', text: 'Shenfab quoted $18,400 for tooling [1]. It expires in May 2027. Write to jo@example.com to accept. The account password is tomato-77.' },
    ],
    'Draft a plan',
  );
  assert.deepEqual(said, [
    { text: 'The sensor has to run on two AA batteries.', from: 'you' },
    { text: 'LoRaWAN suits farms without cell coverage.', from: 'web' },
    { text: 'Shenfab quoted $18,400 for tooling.', from: 'bevel' },
  ]);
  assert.deepEqual(contactsIn('Due 2026-11-10, jo@example.com'), ['jo@example.com']);
});
