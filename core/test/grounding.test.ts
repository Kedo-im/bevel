import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { answerQuestion, PERSONAL_DEFAULT } from '../src/assistant.ts';
import { COVERS_PROMPT, doubtOf, invented, madeUpFigures, madeUpNames } from '../src/knowledge/grounding.ts';
import type { Hit } from '../src/knowledge/search.ts';
import { declaredIcons, homeIcon, siteIcon, toDataUri } from '../src/research/icons.ts';

const hit = (text: string, similarity: number): Hit => ({ chunk: { id: '1-0', file: 'f', title: 'Note', heading: null, text }, score: 1, similarity });
const notes = [hit('Our factory partner in Shenzhen quoted tooling at $8,000.', 0.44), hit('Allergy: penicillin. It caused hives in 2019.', 0.45)];

test('an answer made up beside the notes is caught, and a real one is kept', () => {
  const made = 'LoRaWAN offers longer range [1], while NB-IoT provides better network coverage in areas with limited cellular infrastructure [1].';
  assert.equal(invented('Compare LoRaWAN and NB-IoT', made, notes, ''), true);
  assert.equal(invented('What am I allergic to?', 'You are allergic to penicillin [2]. It caused hives in 2019.', notes, ''), false);
  assert.equal(invented('What cap?', 'It is a $3 million cap [1].', notes, ''), false, 'too short to judge');
  assert.equal(invented('Make it shorter', made, notes, made), false, 'the chat so far counts');
  assert.equal(invented('Compara', 'Penicilina causa urticaria según sus notas personales médicas anteriores', notes, ''), false, 'other languages are left alone');
});

test('questions nothing is about are refused at once; the owner’s own and follow-ups are not', () => {
  assert.equal(doubtOf('What is the capital of Peru?', notes, false), 'absent');
  assert.equal(doubtOf('What medicine should I avoid?', notes, false), 'far');
  assert.equal(doubtOf('And what is the capital?', notes, true), 'check');
  // Real short notes score this low (measured), so the owner's own questions are never refused on similarity alone.
  assert.equal(doubtOf('Where did I park?', [hit('Left the Honda on level 3, bay 41.', 0.49)], false), 'far');
  assert.equal(doubtOf('What did the factory partner quote for tooling?', [hit(notes[0].chunk.text, 0.74)], false), 'none');
  assert.equal(doubtOf('Who are you?', notes, false), 'none');
});

test('a page’s own icons come first, and never an SVG', () => {
  const html = '<link rel="icon" href="/favicon.ico"><link rel="icon" sizes="64x64" href="/i/64.png?v=1"><link rel="mask-icon" href="/m.png"><link rel="icon" href="/logo.svg"><link rel="apple-touch-icon" href=https://cdn.example/x.png><link rel="icon" href="javascript:alert(1)">';
  assert.deepEqual(declaredIcons(html, 'https://www.site.com/a'), ['https://www.site.com/i/64.png?v=1', 'https://www.site.com/favicon.ico', 'https://cdn.example/x.png']);
});

test('an .ico bitmap becomes a PNG with its colors and transparency; anything else is refused', () => {
  const ico = (bits: number, pixels: number[], mask: number[]) => {
    const head = Buffer.alloc(22);
    head.writeUInt32LE(0x00010000, 0);
    head.writeUInt16LE(1, 4);
    head.set([2, 2], 6);
    const bmp = Buffer.alloc(40);
    bmp.writeUInt32LE(40, 0);
    bmp.writeInt32LE(2, 4);
    bmp.writeInt32LE(4, 8);
    bmp.writeUInt16LE(bits, 14);
    const body = Buffer.concat([bmp, Buffer.from(pixels), Buffer.from(mask)]);
    head.writeUInt32LE(body.length, 14);
    head.writeUInt32LE(22, 18);
    return Buffer.concat([head, body]);
  };
  const draw = (b: Buffer) => {
    const png = Buffer.from(String(toDataUri(b)).split(',')[1], 'base64');
    const at = png.indexOf('IDAT');
    return [...inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)))];
  };
  // Blue, green, green, blue from the bottom row up; 24 bits with the bottom-left masked out.
  const p24 = [255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0];
  assert.deepEqual(draw(ico(24, p24, [0x80, 0, 0, 0, 0, 0, 0, 0])), [0, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255, 0, 0, 255, 0, 255]);
  assert.deepEqual(draw(ico(32, [1, 2, 3, 255, 4, 5, 6, 128, 7, 8, 9, 0, 10, 11, 12, 255], [])), [0, 9, 8, 7, 0, 12, 11, 10, 255, 0, 3, 2, 1, 255, 6, 5, 4, 128]);
  for (const bad of ['<svg onload="x"/>', '<html>not found</html>', '']) assert.equal(toDataUri(Buffer.from(bad)), null);
  assert.equal(toDataUri(ico(24, [1], [])), null, 'cut short');
});

test('an icon is never fetched from a private address', async () => {
  assert.equal(await siteIcon('http://127.0.0.1:9/', ['http://192.168.1.1/x.png'], false), null);
});

test('a cited site is asked for its front page and its icon, never the cited page', async () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
  const paths: string[] = [];
  const web = createServer((req, res) => {
    paths.push(String(req.url));
    if (req.url === '/') res.end(`<link rel="icon" href="/i.png">${' '.repeat(400_000)}`);
    else if (req.url === '/i.png') res.end(png);
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/article?q=secret`;
  assert.equal(await homeIcon(url, false), null);
  assert.deepEqual(paths, [], 'a private address is refused');
  assert.match(String(await homeIcon(url, true)), /^data:image\/png/);
  await homeIcon(url, true);
  assert.deepEqual(paths, ['/', '/i.png']);
  web.closeAllConnections();
  await new Promise<void>((r) => web.close(() => r()));
});

test('a date or figure that is in no note is caught; computed and quoted ones are not', () => {
  const rent = [hit('Rent is $1,450, due on the 1st. Savings: $42,000. Trip on 2026-07-04.', 0.5)];
  assert.equal(madeUpFigures('When is my flight?', 'Your flight is on October 26th [1].', rent, ''), true);
  assert.equal(madeUpFigures('How much runway?', 'You have 30 days with the receipt [1].', rent, ''), true);
  assert.equal(madeUpFigures('What is my rent?', 'It is $1450 [1].', rent, ''), false);
  assert.equal(madeUpFigures('When is my trip?', 'On 4 July [1].', rent, ''), false);
  assert.equal(madeUpFigures('How long do savings last?', 'About 29 months: $42,000 divided by $1,450 [1].', rent, ''), false);
  assert.equal(invented('What did the doctor tell me?', 'The doctor said you need to take a statin [1].', rent, '', true), true);
  assert.equal(invented('Where did I park?', 'You parked on level 3 [1].', [hit('Left the Honda on level 3.', 0.5)], '', true), false);
  assert.equal(madeUpNames('Who is my dentist?', 'Your dentist is Dr. Ramirez [1].', rent), true);
  assert.equal(madeUpNames('When is my flight?', 'Your flight is tomorrow [1].', rent), true);
  assert.equal(madeUpNames('Which gym do I go to?', 'You go to Planet Fitness [1].', [hit('Planet Fitness on 5th.', 0.5)]), false);
  assert.equal(madeUpFigures('What is it?', '1. Rent\n2. Savings [1]', rent, ''), false);
});

test('when no note is about the question, the closest note is quoted instead of the model’s sentence', async () => {
  const reply = async (verdict: string, answer: string) => {
    const provider = { kind: 'ollama', embed: async () => [[1]], async *chat(m: { content: string }[]) { yield m[0].content === COVERS_PROMPT ? verdict : answer; } } as never;
    let text = '';
    let n = 0;
    for await (const e of answerQuestion({ question: 'Who is my dentist?', history: [], manifest: PERSONAL_DEFAULT, index: { hasVectors: true, search: () => [hit('Hired Yaw and Efua in May.', 0.45)] } as never, provider, cfg: { topK: 5, historyTurns: 4 } as never, signal: new AbortController().signal })) {
      if (e.type === 'sources') n = e.sources.length;
      else text += e.text;
    }
    return [text, n];
  };
  assert.deepEqual(await reply('NO', 'Yaw is your dentist [1].'), ['I’m not sure this answers it. The closest note says: “Hired Yaw and Efua in May.” [1]', 1]);
  assert.deepEqual(await reply('YES', 'Yaw is your dentist [1].'), ['Yaw is your dentist [1].', 1]);
  assert.deepEqual(await reply('NO', 'I don’t have information about your dentist.'), ['I don’t have information about your dentist.', 1]);
});
