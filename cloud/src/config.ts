import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isTestKey } from './billing.ts';

export const KEY_NAMES = { brave: 'BRAVE_KEY', openai: 'OPENAI_KEY', anthropic: 'ANTHROPIC_KEY' } as const;
export type KeyName = keyof typeof KEY_NAMES;

export interface CloudConfig {
  host: string;
  port: number;
  dataDir: string;
  keys: Partial<Record<KeyName, string>>;
  /** The most the cloud may spend in a month, in dollars, across every Bevel. */
  budget: { search: number; ai: number };
  /** Stripe, test mode only (docs/CLOUD.md). */
  stripe?: { key: string; price: string; url?: string } | null;
  /** Web pages that may send early-access sign-ups here (CORS). */
  signupOrigins?: string[];
  /** Only for tests: other addresses for the providers. */
  urls?: Partial<Record<KeyName, string>>;
}

const ROOT = resolve(import.meta.dirname, '..');
export const ENV_FILE = join(ROOT, '.env');

export function readEnvFile(file = ENV_FILE): Record<string, string> {
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

/** Saves one setting in .env, readable by this user only. */
export function writeEnv(name: string, value: string, file = ENV_FILE): void {
  const all = readEnvFile(file);
  if (value) all[name] = value;
  else delete all[name];
  writeFileSync(file, Object.entries(all).map(([k, v]) => `${k}=${v}\n`).join(''), { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function loadConfig(): CloudConfig {
  const e = { ...readEnvFile(), ...process.env } as Record<string, string | undefined>;
  const dollars = (v: string | undefined, d: number) => (v !== undefined && Number(v) >= 0 ? Number(v) : d);
  return {
    // This computer only. Opening it to the network needs HTTPS in front (docs/CLOUD.md).
    host: e.CLOUD_HOST ?? '127.0.0.1',
    port: Number(e.CLOUD_PORT ?? 7400),
    dataDir: resolve(ROOT, e.CLOUD_DATA ?? 'data'),
    keys: { brave: e.BRAVE_KEY || undefined, openai: e.OPENAI_KEY || undefined, anthropic: e.ANTHROPIC_KEY || undefined },
    // Search stays inside Brave's free credit by default.
    stripe: e.STRIPE_TEST_KEY && isTestKey(e.STRIPE_TEST_KEY) && e.STRIPE_PRICE ? { key: e.STRIPE_TEST_KEY, price: e.STRIPE_PRICE } : null,
    budget: { search: dollars(e.BUDGET_SEARCH, 4.5), ai: dollars(e.BUDGET_AI, 5) },
    // The website, and a local preview of it (python3 -m http.server 8080).
    signupOrigins: (e.SIGNUP_ORIGINS ?? 'https://bevelcomputer.com,https://www.bevelcomputer.com,http://localhost:8080,http://127.0.0.1:8080')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  };
}
