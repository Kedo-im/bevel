import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PairResponse, ServerStreamMessage } from '../../shared/protocol.ts';
import { loadConfig, type CoreConfig } from '../src/config.ts';
import { BevelCore } from '../src/core.ts';
import { createServer } from '../src/server.ts';
import { StreamCipher, directionKeys, open, openReply, pairFinish, pairStart, seal, sealRequest, sealStreamAuth } from '../../shared/secure.ts';

export const SAMPLE_PACK = resolve(import.meta.dirname, '../../sample-pack');
export const SAMPLE_UPDATES = resolve(import.meta.dirname, '../../sample-updates');

export interface TestCore {
  core: BevelCore;
  base: string;
  ws: string;
  dataDir: string;
  /** Stops it; `keepData` leaves the data folder for a restart. */
  close(keepData?: boolean): Promise<void>;
}

/** Starts Bevel Core in demo mode on a random port with its own temp data folder. */
/**
 * Starts Bevel Core in demo mode on a random port. Pass `reuse` (an earlier TestCore's
 * dataDir) to restart on the same data, as after a power cycle.
 */
export async function startCore(opts: Partial<CoreConfig> & { pack?: string | null; reuse?: string } = {}): Promise<TestCore> {
  const { pack = SAMPLE_PACK, reuse, ...overrides } = opts;
  const dataDir = reuse ?? mkdtempSync(join(tmpdir(), 'bevel-test-'));
  // An empty settings file, so a local core/bevel.config.json doesn't leak into tests.
  const configFile = join(dataDir, 'test.config.json');
  writeFileSync(configFile, '{}');
  const cfg = loadConfig({ provider: 'mock', port: 0, host: '127.0.0.1', mockDelayMs: 0, ...overrides, dataDir, configFile });
  const core = BevelCore.open(cfg);
  if (pack && !reuse) await core.installPack(pack);
  const app = await createServer(core);
  await app.listen({ port: 0, host: '127.0.0.1' });
  core.listenPort = (app.server.address() as AddressInfo).port;
  return {
    core,
    base: `http://127.0.0.1:${core.listenPort}`,
    ws: `ws://127.0.0.1:${core.listenPort}/v1/stream`,
    dataDir,
    async close(keepData = false) {
      await app.close();
      core.close();
      if (!keepData) rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Pairing keys by token, so api() and ask() seal everything the way the app does. */
const keys = new Map<string, { phoneId: string; key: Uint8Array }>();

/** Pairs like the app: the PAKE with the window's code (docs/SECURITY.md). */
export async function pairPhone(t: TestCore, phoneName = 'Test phone', installId?: string, codeOverride?: string): Promise<PairResponse & { key: Uint8Array }> {
  const { code } = t.core.openPairing();
  const post = async (path: string, body: unknown): Promise<any> => {
    const res = await fetch(`${t.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(`${path} failed: ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  const start = pairStart(codeOverride ?? code, t.core.identity.id);
  const answer = await post('/v1/pair/start', { sid: start.sid, share: start.share });
  const fin = pairFinish(start.state, answer.share, answer.proof);
  const { toDevice, toPhone } = directionKeys(fin.pairKey);
  const details = seal(toDevice, `bevel-pair-v1|${start.sid}`, { phoneName, ...(installId ? { installId } : {}) });
  const sealed = await post('/v1/pair/finish', { sid: start.sid, proof: fin.proof, details });
  const res = open<PairResponse>(toPhone, `bevel-pair-v1|${start.sid}`, sealed);
  keys.set(res.token, { phoneId: res.phoneId, key: fin.pairKey });
  return { ...res, key: fin.pairKey };
}

/**
 * Calls the API as a phone. A paired phone's calls go through the encrypted link, like the
 * app's; `{ plain: true }` sends them in the clear (to check that's refused).
 */
export function api(t: TestCore, token: string | null, opts: { plain?: boolean } = {}) {
  return async (method: string, path: string, body?: unknown): Promise<{ status: number; data: any }> => {
    const k = token ? keys.get(token) : undefined;
    if (k && token && !opts.plain) {
      const env = sealRequest(k.key, k.phoneId, { method: method as 'GET', path, body, token });
      const res = await fetch(`${t.base}/v1/secure`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(env) });
      const data = (await res.json()) as any;
      if (!res.ok) return { status: res.status, data };
      const reply = openReply(k.key, env, data);
      return { status: reply.status, data: reply.body };
    }
    const res = await fetch(`${t.base}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  };
}

/** Asks one question over the WebSocket and collects every message until done or error. */
export function ask(
  t: TestCore,
  token: string,
  text: string,
  opts: { conversationId?: string; cancelAfterTokens?: number } = {},
): Promise<ServerStreamMessage[]> {
  return new Promise((resolvePromise, reject) => {
    const socket = new WebSocket(t.ws);
    const got: ServerStreamMessage[] = [];
    let tokens = 0;
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`timed out; got ${got.map((m) => m.type).join(',')}`));
    }, 10_000);
    // A paired phone's stream is sealed, like the app's.
    const k = keys.get(token);
    let cipher: StreamCipher | null = null;
    const sendMsg = (m: unknown) => socket.send(JSON.stringify(cipher ? cipher.seal(m) : m));
    socket.onopen = () => {
      if (k) {
        const s = sealStreamAuth(k.key, k.phoneId, token);
        socket.send(JSON.stringify(s.frame));
        cipher = s.cipher;
      } else socket.send(JSON.stringify({ type: 'auth', token }));
    };
    socket.onmessage = (ev) => {
      const raw = JSON.parse(String(ev.data));
      // The Bevel may refuse in plain before the stream is sealed.
      const m = (cipher && !(raw as { type?: string }).type ? cipher.open(raw) : raw) as ServerStreamMessage;
      got.push(m);
      if (m.type === 'ready') sendMsg({ type: 'ask', requestId: 'r1', text, conversationId: opts.conversationId });
      if (m.type === 'token' && opts.cancelAfterTokens && ++tokens === opts.cancelAfterTokens) {
        sendMsg({ type: 'cancel', requestId: 'r1' });
      }
      if (m.type === 'done' || m.type === 'error') {
        clearTimeout(timer);
        socket.close();
        resolvePromise(got);
      }
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error('socket error'));
    };
  });
}
