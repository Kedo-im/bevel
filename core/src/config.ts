import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_PORT, type ProviderKind } from '../../shared/protocol.ts';
import type { ResearchConfig } from './research/search.ts';

const RESEARCH_DEFAULTS: ResearchConfig = { provider: 'wikipedia', language: 'en', braveKey: null, searxngUrl: null, allowPrivateHosts: false };

export interface CoreConfig {
  port: number;
  /** Network interface to listen on. 0.0.0.0 lets phones on the same Wi-Fi reach it. */
  host: string;
  dataDir: string;
  /** Shown in the app. Empty means "Bevel XXXX" from the device id. */
  deviceName: string;
  provider: ProviderKind;
  ollamaUrl: string;
  /** OpenAI-compatible server, such as LM Studio or llama.cpp's llama-server. */
  openaiUrl: string;
  openaiKey: string | null;
  chatModel: string;
  embedModel: string | null;
  /** A folder of newer packs, or an https URL to an update manifest. */
  updateSource: string | null;
  /** True on a test computer, false on Bevel hardware. */
  testMode: boolean;
  /** Publishers whose signed packs this Bevel installs (docs/UPDATES.md): { name, key } with an Ed25519 public key in base64. */
  trustedKeys: { name: string; key: string }[];
  /** Install unsigned updates. Defaults to testMode: a test computer can, a Bevel device can't. */
  allowUnsigned?: boolean;
  /** Deep research: which search service gets the (approved) searches. */
  research: ResearchConfig;
  /** Bevel Cloud (docs/CLOUD.md): its address, and the one-time code this Bevel joins with. */
  cloud?: { url: string; claim?: string | null } | null;
  /** Only for tests: other addresses for the services in delegate/catalog.ts. */
  serviceUrls?: Partial<Record<string, string>>;
  /** How many knowledge excerpts go to the model per question. */
  topK: number;
  /** How many earlier question/answer pairs go to the model. */
  historyTurns: number;
  /** Delay between words in demo mode, so streaming is visible. */
  mockDelayMs: number;
  /**
   * Browser origins allowed to call the API (the phone app itself needs none).
   * Defaults cover the Expo web preview during development.
   */
  corsOrigins: string[];
  logLevel: 'error' | 'warn' | 'info' | 'debug';
}

const PROVIDER_DEFAULTS: Record<ProviderKind, { chat: string; embed: string | null }> = {
  ollama: { chat: 'gemma3:4b', embed: 'nomic-embed-text' },
  openai: { chat: 'local-model', embed: null },
  mock: { chat: 'demo', embed: 'demo-embed' },
};

const BASE: Omit<CoreConfig, 'chatModel' | 'embedModel'> = {
  research: RESEARCH_DEFAULTS,
  port: DEFAULT_PORT,
  host: '0.0.0.0',
  dataDir: './data',
  deviceName: '',
  provider: 'ollama',
  ollamaUrl: 'http://127.0.0.1:11434',
  openaiUrl: 'http://127.0.0.1:1234/v1',
  openaiKey: null,
  updateSource: null,
  testMode: true,
  trustedKeys: [],
  topK: 5,
  historyTurns: 4,
  mockDelayMs: 18,
  corsOrigins: ['http://localhost:8081', 'http://127.0.0.1:8081', 'http://localhost:19006', 'app://bevel'],
  logLevel: 'warn',
};

export type ConfigOverrides = Partial<CoreConfig> & { configFile?: string };

function fromEnv(): Partial<CoreConfig> {
  const e = process.env;
  const out: Partial<CoreConfig> = {};
  if (e.BEVEL_PORT) out.port = Number(e.BEVEL_PORT);
  if (e.BEVEL_HOST) out.host = e.BEVEL_HOST;
  if (e.BEVEL_DATA_DIR) out.dataDir = e.BEVEL_DATA_DIR;
  if (e.BEVEL_DEVICE_NAME) out.deviceName = e.BEVEL_DEVICE_NAME;
  if (e.BEVEL_PROVIDER) out.provider = e.BEVEL_PROVIDER as ProviderKind;
  if (e.BEVEL_OLLAMA_URL) out.ollamaUrl = e.BEVEL_OLLAMA_URL;
  if (e.BEVEL_OPENAI_URL) out.openaiUrl = e.BEVEL_OPENAI_URL;
  if (e.BEVEL_OPENAI_KEY) out.openaiKey = e.BEVEL_OPENAI_KEY;
  if (e.BEVEL_CHAT_MODEL) out.chatModel = e.BEVEL_CHAT_MODEL;
  if (e.BEVEL_EMBED_MODEL !== undefined) out.embedModel = e.BEVEL_EMBED_MODEL === '' ? null : e.BEVEL_EMBED_MODEL;
  if (e.BEVEL_UPDATE_SOURCE) out.updateSource = e.BEVEL_UPDATE_SOURCE;
  if (e.BEVEL_TEST_MODE) out.testMode = e.BEVEL_TEST_MODE !== '0' && e.BEVEL_TEST_MODE !== 'false';
  // name:key pairs, comma-separated.
  if (e.BEVEL_TRUSTED_KEYS) {
    out.trustedKeys = e.BEVEL_TRUSTED_KEYS.split(',').map((pair) => {
      const i = pair.indexOf(':');
      return i > 0 ? { name: pair.slice(0, i).trim(), key: pair.slice(i + 1).trim() } : { name: 'Publisher', key: pair.trim() };
    });
  }
  if (e.BEVEL_BRAVE_KEY) out.research = { ...RESEARCH_DEFAULTS, ...out.research, provider: 'brave', braveKey: e.BEVEL_BRAVE_KEY };
  if (e.BEVEL_ALLOW_UNSIGNED) out.allowUnsigned = e.BEVEL_ALLOW_UNSIGNED !== '0' && e.BEVEL_ALLOW_UNSIGNED !== 'false';
  if (e.BEVEL_CORS_ORIGINS) out.corsOrigins = e.BEVEL_CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  if (e.BEVEL_LOG_LEVEL) out.logLevel = e.BEVEL_LOG_LEVEL as CoreConfig['logLevel'];
  return out;
}

function fromFile(path: string | undefined): Partial<CoreConfig> {
  const file = resolve(path ?? 'bevel.config.json');
  if (!existsSync(file)) {
    if (path) throw new Error(`Config file not found: ${file}`);
    return {};
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Partial<CoreConfig>;
  } catch (err) {
    throw new Error(`Can't read ${file}: ${(err as Error).message}`);
  }
}

/** Defaults < bevel.config.json < BEVEL_* environment variables < command-line flags. */
export function loadConfig(overrides: ConfigOverrides = {}): CoreConfig {
  const { configFile, ...flags } = overrides;
  const merged: Partial<CoreConfig> = { ...BASE, ...fromFile(configFile), ...fromEnv(), ...stripUndefined(flags) };
  const provider = merged.provider ?? 'ollama';
  if (!(provider in PROVIDER_DEFAULTS)) throw new Error(`Unknown provider "${provider}". Use ollama, openai or mock.`);
  const defaults = PROVIDER_DEFAULTS[provider];
  const cfg: CoreConfig = {
    ...(merged as Omit<CoreConfig, 'chatModel' | 'embedModel'>),
    provider,
    research: { ...RESEARCH_DEFAULTS, ...(merged.research ?? {}) },
    chatModel: merged.chatModel ?? defaults.chat,
    embedModel: merged.embedModel === undefined ? defaults.embed : merged.embedModel,
  };
  if (provider === 'mock') {
    cfg.chatModel = PROVIDER_DEFAULTS.mock.chat;
    cfg.embedModel = PROVIDER_DEFAULTS.mock.embed;
  }
  if (!Number.isInteger(cfg.port) || cfg.port < 0 || cfg.port > 65535) throw new Error(`Invalid port: ${cfg.port}`);
  cfg.dataDir = resolve(cfg.dataDir);
  return cfg;
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
