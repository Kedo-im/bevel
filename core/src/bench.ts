#!/usr/bin/env node
/**
 * Bench: asks the sample pack a fixed set of questions with the configured model and
 * reports time to sources, time to first token, total time, and whether each answer
 * has the expected fact and valid [n] citations. Uses a throwaway data folder.
 *
 *   npm run bench                                   # Ollama defaults
 *   npm run bench -- --chat-model qwen3:8b --runs 2
 *   npm run bench -- --provider openai --chat-model <id> --embed-model none
 *   npm run bench -- --show                         # print each answer
 *   npm run bench -- --pack ../sample-library       # the personal sample library
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ProviderKind } from '../../shared/protocol.ts';
import { answerQuestion, type Turn } from './assistant.ts';
import { loadConfig } from './config.ts';
import { BevelCore } from './core.ts';

interface Case {
  q: string;
  /** The answer must match this (the key fact from the pack). */
  expect: RegExp;
  history?: Turn[];
}

const NOT_COVERED = /knowledge pack|library|isn.t (in|covered)|don.t have|not (in|covered|included)|no information/i;

/** Questions per sample pack, each with the fact the answer must contain. The last one isn't covered. */
const CASES: Record<string, Case[]> = {
  'demo-supply': [
    { q: 'How many days do customers have to return something?', expect: /\b14\b/ },
    { q: 'How much is the 1/2 HP sump pump?', expect: /189/ },
    { q: 'A contractor wants 12% off a $900 order. Can I approve that myself?', expect: /manager/i },
    { q: 'How long are copper pipe prices held on a quote?', expect: /\b7\b|seven/i },
    { q: 'What do I need from the customer to claim a pump warranty?', expect: /serial/i },
    { q: 'Can a customer return tinted paint?', expect: /\bno\b|can't|cannot|not\b/i },
    {
      q: 'And for power tools?',
      history: [
        { role: 'user', text: 'What warranty does a tank water heater have?' },
        { role: 'assistant', text: 'Tank water heaters carry a 6-year warranty on the tank and 1 year on parts [1].' },
      ],
      expect: /\b2\b|two/i,
    },
    { q: 'What is the Wi-Fi password for the back office?', expect: NOT_COVERED },
  ],
  'sample-library': [
    { q: 'What valuation cap did the investor propose?', expect: /\$?3\s?M\b|3 million|3,000,000/i },
    { q: "What's the supplier's minimum order and price per sensor board?", expect: /500[\s\S]*11\.40|11\.40[\s\S]*500/ },
    { q: 'Why did I pick LoRaWAN instead of Wi-Fi?', expect: /battery/i },
    { q: 'Which antibiotic am I allergic to?', expect: /penicillin/i },
    { q: 'How much runway do I have left?', expect: /\b13\b|thirteen/i },
    { q: 'When is my next estimated tax payment due?', expect: /15 jan|jan(uary)?\.? 15/i },
    { q: 'What did I decide to charge for the app subscription?', expect: /\$4\b/ },
    {
      q: "What's her phone number?",
      history: [
        { role: 'user', text: 'Who is my contact at the supplier?' },
        { role: 'assistant', text: 'Your contact at Shenwick Components is Priya Nair, a sales engineer [1].' },
      ],
      expect: /555-0142/,
    },
    { q: 'What is my passport number?', expect: NOT_COVERED },
  ],
};

async function main() {
  const { values } = parseArgs({
    options: {
      provider: { type: 'string' },
      'chat-model': { type: 'string' },
      'embed-model': { type: 'string' },
      pack: { type: 'string' },
      runs: { type: 'string' },
      'top-k': { type: 'string' },
      show: { type: 'boolean' },
      config: { type: 'string' },
    },
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'bevel-bench-'));
  const embed = values['embed-model'];
  const cfg = loadConfig({
    configFile: values.config,
    provider: values.provider as ProviderKind | undefined,
    chatModel: values['chat-model'],
    embedModel: embed === undefined ? undefined : embed === 'none' ? null : embed,
    topK: values['top-k'] ? Number(values['top-k']) : undefined,
    mockDelayMs: 0,
    dataDir,
  });
  const runs = Math.max(1, Number(values.runs ?? 1));
  const core = BevelCore.open(cfg);
  try {
    const health = await core.provider.health();
    if (!health.ready) throw new Error(health.detail ?? 'The model is not ready.');
    const packDir = resolve(values.pack ?? join(import.meta.dirname, '../../sample-pack'));
    const report = await core.installPack(packDir);
    const pack = core.pack!;
    console.log(`${cfg.provider} · ${cfg.chatModel}${cfg.embedModel ? ` + ${cfg.embedModel}` : ''} · ${pack.info.searchMode} search · topK ${cfg.topK}`);
    if (report.warning) console.log(`  ${report.warning}`);

    // Warm-up: loads the model into memory so the first real question isn't penalised.
    const w0 = performance.now();
    for await (const _ of answerQuestion({ question: 'Hello', history: [], manifest: pack.manifest, index: pack.index, provider: core.provider, cfg, signal: AbortSignal.timeout(300_000) })) void _;
    console.log(`  warm-up (model load) ${s(performance.now() - w0)}\n`);

    const cases = CASES[pack.info.id];
    if (!cases) throw new Error(`No bench questions for pack "${pack.info.id}". Add them to CASES in src/bench.ts.`);
    const rows: { ttft: number; total: number; ok: boolean; cites: boolean }[] = [];
    for (let r = 0; r < runs; r++) {
      for (const c of cases) {
        const t0 = performance.now();
        let tSources = 0;
        let tFirst = 0;
        let nSources = 0;
        let text = '';
        for await (const ev of answerQuestion({ question: c.q, history: c.history ?? [], manifest: pack.manifest, index: pack.index, provider: core.provider, cfg, signal: AbortSignal.timeout(300_000) })) {
          if (ev.type === 'sources') {
            tSources = performance.now() - t0;
            nSources = ev.sources.length;
          } else {
            if (!tFirst) tFirst = performance.now() - t0;
            text += ev.text;
          }
        }
        const total = performance.now() - t0;
        const answer = stripThinking(text);
        const cited = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
        const citesValid = cited.every((n) => n >= 1 && n <= nSources);
        const ok = c.expect.test(answer);
        rows.push({ ttft: tFirst, total, ok, cites: citesValid && (cited.length > 0 || c === cases.at(-1)) });
        const flag = ok ? '✓' : '✗';
        console.log(
          `${flag} ${c.q.padEnd(66).slice(0, 66)}  sources ${s(tSources).padStart(6)}  first token ${s(tFirst).padStart(6)}  total ${s(total).padStart(6)}  ${answer.length} chars  cites ${cited.length ? `[${[...new Set(cited)].join(',')}]` : '-'}${citesValid ? '' : ' (out of range!)'}`,
        );
        if (values.show || !ok) console.log(`    ${answer.trim().replace(/\n+/g, '\n    ')}\n`);
      }
    }
    const med = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    console.log(
      `\n${rows.filter((r) => r.ok).length}/${rows.length} correct · ${rows.filter((r) => r.cites).length}/${rows.length} cited validly · median first token ${s(med(rows.map((r) => r.ttft)))} · median total ${s(med(rows.map((r) => r.total)))}`,
    );
  } finally {
    core.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

/** Reasoning models (qwen3, deepseek-r1) may wrap thinking in <think> tags. */
function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

const s = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
