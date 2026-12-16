import { BevelClient, type SavedDevice } from './client.ts';
import { BevelError, HttpLink } from './link.ts';
import type { Hello } from './protocol.ts';

export interface Candidate {
  host: string;
  port: number;
}

const isPrivateV4 = (ip: string) => /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(ip);

/**
 * The addresses to look at: the 254 around this phone's own, nearest the Bevel's last one
 * first. Empty unless the phone is on a private IPv4 network (a home or office Wi-Fi).
 */
export function nearbyHosts(phoneIp: string, lastHost: string): string[] {
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(phoneIp) || !isPrivateV4(phoneIp)) return [];
  const base = phoneIp.slice(0, phoneIp.lastIndexOf('.'));
  const last = Number(lastHost.split('.').pop()) || 0;
  return Array.from({ length: 254 }, (_, i) => i + 1)
    .sort((a, b) => Math.abs(a - last) - Math.abs(b - last))
    .map((n) => `${base}.${n}`)
    .filter((h) => h !== phoneIp);
}

/**
 * Makes sure the saved Bevel is really at an address. Anything can copy a Bevel's id, so a
 * phone with a pairing key also needs a sealed answer, which only its own Bevel can give.
 */
export async function verifyAt(saved: SavedDevice, at: Candidate, timeoutMs = 4000): Promise<SavedDevice> {
  const link = new HttpLink('wifi', at.host, at.port, null);
  const hello = await link.request<Hello>('GET', '/v1/hello', undefined, { auth: false, timeoutMs });
  if (hello.id !== saved.id) throw new BevelError('pairing_invalid', `A different Bevel (${hello.name}) answers at that address.`);
  const next: SavedDevice = { ...saved, host: at.host, port: at.port };
  if (saved.key) await BevelClient.forDevice(next).device();
  return next;
}

export interface FindResult {
  saved: SavedDevice | null;
  /** Something with this Bevel's id answered, but couldn't or wouldn't prove it's ours. */
  issue: BevelError | null;
}

/** Looks for the saved Bevel among some addresses. Only for phones with a pairing key. */
export async function findDevice(saved: SavedDevice, candidates: Candidate[], opts: { concurrency?: number; timeoutMs?: number } = {}): Promise<FindResult> {
  const result: FindResult = { saved: null, issue: null };
  // Without a key there's no way to tell the real Bevel from a copy, and the token would go out in plain.
  if (!saved.key) return result;
  const { concurrency = 24, timeoutMs = 1500 } = opts;
  let i = 0;
  const worker = async () => {
    while (!result.saved && i < candidates.length) {
      const at = candidates[i++];
      try {
        const found = await verifyAt(saved, at, timeoutMs);
        result.saved ??= found;
      } catch (err) {
        if (err instanceof BevelError && (err.code === 'unauthorized' || err.code === 'clock')) result.issue = err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, worker));
  return result;
}
