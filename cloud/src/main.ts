import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.ts';
import { Db } from './db.ts';
import { createCloud } from './server.ts';

const cfg = loadConfig();
mkdirSync(cfg.dataDir, { recursive: true, mode: 0o700 });
const db = new Db(join(cfg.dataDir, 'cloud.db'));
const app = await createCloud(cfg, db);
try {
  await app.listen({ host: cfg.host, port: cfg.port });
} catch (err) {
  console.error((err as { code?: string }).code === 'EADDRINUSE' ? `Port ${cfg.port} is already in use. Is Bevel Cloud already running?` : String(err));
  process.exit(1);
}
const on = (v: unknown) => (v ? 'ready' : 'no key yet');
console.log(`
  bevel cloud 0.1.0
  Address  http://${cfg.host}:${cfg.port}${cfg.host === '127.0.0.1' ? '  (this computer only)' : ''}
  Search   ${on(cfg.keys.brave)} · up to $${cfg.budget.search} a month
  AI       ${on(cfg.keys.openai || cfg.keys.anthropic)} · up to $${cfg.budget.ai} a month
  Billing  ${cfg.stripe ? 'Stripe test mode (no real money)' : 'not set up'}
  Stores counts only, never searches or questions. Ctrl+C to stop.
`);
let closing = false;
const stop = async () => {
  if (closing) return;
  closing = true;
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
