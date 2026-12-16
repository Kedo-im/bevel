import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerQuestion, PERSONAL_DEFAULT } from '../src/assistant.ts';
import type { CoreConfig } from '../src/config.ts';
import { helpful, revises, taskIn, taskOf } from '../src/delegate/tasks.ts';
import type { Hit } from '../src/knowledge/search.ts';
import type { ChatMessage, LlmProvider } from '../src/llm/types.ts';
import { api, pairPhone, startCore } from './helpers.ts';

test('requests to make something are told apart from questions', () => {
  const are = {
    write: ['Write an email to my landlord', 'can you write a birthday poem for my son', 'Translate this to French: good morning', 'Give me a bio for my website', 'Create a job posting for a firmware engineer'],
    plan: ['Plan my launch', 'Help me plan a trip to Ghana', 'Give me a checklist for moving', 'Write a business plan for a bakery'],
    code: ['Write a Python function that parses CSV', 'Fix this bug in my function: x', 'I need a regex for dates', 'debug ```js\nx()```'],
  };
  for (const [kind, list] of Object.entries(are)) for (const q of list) assert.equal(taskOf(q), kind, q);
  for (const q of ['What is my launch plan?', 'Did I write down the quote?', 'How do I write a will?', 'Give me the wifi code', 'Make a note that the gate code is 4411', 'Summarize my notes', 'Compare LoRaWAN and NB-IoT', 'Do I have a plan for taxes?', 'give me the latest report on inflation', 'Explain the code of conduct']) assert.equal(taskOf(q), null, q);
});

test('a change to a draft is the same kind of work; a new question isn’t', () => {
  const chat = [{ role: 'user' as const, text: 'Write an email to Bob' }, { role: 'assistant' as const, text: 'Dear Bob' }];
  for (const q of ['make it shorter', 'more formal', 'Add a closing line', 'translate it to Spanish']) assert.equal(taskIn(q, chat), 'write', q);
  for (const q of ['When does my lease end?', 'Thanks', 'Use of lithium batteries on planes?']) assert.equal(taskIn(q, chat), null, q);
  assert.equal(revises('Write a poem for Ama'), false);
  assert.equal(taskIn('shorter', [...chat, { role: 'user', text: 'When does my lease end?' }]), null);
});

test('the Bevel’s own model writes with only the notes that help, and never refuses for lack of them', async () => {
  const hit = (text: string, similarity: number): Hit => ({ chunk: { id: 'src_a-0', file: 'a.md', title: 'A', heading: null, text }, score: 1, similarity }) as Hit;
  const hits = [hit('Lease: rent is due on the 1st.', 0.7), hit('Allergic to penicillin.', 0.4)];
  assert.equal(helpful(hits).length, 1);
  assert.equal(helpful(hits, 'Write a poem about rent').length, 0);
  let sent: ChatMessage[] = [];
  const provider = {
    kind: 'ollama',
    embed: async () => [[1]],
    async *chat(m: ChatMessage[]) {
      sent = m;
      yield 'Dear landlord,';
    },
  } as unknown as LlmProvider;
  const out = [];
  for await (const e of answerQuestion({ question: 'Write an email to my landlord', history: [], manifest: PERSONAL_DEFAULT, index: { hasVectors: true, search: () => hits } as never, provider, cfg: { topK: 5, historyTurns: 4 } as CoreConfig, signal: new AbortController().signal })) out.push(e);
  assert.deepEqual(out.map((e) => (e.type === 'sources' ? e.sources.length : e.text)), [1, 'Dear landlord,']);
  assert.ok(sent[0].content.includes('rent is due') && !sent[0].content.includes('penicillin'));
});

test('something to make goes out exactly as written, to an AI service or nowhere', async () => {
  const t = await startCore({ pack: null });
  try {
    const { token } = await pairPhone(t);
    const call = api(t, token);
    const r = (await call('POST', '/v1/clarify', { question: 'make it shorter', after: 'write' })).data;
    assert.deepEqual([r.task, r.revises, r.questions], ['write', true, []]);
    assert.deepEqual((await call('POST', '/v1/clarify', { question: 'Write an email to Bob' })).data, { questions: [], task: 'write' }, 'no choice without an AI service');
    const question = 'Write an offer of $5,000 to Quillmoss\n\nKeep my line breaks.';
    const plan = (await call('POST', '/v1/lookup/plan', { question, task: 'write', prefer: 'ai' })).data;
    assert.deepEqual([plan.query, plan.destinations, plan.check, plan.confirm], [question, [], [], false]);
    assert.match(plan.reason, /Advanced AI/);
    assert.deepEqual((await call('POST', '/v1/lookup/plan', { question: 'Write to jo@example.com', task: 'write' })).data.check, ['jo@example.com']);
    assert.equal((await call('POST', '/v1/lookup/run', { question, query: question, destination: 'wikipedia', task: 'write' })).status, 400);
    assert.equal((await call('POST', '/v1/lookup/plan', { question, task: 'hack' })).status, 400);
  } finally {
    await t.close();
  }
});
