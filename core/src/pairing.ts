import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { PAIR_URI_PREFIX } from '../../shared/protocol.ts';

const WINDOW_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;

export type PairAttempt = 'ok' | 'closed' | 'invalid' | 'locked';

/**
 * The pairing window. On Bevel hardware it opens when the side button is held;
 * on a test computer, when you press P in the Bevel Core window.
 * One code, valid for 5 minutes, at most 5 wrong tries.
 */
export class Pairing {
  private window: { code: string; expiresAt: number; attempts: number } | null = null;

  open(durationMs = WINDOW_MS): { code: string; expiresAt: number } {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.window = { code, expiresAt: Date.now() + durationMs, attempts: 0 };
    return { code, expiresAt: this.window.expiresAt };
  }

  close(): void {
    this.window = null;
  }

  current(): { code: string; expiresAt: number } | null {
    if (this.window && Date.now() > this.window.expiresAt) this.window = null;
    return this.window ? { code: this.window.code, expiresAt: this.window.expiresAt } : null;
  }

  get isOpen(): boolean {
    return this.current() !== null;
  }

  /**
   * The PAKE never sees the code typed in, so every pairing attempt uses one of the
   * window's tries, whether or not the code turns out right. Returns the code to use.
   */
  useTry(): { code: string } | 'closed' | 'locked' {
    const w = this.current() ? this.window : null;
    if (!w) return 'closed';
    if (w.attempts >= MAX_ATTEMPTS) {
      this.window = null;
      return 'locked';
    }
    w.attempts += 1;
    return { code: w.code };
  }

  attempt(code: string): PairAttempt {
    const w = this.current() ? this.window : null;
    if (!w) return 'closed';
    const a = Buffer.from(String(code).trim().padEnd(6).slice(0, 6));
    const b = Buffer.from(w.code);
    if (timingSafeEqual(a, b)) {
      this.window = null; // one phone per window
      return 'ok';
    }
    w.attempts += 1;
    if (w.attempts >= MAX_ATTEMPTS) {
      this.window = null;
      return 'locked';
    }
    return 'invalid';
  }
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only token hashes are stored, so a copied database can't be used to impersonate a phone. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function pairUri(p: { host: string; port: number; code: string; name: string; id: string }): string {
  const q = new URLSearchParams({ h: p.host, p: String(p.port), c: p.code, n: p.name, id: p.id });
  return `${PAIR_URI_PREFIX}?${q.toString()}`;
}
