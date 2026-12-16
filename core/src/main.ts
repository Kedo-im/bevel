#!/usr/bin/env node
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import qrcode from 'qrcode-terminal';
import type { ProviderKind } from '../../shared/protocol.ts';
import { loadConfig, type ConfigOverrides } from './config.ts';
import { BevelCore, type AnsweredEvent } from './core.ts';
import { compareVersions, readManifest } from './knowledge/pack.ts';
import { lanAddresses } from './net.ts';
import { pairUri } from './pairing.ts';
import { createServer } from './server.ts';
import { generatePublisherKey, signPack } from './signing.ts';

const HELP = `Bevel Core: the local AI service for Bevel.

Usage
  npm start                                Start with the settings below (Ollama by default)
  npm run demo                             Start in demo mode with the sample pack (no model needed)
  node src/main.ts start [options]
  node src/main.ts pack install <folder>   Build a knowledge pack and make it active
  node src/main.ts pack reindex            Rebuild the active pack (after changing models)
  node src/main.ts pack info               Show the active pack
  node src/main.ts pack keygen [file]      Make a publisher key for signing packs (default publisher.key)
  node src/main.ts pack sign <folder> [--key file]   Sign a pack folder, so Bevels that trust you install it
  node src/main.ts phones [--reset]        List paired phones, or unpair them all

Options
  --provider ollama|openai|mock   Model runtime (default ollama)
  --chat-model <name>             Chat model (Ollama default: gemma3:4b)
  --embed-model <name|none>       Embedding model (Ollama default: nomic-embed-text)
  --pack <folder>                 On start, install this pack if it's new or newer
  --pair                          Open pairing right away
  --port <n>                      Port (default 7337)
  --data <folder>                 Where Bevel keeps its data (default ./data)
  --update-source <folder|url>    Where to look for newer packs
  --name <text>                   Device name shown in the app
  --config <file>                 Settings file (default ./bevel.config.json)

Every option can also be set in bevel.config.json or as BEVEL_* environment variables.`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const amber = paint('38;5;215');
const dim = paint('2');
const bold = paint('1');
const green = paint('32');
const red = paint('31');

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: 'string' },
      'chat-model': { type: 'string' },
      'embed-model': { type: 'string' },
      pack: { type: 'string' },
      pair: { type: 'boolean' },
      port: { type: 'string' },
      data: { type: 'string' },
      'update-source': { type: 'string' },
      name: { type: 'string' },
      config: { type: 'string' },
      reset: { type: 'boolean' },
      key: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [cmd = 'start', sub, arg] = positionals;
  if (values.help || cmd === 'help') {
    console.log(HELP);
    return;
  }

  const overrides: ConfigOverrides = {
    configFile: values.config,
    provider: values.provider as ProviderKind | undefined,
    chatModel: values['chat-model'],
    embedModel: values['embed-model'] === undefined ? undefined : values['embed-model'] === 'none' ? null : values['embed-model'],
    port: values.port === undefined ? undefined : Number(values.port),
    dataDir: values.data,
    updateSource: values['update-source'],
    deviceName: values.name,
  };
  const cfg = loadConfig(overrides);

  if (cmd === 'start') return start(cfg, values.pack, !!values.pair);
  if (cmd === 'pack' && sub === 'keygen') {
    const file = resolve(arg ?? 'publisher.key');
    if (existsSync(file)) throw new Error(`${file} already exists. Keep it: it's your publisher key.`);
    const k = generatePublisherKey();
    writeFileSync(file, k.privateKey, { mode: 0o600 });
    console.log(`${green('✓')} Publisher key saved to ${bold(file)}. Keep it secret and backed up: whoever has it can sign packs.`);
    console.log(`  Public key: ${bold(k.publicKey)}`);
    console.log(dim(`  Bevels that should trust it add to bevel.config.json:  "trustedKeys": [{ "name": "Your name", "key": "${k.publicKey}" }]`));
    return;
  }
  if (cmd === 'pack' && sub === 'sign') {
    if (!arg) throw new Error('Usage: pack sign <folder> [--key publisher.key]');
    const dir = resolve(arg);
    readManifest(dir);
    const s = signPack(dir, readFileSync(resolve(values.key ?? 'publisher.key'), 'utf8'));
    console.log(`${green('✓')} Signed ${bold(dir)} with key ${dim(s.key)}.`);
    return;
  }
  const core = BevelCore.open(cfg);
  try {
    if (cmd === 'pack' && sub === 'install') {
      if (!arg) throw new Error('Usage: pack install <folder>');
      const report = await core.installPack(resolve(arg), (m) => console.log(dim(`  ${m}`)));
      console.log(`${green('✓')} Installed ${bold(report.manifest.name)} ${report.manifest.version}: ${report.documents} documents, ${report.chunks} excerpts.`);
      if (report.skipped.length) console.log(dim(`  Skipped: ${report.skipped.join(', ')}`));
      if (report.warning) console.log(amber(`  ${report.warning}`));
    } else if (cmd === 'pack' && sub === 'reindex') {
      const report = await core.reindexPack((m) => console.log(dim(`  ${m}`)));
      console.log(`${green('✓')} Re-indexed ${bold(report.manifest.name)} ${report.manifest.version}.`);
      if (report.warning) console.log(amber(`  ${report.warning}`));
    } else if (cmd === 'pack' && (sub === 'info' || !sub)) {
      const p = core.pack?.info;
      console.log(p ? `${bold(p.name)} ${p.version} for ${p.business}: ${p.documents} documents, ${p.chunks} excerpts, ${p.searchMode} search.` : 'No knowledge pack is installed.');
    } else if (cmd === 'phones') {
      if (values.reset) {
        console.log(`Unpaired ${core.store.removeAllPhones(new Date().toISOString())} phone(s).`);
      } else {
        const phones = core.store.listPhones();
        if (!phones.length) console.log('No phones are paired.');
        for (const p of phones) console.log(`${p.name}  ${dim(p.id)}  paired ${p.pairedAt.slice(0, 10)}${p.lastSeenAt ? `, last seen ${p.lastSeenAt.slice(0, 16).replace('T', ' ')}` : ''}`);
      }
    } else {
      console.log(HELP);
      process.exitCode = 1;
    }
  } finally {
    core.close();
  }
}

async function start(cfg: ReturnType<typeof loadConfig>, packDir: string | undefined, pairNow: boolean) {
  const core = BevelCore.open(cfg);

  if (packDir && core.vaultState === 'locked') {
    console.log(amber('The library is locked, so --pack is skipped. Unlock it from the app, then install the pack.'));
  } else if (packDir) {
    const m = readManifest(resolve(packDir));
    const cur = core.pack?.info;
    if (!cur || cur.id !== m.id || compareVersions(m.version, cur.version) > 0) {
      console.log(dim(`Installing knowledge pack ${m.name} ${m.version}…`));
      const report = await core.installPack(resolve(packDir), (msg) => console.log(dim(`  ${msg}`)));
      if (report.warning) console.log(amber(`  ${report.warning}`));
    }
  }

  const app = await createServer(core);
  try {
    await app.listen({ port: cfg.port, host: cfg.host });
  } catch (err) {
    const code = (err as { code?: string }).code;
    console.error(red(code === 'EADDRINUSE' ? `Port ${cfg.port} is already in use. Is Bevel Core already running? Use --port to pick another.` : String(err)));
    process.exit(1);
  }
  core.listenPort = (app.server.address() as AddressInfo).port;
  await printBanner(core);
  if (core.cloud) {
    core.cloud
      .join()
      .then((ok) => console.log(dim(ok ? `  Bevel Cloud: joined (${core.cloud?.host})` : '  Bevel Cloud: needs a claim code (docs/CLOUD.md)')))
      .catch((err: Error) => console.log(dim(`  Bevel Cloud: ${err.message}`)));
  }

  core.events.on('answered', (e: AnsweredEvent) => {
    const t = new Date().toTimeString().slice(0, 8);
    const q = e.question.length > 60 ? `${e.question.slice(0, 57)}…` : e.question;
    const outcome = e.error ? red(`failed: ${e.error}`) : e.stopped ? amber('stopped') : `answered in ${(e.ms / 1000).toFixed(1)} s, ${e.sources} source${e.sources === 1 ? '' : 's'}`;
    console.log(`${dim(t)}  ${e.phoneName}: “${q}”  ${dim('→')} ${outcome}`);
  });
  core.events.on('paired', (p: { name: string }) => console.log(`${green('✓')} Paired ${bold(p.name)}. Pairing is closed again.`));
  core.events.on('unlocked', () => {
    const l = core.libraryInfo();
    console.log(`${green('✓')} Library unlocked: ${l.sources} sources, encrypted at rest.`);
  });

  if (pairNow || core.store.listPhones().length === 0) showPairing(core);

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log(dim('\nStopping Bevel Core…'));
    await app.close();
    core.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    process.stdin.on('data', (key: string) => {
      if (key === '\u0003' || key.toLowerCase() === 'q') void shutdown();
      else if (key.toLowerCase() === 'p') showPairing(core);
    });
  }
}

async function printBanner(core: BevelCore) {
  const info = await core.deviceInfo();
  const hosts = lanAddresses();
  const m = info.model;
  const where = core.cfg.testMode ? 'test computer' : 'device';
  console.log('');
  console.log(`  ${amber('■')} ${bold('bevel core')} ${core.version} ${dim(`· ${where}`)}`);
  console.log(`  ${dim('Device ')}  ${info.name} ${dim(`(${info.id})`)}`);
  const modelName = m.provider === 'mock' ? 'demo mode, no AI model' : `${m.provider} · ${m.chat}${m.embed ? ` + ${m.embed}` : ''}`;
  console.log(`  ${dim('Model  ')}  ${modelName}  ${m.ready ? green('✓ ready') : red('✗ not ready')}`);
  if (m.detail) console.log(`            ${m.ready ? dim(m.detail) : amber(m.detail)}`);
  const p = info.pack;
  const lib = info.library;
  if (info.vault === 'locked') console.log(`  ${dim('Library')}  ${amber('locked')} ${dim('· encrypted; opens when a phone that unlocks it connects')}`);
  else
    console.log(
      `  ${dim('Library')}  ${lib.sources} sources · ${lib.excerpts} excerpts · ${lib.searchMode} search${info.vault === 'unlocked' ? ` · ${green('encrypted')}` : ''}${lib.sources ? '' : dim('  (add notes and files from the app)')}`,
    );
  if (p) console.log(`  ${dim('Pack   ')}  ${p.name} ${p.version} · ${p.documents} documents`);
  console.log(`  ${dim('Address')}  ${hosts.length ? hosts.map((h) => `http://${h}:${core.listenPort}`).join(dim('  or  ')) : amber('no network found')}  ${dim('(phones on the same Wi-Fi)')}`);
  console.log(`  ${dim('Keys   ')}  ${bold('P')} pair a phone   ${bold('Q')} quit`);
  console.log('');
}

function showPairing(core: BevelCore) {
  const w = core.openPairing();
  const host = lanAddresses()[0] ?? '127.0.0.1';
  const uri = pairUri({ host, port: core.listenPort, code: w.code, name: core.identity.name, id: core.identity.id });
  console.log(`  ${bold('Pair a phone')}: in the Bevel app, tap ${bold('Scan pairing code')} and scan this.`);
  qrcode.generate(uri, { small: true }, (q) => console.log(q.replace(/^/gm, '  ')));
  console.log(`  Or tap ${bold('Enter code instead')}: address ${bold(host)}, code ${amber(bold(`${w.code.slice(0, 3)} ${w.code.slice(3)}`))}. Expires in 5 minutes.`);
  console.log(dim(`  Bigger code: open http://localhost:${core.listenPort} in a browser on this computer.\n`));
}

main().catch((err: unknown) => {
  console.error(red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
