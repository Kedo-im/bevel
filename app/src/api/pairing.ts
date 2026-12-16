import type { SavedDevice } from './client.ts';
import { BevelError, HttpLink } from './link.ts';
import { API_VERSION, DEFAULT_PORT, PAIR_URI_PREFIX, type Hello, type PairFinishRequest, type PairResponse, type PairStartRequest, type PairStartResponse } from './protocol.ts';
import { directionKeys, keyToBase64, open, pairFinish, pairStart, seal, type Sealed } from '../../../shared/secure.ts';

export interface PairTarget {
  host: string;
  port: number;
  code: string;
  /** From the QR code: the device's name and id, to catch the wrong device early. */
  name?: string;
  id?: string;
}

/** Reads bevel://pair?h=…&p=…&c=…&n=…&id=… (written by Bevel Core). */
export function parsePairUri(text: string): PairTarget | null {
  const trimmed = text.trim();
  if (!trimmed.toLowerCase().startsWith(PAIR_URI_PREFIX)) return null;
  const query = trimmed.slice(trimmed.indexOf('?') + 1);
  const params: Record<string, string> = {};
  for (const part of query.split('&')) {
    const [k, v = ''] = part.split('=');
    if (k) params[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
  }
  const port = Number(params.p ?? DEFAULT_PORT);
  if (!params.h || !/^\d{6}$/.test(params.c ?? '') || !Number.isInteger(port)) return null;
  return { host: params.h, port, code: params.c, name: params.n, id: params.id };
}

export function isValidHost(host: string): boolean {
  const h = host.trim();
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(h) || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(h) || h.includes(':');
}

/**
 * Pairs with the encrypted link's PAKE (docs/SECURITY.md): the code is never sent. Both
 * sides prove they know it, and end with a key only they have; the token comes back sealed.
 * Pass the app's installId so pairing again brings this phone back.
 */
export async function pairWithDevice(t: PairTarget, phoneName: string, installId?: string): Promise<{ saved: SavedDevice; response: PairResponse }> {
  const link = new HttpLink('wifi', t.host.trim(), t.port, null);
  const hello = await link.request<Hello>('GET', '/v1/hello', undefined, { auth: false, timeoutMs: 5000 });
  if (t.id && hello.id !== t.id) throw new BevelError('pairing_invalid', `This code belongs to a different Bevel than the one at ${t.host}.`);
  if (hello.apiVersion !== API_VERSION) {
    throw new BevelError('bad_request', hello.apiVersion < API_VERSION ? 'This Bevel needs an update before it can pair with this app.' : 'This Bevel needs a newer version of the app.');
  }
  const start = pairStart(t.code, hello.id);
  const answer = await link.request<PairStartResponse>('POST', '/v1/pair/start', { sid: start.sid, share: start.share } satisfies PairStartRequest, { auth: false });
  let fin;
  try {
    fin = pairFinish(start.state, answer.share, answer.proof);
  } catch (err) {
    throw new BevelError('pairing_invalid', err instanceof Error ? err.message : "That code doesn't match.");
  }
  const { toDevice, toPhone } = directionKeys(fin.pairKey);
  const details = seal(toDevice, `bevel-pair-v1|${start.sid}`, { phoneName, ...(installId ? { installId } : {}) });
  const sealed = await link.request<Sealed>('POST', '/v1/pair/finish', { sid: start.sid, proof: fin.proof, details } satisfies PairFinishRequest, { auth: false });
  const response = open<PairResponse>(toPhone, `bevel-pair-v1|${start.sid}`, sealed);
  return {
    response,
    saved: {
      id: response.device.id,
      name: response.device.name,
      host: t.host.trim(),
      port: t.port,
      token: response.token,
      phoneId: response.phoneId,
      key: keyToBase64(fin.pairKey),
      link: 'wifi',
      pairedAt: new Date().toISOString(),
    },
  };
}
