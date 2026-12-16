import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Signed packs (docs/UPDATES.md). Whoever publishes packs keeps an Ed25519 private key;
 * each Bevel trusts that publisher's public key. A pack's signature covers every file in
 * it (names and SHA-256 hashes), so a changed, added or removed file breaks it.
 */
export const SIGNATURE_FILE = 'bevel-pack.sig';

export interface PackSignature {
  v: 1;
  alg: 'ed25519';
  /** The signer's public key: 32 bytes, base64. */
  key: string;
  /** SHA-256 over the file list, hex. */
  digest: string;
  signedAt: string;
  sig: string;
}

export interface TrustedKey {
  name: string;
  key: string;
}

/** A hash of every file under `dir` except the signature itself and hidden files. */
export function packDigest(dir: string): string {
  const lines = walk(dir)
    .map((abs) => relative(dir, abs).split('\\').join('/'))
    .filter((rel) => rel !== SIGNATURE_FILE)
    .sort()
    .map((rel) => `${rel}\t${createHash('sha256').update(readFileSync(join(dir, rel))).digest('hex')}\n`);
  return createHash('sha256').update(`bevel-pack-files-v1\n${lines.join('')}`).digest('hex');
}

const message = (digest: string) => Buffer.from(`bevel-pack-sig-v1\n${digest}`);

/** A new publisher key pair: keep `privateKey` (PEM) secret, give Bevels `publicKey`. */
export function generatePublisherKey(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicKey: rawPublicKey(publicKey) };
}

export function publicKeyOf(privateKeyPem: string): string {
  return rawPublicKey(createPublicKey(createPrivateKey(privateKeyPem)));
}

/** Signs a pack folder in place (writes bevel-pack.sig). */
export function signPack(dir: string, privateKeyPem: string): PackSignature {
  const key = createPrivateKey(privateKeyPem);
  const digest = packDigest(dir);
  const s: PackSignature = {
    v: 1,
    alg: 'ed25519',
    key: rawPublicKey(createPublicKey(key)),
    digest,
    signedAt: new Date().toISOString(),
    sig: sign(null, message(digest), key).toString('base64'),
  };
  writeFileSync(join(dir, SIGNATURE_FILE), `${JSON.stringify(s, null, 2)}\n`);
  return s;
}

export type Verification = { status: 'signed'; by: string } | { status: 'unsigned' } | { status: 'invalid'; reason: string };

/** Checks a pack folder's signature against the trusted keys. */
export function verifyPack(dir: string, trusted: TrustedKey[]): Verification {
  const file = join(dir, SIGNATURE_FILE);
  if (!existsSync(file)) return { status: 'unsigned' };
  let s: PackSignature;
  try {
    s = JSON.parse(readFileSync(file, 'utf8')) as PackSignature;
  } catch {
    return { status: 'invalid', reason: 'The signature file can’t be read.' };
  }
  if (s.v !== 1 || s.alg !== 'ed25519') return { status: 'invalid', reason: 'Unknown signature format.' };
  const who = trusted.find((t) => t.key === s.key);
  if (!who) return { status: 'invalid', reason: 'It’s signed by a publisher this Bevel doesn’t trust.' };
  const digest = packDigest(dir);
  if (digest !== s.digest) return { status: 'invalid', reason: 'Its files changed after it was signed.' };
  let ok = false;
  try {
    ok = verify(null, message(digest), publicKeyFromRaw(s.key), Buffer.from(s.sig, 'base64'));
  } catch {
    ok = false;
  }
  return ok ? { status: 'signed', by: who.name } : { status: 'invalid', reason: 'The signature doesn’t match.' };
}

function rawPublicKey(k: KeyObject): string {
  // The last 32 bytes of the SPKI encoding are the raw Ed25519 key.
  return (k.export({ type: 'spki', format: 'der' }) as Buffer).subarray(-32).toString('base64');
}

function publicKeyFromRaw(b64: string): KeyObject {
  const raw = Buffer.from(b64, 'base64');
  if (raw.length !== 32) throw new Error('Bad key.');
  const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]);
  return createPublicKey({ key: der, format: 'der', type: 'spki' });
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(abs));
    else out.push(abs);
  }
  return out;
}
