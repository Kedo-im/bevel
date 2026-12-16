import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refine } from '../../app/src/api/clarify.ts';
import { refuses, tidyWeb } from '../src/core.ts';
import { gapsIn, parseClarify, placeIn, placeQuestion } from '../src/delegate/clarify.ts';
import { api, pairPhone, startCore } from './helpers.ts';

const kinds = (q: string, earlier = '') => Object.entries(gapsIn(q, earlier)).filter(([, v]) => v).map(([k]) => k).join('+');

test('asks only when a question is open', () => {
  for (const q of ['best patent lawyer for hardware startups', 'good accountant for a startup', 'find me a PCB manufacturer', 'recommend a dentist nearby', 'best lawyer in general', 'find investors for a hardware startup', 'best school nearby', 'best health insurance']) assert.equal(kinds(q), 'place+purpose', q);
  for (const q of ['How do I register an LLC?', 'is it legal to record a phone call', 'what permits do I need for a food truck', 'sales tax rate', 'how much does a trademark cost']) assert.equal(kinds(q), 'place', q);
  for (const q of ['best laptop', 'recommend a CRM', 'Which camera should I buy?', 'recommend a good book', 'plan a trip to Ghana', 'best way to learn electronics', 'good protein powder']) assert.equal(kinds(q), 'purpose', q);
  for (const q of ['best patent lawyer in Austin Texas', 'best patent lawyer in austin', 'PCB manufacturers in Shenzhen', 'Chinese patent lawyer recommendations', 'how to register an LLC in Delaware', 'best patent lawyer in the US', 'find a remote accountant', 'who is my lawyer?', 'What did our accountant say about sales tax?', 'What does a patent lawyer do?', 'How does sourdough rise?', 'price of copper today', 'best selling album of all time', 'newest Ollama version', 'What is an LLC?', 'best laptop for video editing under $1500', 'reviews of the Framework Laptop 13', 'iPhone or Pixel: which phone is best?', 'Summarise my notes on LoRaWAN', 'Why did I pick LoRaWAN?']) assert.equal(kinds(q), '', q);
  assert.equal(kinds('and a good accountant?', 'best patent lawyer in China'), '', 'a place named earlier counts');
});

test('answers become part of the question, which is then never asked about again', () => {
  const q = refine('best patent lawyer for hardware startups?', [{ kind: 'place', text: 'China' }, { kind: 'purpose', text: 'Patent prosecution' }]);
  assert.equal(q, 'best patent lawyer for hardware startups in China (Patent prosecution)?');
  assert.equal(kinds(q), '');
  assert.equal(refine('dentist near me', [{ kind: 'place', text: 'Hutto, Texas' }]), 'dentist in Hutto, Texas');
  assert.equal(refine('best laptop', [{ kind: 'purpose', text: 'Gaming' }]), 'best laptop (Gaming)');
  assert.equal(kinds(refine('best laptop', [{ kind: 'purpose', text: 'Gaming' }])), '');
  assert.equal(refine('best lawyer', [{ kind: 'place', text: 'Anywhere' }]), 'best lawyer Anywhere');
  assert.equal(refine('best lawyer', []), 'best lawyer');
  assert.equal(placeIn('best patent lawyer in China'), 'China');
  assert.equal(placeQuestion('good accountant for a startup'), 'Where should I look for an accountant?');
});

test('a badly written question from the model is dropped', () => {
  assert.deepEqual(parseClarify('Question: What will you use the laptop for?\n- Gaming\n* **School**\n- Gaming\n- Other'), { question: 'What will you use the laptop for?', options: ['Gaming', 'School'] });
  for (const bad of ['', 'CLEAR', 'Question: Where are you?\n- USA\n- UK', 'Question: What kind?\n- One', 'Question: no mark\n- A\n- B']) assert.equal(parseClarify(bad), null, bad);
});

test('places come from the library and the phone, and the picked one is searched without another tap', async () => {
  const t = await startCore({ pack: null });
  try {
    const { token } = await pairPhone(t);
    const call = api(t, token);
    for (const text of ['Our factory partner in Shenzhen, China quoted tooling.', 'China patent filing notes.', 'Texas franchise tax is due in May.']) assert.equal((await call('POST', '/v1/library/notes', { title: 'Note', text })).status < 300, true);
    const { questions } = (await call('POST', '/v1/clarify', { question: 'best patent lawyer for hardware startups', region: 'US' })).data;
    assert.equal(questions[0].question, 'Where should I look for a lawyer?');
    assert.deepEqual(questions[0].options, [
      { label: 'China', detail: 'In 2 items in your library' },
      { label: 'Texas', detail: 'In 1 item in your library' },
      { label: 'United States', detail: 'Your phone’s region' },
      { label: 'Anywhere', detail: 'No preference' },
    ]);
    const chosen = 'best patent lawyer for hardware startups in China';
    assert.deepEqual((await call('POST', '/v1/clarify', { question: chosen })).data.questions, []);
    const plan = (await call('POST', '/v1/lookup/plan', { question: chosen })).data;
    assert.deepEqual([plan.check, plan.query.includes('China')], [[], true]);
    assert.deepEqual((await call('POST', '/v1/lookup/plan', { question: 'How do I register an LLC called Quillmoss in Texas?' })).data.check, ['Quillmoss'], 'a name is still checked');
  } finally {
    await t.close();
  }
});

test('an answer that mentions a gap is kept; one that only refuses is not', () => {
  assert.equal(refuses('The pages found don’t cover that.'), true);
  assert.equal(refuses('The excerpts do not answer the question [1].'), true);
  assert.equal(refuses('The best laptops for CAD are:\n* Lenovo Legion Pro [4]\n* MacBook Pro [5]\nThe reviews don’t cover battery life.'), false);
  assert.equal(refuses('One review doesn’t mention price, but the Legion [1] and the LOQ [2] lead.'), false);
});

test('made-up source numbers and "based on the pages" are removed', () => {
  assert.equal(tidyWeb('Based on the provided web pages, several firms fit:\n* Uni-intel [2]\n* Other [10] and [06]', 3), 'Several firms fit:\n* Uni-intel [2]\n* Other and');
  assert.equal(tidyWeb('iPhone prices fell [1].', 1), 'iPhone prices fell [1].');
});
