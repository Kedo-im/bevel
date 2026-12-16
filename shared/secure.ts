/**
 * Bevel's encrypted link (docs/SECURITY.md). Plain TypeScript with audited pure-JS
 * primitives (@noble), so the same code runs in Bevel Core (Node) and in the app
 * (Hermes, Expo Go): no native modules, no TLS certificates.
 *
 * 1. Pairing: a CPace-style PAKE keyed by the 6-digit code. Both sides end with a
 *    32-byte key; the code never crosses the network, and someone who records the
 *    exchange can't test codes offline. Each attempt tests one guess (5 per window).
 * 2. After pairing: every HTTP request, response and stream message is sealed with
 *    XChaCha20-Poly1305 under keys derived from that pairing key, one per direction.
 *
 * This composes standard primitives but is our own protocol: get it reviewed before
 * Bevel ships to customers.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ristretto255, ristretto255_hasher, x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, randomBytes } from '@noble/hashes/utils.js';

const Point = ristretto255.Point;
type RPoint = InstanceType<typeof Point>;
const DSI = 'BevelCPace-ristretto255-v1';

// ---- encoding

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_INDEX[B64.charCodeAt(i)] = i;

export function toBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += `${B64[n >> 18]}${B64[(n >> 12) & 63]}==`;
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += `${B64[n >> 18]}${B64[(n >> 12) & 63]}${B64[(n >> 6) & 63]}=`;
  }
  return out;
}

export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[\s=]+/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_INDEX[clean.charCodeAt(i)];
    const b = B64_INDEX[clean.charCodeAt(i + 1)];
    const c = i + 2 < clean.length ? B64_INDEX[clean.charCodeAt(i + 2)] : 0;
    const d = i + 3 < clean.length ? B64_INDEX[clean.charCodeAt(i + 3)] : 0;
    if (a < 0 || b < 0 || c < 0 || d < 0) throw new SecureError('Bad base64.');
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    out[o++] = n >> 16;
    if (i + 2 < clean.length) out[o++] = (n >> 8) & 255;
    if (i + 3 < clean.length) out[o++] = n & 255;
  }
  return out.subarray(0, o);
}

/**
 * UTF-8 by hand: React Native's engine doesn't promise TextEncoder/TextDecoder, and a
 * missing global would only show up on a phone.
 */
export function utf8ToBytes(str: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

export function bytesToUtf8(b: Uint8Array): string {
  let out = '';
  let chunk: number[] = [];
  const flush = () => {
    out += String.fromCharCode(...chunk);
    chunk = [];
  };
  for (let i = 0; i < b.length; ) {
    const x = b[i++];
    let c: number;
    if (x < 0x80) c = x;
    else if (x < 0xe0) c = ((x & 31) << 6) | (b[i++] & 63);
    else if (x < 0xf0) c = ((x & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    else c = ((x & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    if (c >= 0x10000) {
      c -= 0x10000;
      chunk.push(0xd800 + (c >> 10), 0xdc00 + (c & 1023));
    } else chunk.push(c);
    if (chunk.length > 8000) flush();
  }
  flush();
  return out;
}

/** Length-prefixed concatenation, so fields can't run into each other. */
function lv(...parts: (Uint8Array | string)[]): Uint8Array {
  return concatBytes(
    ...parts.flatMap((p) => {
      const b = typeof p === 'string' ? utf8ToBytes(p) : p;
      const len = new Uint8Array(4);
      new DataView(len.buffer).setUint32(0, b.length);
      return [len, b];
    }),
  );
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export class SecureError extends Error {
  override name = 'SecureError';
}

// ---- pairing (CPace-style PAKE over ristretto255)

function generator(code: string, deviceId: string, sid: Uint8Array): RPoint {
  return ristretto255_hasher.hashToCurve(lv(DSI, code, deviceId, sid), { DST: `${DSI}-generator` }) as RPoint;
}

function randomScalar(): bigint {
  // 64 random bytes reduced mod the group order: uniform enough for any practical purpose.
  return Point.Fn.create(BigInt(`0x${bytesToHex(randomBytes(64))}`)) || 1n;
}

function decodePoint(b64: string): RPoint {
  let p: RPoint;
  try {
    p = Point.fromBytes(fromBase64(b64));
  } catch {
    throw new SecureError('Invalid pairing message.');
  }
  if (p.equals(Point.ZERO)) throw new SecureError('Invalid pairing message.');
  return p;
}

interface PairKeys {
  confirmPhone: Uint8Array;
  confirmDevice: Uint8Array;
  /** The long-term key for this phone and this Bevel. */
  pairKey: Uint8Array;
  transcript: Uint8Array;
}

function derive(shared: RPoint, sid: Uint8Array, ya: Uint8Array, yb: Uint8Array, deviceId: string): PairKeys {
  if (shared.equals(Point.ZERO)) throw new SecureError('Invalid pairing message.');
  const transcript = lv(DSI, sid, ya, yb, deviceId);
  const isk = sha512(lv(`${DSI}-isk`, transcript, shared.toBytes()));
  const okm = hkdf(sha256, isk, sid, utf8ToBytes(`${DSI}-keys`), 96);
  return { confirmPhone: okm.slice(0, 32), confirmDevice: okm.slice(32, 64), pairKey: okm.slice(64, 96), transcript };
}

const tag = (key: Uint8Array, who: string, transcript: Uint8Array) => hmac(sha256, key, lv(who, transcript));

/** Phone, step 1: a fresh session id and share for this code. Keep the state for step 2. */
export function pairStart(code: string, deviceId: string): { sid: string; share: string; state: { sid: Uint8Array; scalar: bigint; ya: Uint8Array; code: string; deviceId: string } } {
  const sid = randomBytes(16);
  const scalar = randomScalar();
  const ya = generator(code, deviceId, sid).multiply(scalar).toBytes();
  return { sid: toBase64(sid), share: toBase64(ya), state: { sid, scalar, ya, code, deviceId } };
}

/**
 * Bevel: answers the phone's share. Returns its own share and proof, and the keys to
 * keep until the phone proves it too (step 3).
 */
export function pairRespond(code: string, deviceId: string, sidB64: string, phoneShareB64: string): { share: string; proof: string; keys: PairKeys } {
  const sid = fromBase64(sidB64);
  if (sid.length !== 16) throw new SecureError('Invalid pairing message.');
  const ya = decodePoint(phoneShareB64);
  const scalar = randomScalar();
  const yb = generator(code, deviceId, sid).multiply(scalar);
  const keys = derive(ya.multiply(scalar), sid, ya.toBytes(), yb.toBytes(), deviceId);
  return { share: toBase64(yb.toBytes()), proof: toBase64(tag(keys.confirmDevice, 'device', keys.transcript)), keys };
}

/**
 * Phone, step 2: checks the Bevel's proof. A wrong code (or someone in the middle) fails
 * here. Returns the phone's proof and the pairing key.
 */
export function pairFinish(state: ReturnType<typeof pairStart>['state'], deviceShareB64: string, deviceProofB64: string): { proof: string; pairKey: Uint8Array } {
  const yb = decodePoint(deviceShareB64);
  const keys = derive(yb.multiply(state.scalar), state.sid, state.ya, yb.toBytes(), state.deviceId);
  if (!equalBytes(tag(keys.confirmDevice, 'device', keys.transcript), fromBase64(deviceProofB64))) {
    throw new SecureError("That code doesn't match. Check it and try again.");
  }
  return { proof: toBase64(tag(keys.confirmPhone, 'phone', keys.transcript)), pairKey: keys.pairKey };
}

/** Bevel, step 3: checks the phone's proof. */
export function pairVerify(keys: PairKeys, phoneProofB64: string): boolean {
  return equalBytes(tag(keys.confirmPhone, 'phone', keys.transcript), fromBase64(phoneProofB64));
}

// ---- sealing messages

export interface Sealed {
  n: string;
  c: string;
}

/** One key per direction, so a message can't be reflected back as if from the other side. */
export function directionKeys(pairKey: Uint8Array): { toDevice: Uint8Array; toPhone: Uint8Array } {
  const okm = hkdf(sha256, pairKey, undefined, utf8ToBytes('bevel-link-v1-directions'), 64);
  return { toDevice: okm.slice(0, 32), toPhone: okm.slice(32, 64) };
}

export function seal(key: Uint8Array, aad: string, value: unknown): Sealed {
  const nonce = randomBytes(24);
  const c = xchacha20poly1305(key, nonce, utf8ToBytes(aad)).encrypt(utf8ToBytes(JSON.stringify(value)));
  return { n: toBase64(nonce), c: toBase64(c) };
}

export function open<T>(key: Uint8Array, aad: string, sealed: Partial<Sealed>): T {
  if (typeof sealed.n !== 'string' || typeof sealed.c !== 'string') throw new SecureError('Not an encrypted message.');
  const nonce = fromBase64(sealed.n);
  if (nonce.length !== 24) throw new SecureError('Not an encrypted message.');
  let plain: Uint8Array;
  try {
    plain = xchacha20poly1305(key, nonce, utf8ToBytes(aad)).decrypt(fromBase64(sealed.c));
  } catch {
    throw new SecureError('This message wasn’t sealed with this phone’s key.');
  }
  return JSON.parse(bytesToUtf8(plain)) as T;
}

export const keyToBase64 = toBase64;
export const keyFromBase64 = (s: string): Uint8Array => {
  const k = fromBase64(s);
  if (k.length !== 32) throw new SecureError('Invalid key.');
  return k;
};

/** Requests older than this, or from too far in the future, are refused (replays). */
export const MAX_SKEW_MS = 2 * 60_000;

/** A random id, for stream sessions. */
export const randomId = (): string => toBase64(randomBytes(16));

// ---- HTTP: one sealed request, one sealed reply

export interface SecureEnvelope extends Sealed {
  v: 1;
  /** The phone's id, so the Bevel knows which key to use. */
  kid: string;
}

export interface SecureRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  token: string;
  ts: number;
}

export interface SecureReply {
  status: number;
  body: unknown;
}

const httpAad = (kid: string) => `bevel-http-v1|${kid}`;
const replyAad = (kid: string, requestNonce: string) => `bevel-http-v1|${kid}|reply|${requestNonce}`;

/** Phone: seals a request for POST /v1/secure. */
export function sealRequest(pairKey: Uint8Array, kid: string, req: Omit<SecureRequest, 'ts'>): SecureEnvelope {
  const { toDevice } = directionKeys(pairKey);
  return { v: 1, kid, ...seal(toDevice, httpAad(kid), { ...req, ts: Date.now() } satisfies SecureRequest) };
}

/** Bevel: opens a request. Checking the time and the nonce (replays) is the caller's job. */
export function openRequest(pairKey: Uint8Array, env: SecureEnvelope): SecureRequest {
  const { toDevice } = directionKeys(pairKey);
  return open<SecureRequest>(toDevice, httpAad(env.kid), env);
}

/** Bevel: seals the reply, bound to the request it answers. */
export function sealReply(pairKey: Uint8Array, env: SecureEnvelope, reply: SecureReply): Sealed {
  const { toPhone } = directionKeys(pairKey);
  return seal(toPhone, replyAad(env.kid, env.n), reply);
}

/** Phone: opens the reply to its own request. */
export function openReply(pairKey: Uint8Array, env: SecureEnvelope, sealed: Partial<Sealed>): SecureReply {
  const { toPhone } = directionKeys(pairKey);
  return open<SecureReply>(toPhone, replyAad(env.kid, env.n), sealed);
}

// ---- the stream: a sealed first frame, then numbered frames each way

export interface StreamAuth {
  type: 'auth';
  token: string;
  ts: number;
  /** A random id for this connection, mixed into every frame. */
  cid: string;
}

const streamAuthAad = (kid: string) => `bevel-ws-v1|${kid}|auth`;

/** Phone: the first frame of a stream. Returns the frame and the cipher for the rest. */
export function sealStreamAuth(pairKey: Uint8Array, kid: string, token: string): { frame: { type: 'secure'; kid: string } & Sealed; cipher: StreamCipher } {
  const cid = randomId();
  const { toDevice } = directionKeys(pairKey);
  const sealed = seal(toDevice, streamAuthAad(kid), { type: 'auth', token, ts: Date.now(), cid } satisfies StreamAuth);
  return { frame: { type: 'secure', kid, ...sealed }, cipher: new StreamCipher(pairKey, cid, 'phone') };
}

/** Bevel: opens the first frame. Checking the time and the nonce is the caller's job. */
export function openStreamAuth(pairKey: Uint8Array, kid: string, sealed: Partial<Sealed>): StreamAuth {
  const { toDevice } = directionKeys(pairKey);
  const auth = open<StreamAuth>(toDevice, streamAuthAad(kid), sealed);
  if (auth?.type !== 'auth' || typeof auth.cid !== 'string' || typeof auth.token !== 'string') throw new SecureError('Not a stream start.');
  return auth;
}

/**
 * Seals and opens the frames of one stream. Each direction counts its frames, and a frame
 * opens only with the next number, so frames can't be replayed, dropped or reordered.
 */
export class StreamCipher {
  private readonly sendKey: Uint8Array;
  private readonly receiveKey: Uint8Array;
  private readonly sendDir: string;
  private readonly receiveDir: string;
  private readonly cid: string;
  private sent = 0;
  private received = 0;

  constructor(pairKey: Uint8Array, cid: string, side: 'phone' | 'device') {
    const k = directionKeys(pairKey);
    this.cid = cid;
    this.sendKey = side === 'phone' ? k.toDevice : k.toPhone;
    this.receiveKey = side === 'phone' ? k.toPhone : k.toDevice;
    this.sendDir = side === 'phone' ? 'c2s' : 's2c';
    this.receiveDir = side === 'phone' ? 's2c' : 'c2s';
  }

  seal(msg: unknown): Sealed {
    return seal(this.sendKey, `bevel-ws-v1|${this.cid}|${this.sendDir}|${this.sent++}`, msg);
  }

  open<T>(sealed: Partial<Sealed>): T {
    const msg = open<T>(this.receiveKey, `bevel-ws-v1|${this.cid}|${this.receiveDir}|${this.received}`, sealed);
    this.received++;
    return msg;
  }
}

// ---- encryption at rest: the vault (docs/SECURITY.md)

/** Seals raw bytes (a database snapshot, a file): nonce followed by ciphertext. */
export function sealBytes(key: Uint8Array, aad: string, data: Uint8Array): Uint8Array {
  const nonce = randomBytes(24);
  return concatBytes(nonce, xchacha20poly1305(key, nonce, utf8ToBytes(aad)).encrypt(data));
}

export function openBytes(key: Uint8Array, aad: string, sealed: Uint8Array): Uint8Array {
  if (sealed.length < 40) throw new SecureError('Not an encrypted file.');
  try {
    return xchacha20poly1305(key, sealed.subarray(0, 24), utf8ToBytes(aad)).decrypt(sealed.subarray(24));
  } catch {
    throw new SecureError('This file can’t be opened with this key.');
  }
}

/** A fresh 32-byte key (the library's data key, a phone's unlock secret). */
export const newKey = (): Uint8Array => randomBytes(32);

/** The key that wraps the data key for one phone, from that phone's unlock secret. */
export function phoneWrapKey(unlockSecret: Uint8Array, phoneId: string): Uint8Array {
  return hkdf(sha256, unlockSecret, undefined, utf8ToBytes(`bevel-vault-v1|phone|${phoneId}`), 32);
}

/** The key that wraps the data key for the recovery key. */
export function recoveryWrapKey(recovery: Uint8Array): Uint8Array {
  return hkdf(sha256, recovery, undefined, utf8ToBytes('bevel-vault-v1|recovery'), 32);
}

// Recovery keys: 20 random bytes (160 bits) in Crockford base32, in groups of four.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newRecoveryKey(): { text: string; bytes: Uint8Array } {
  const bytes = randomBytes(20);
  return { text: formatRecoveryKey(bytes), bytes };
}

export function formatRecoveryKey(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

/** Reads a recovery key as typed: any case, with or without dashes, O for 0 and I or L for 1. */
export function parseRecoveryKey(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== 32) throw new SecureError('A recovery key has 32 letters and numbers.');
  const out = new Uint8Array(20);
  let bits = 0;
  let value = 0;
  let o = 0;
  for (const ch of clean) {
    const v = CROCKFORD.indexOf(ch);
    if (v < 0) throw new SecureError(`“${ch}” isn’t in a recovery key.`);
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out[o++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  return out;
}

/**
 * Secrets sent to unlock the vault travel sealed to a key the Bevel makes fresh each time
 * it starts and keeps only in memory. Someone who records the traffic and later steals the
 * Bevel (with its pairing keys) still can't read them.
 */
export function newExchange(): { publicKey: string; secretKey: Uint8Array } {
  const secretKey = x25519.utils.randomSecretKey();
  return { publicKey: toBase64(x25519.getPublicKey(secretKey)), secretKey };
}

export interface ExchangeSealed extends Sealed {
  epk: string;
}

function exchangeKey(shared: Uint8Array, epk: Uint8Array, pk: Uint8Array): Uint8Array {
  return hkdf(sha256, shared, concatBytes(epk, pk), utf8ToBytes('bevel-vault-v1|exchange'), 32);
}

/** Phone: seals a secret to the Bevel's per-start exchange key. */
export function sealToExchange(publicKeyB64: string, aad: string, value: unknown): ExchangeSealed {
  const pk = fromBase64(publicKeyB64);
  const esk = x25519.utils.randomSecretKey();
  const epk = x25519.getPublicKey(esk);
  const key = exchangeKey(x25519.getSharedSecret(esk, pk), epk, pk);
  return { epk: toBase64(epk), ...seal(key, aad, value) };
}

/** Bevel: opens a secret sealed to its exchange key. */
export function openFromExchange<T>(ex: { publicKey: string; secretKey: Uint8Array }, aad: string, msg: Partial<ExchangeSealed>): T {
  if (typeof msg.epk !== 'string') throw new SecureError('Not a sealed secret.');
  const epk = fromBase64(msg.epk);
  let shared: Uint8Array;
  try {
    shared = x25519.getSharedSecret(ex.secretKey, epk);
  } catch {
    throw new SecureError('Not a sealed secret.');
  }
  return open<T>(exchangeKey(shared, epk, fromBase64(ex.publicKey)), aad, msg);
}
