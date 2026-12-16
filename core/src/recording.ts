import { appendFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 5_000_000;
const MAX_DAYS = 7;

/**
 * For finding faults while Bevel is being built: what was asked and what Bevel did, in a plain file
 * on the test computer. Off unless the owner turns it on in the app, never on a real device, shown on
 * the home screen while on, off by itself after a week. Turning it off deletes the file.
 */
export class Recording {
  private readonly file: string;
  private readonly meta: { getMeta(k: string): string | null; setMeta(k: string, v: string): void };
  private readonly allowed: boolean;

  constructor(dataDir: string, meta: Recording['meta'], allowed: boolean) {
    this.file = join(dataDir, 'test-recording.jsonl');
    this.meta = meta;
    this.allowed = allowed;
  }

  get on(): boolean {
    if (!this.allowed) return false;
    const since = Date.parse(this.meta.getMeta('testRecording') ?? '');
    if (!since) return false;
    if (Date.now() - since < MAX_DAYS * 86_400_000) return true;
    this.set(false);
    return false;
  }

  set(on: boolean): void {
    if (on && !this.allowed) return;
    this.meta.setMeta('testRecording', on ? new Date().toISOString() : '');
    if (!on) rmSync(this.file, { force: true });
  }

  add(kind: string, what: Record<string, unknown>): void {
    try {
      if (!this.on || (existsSync(this.file) && statSync(this.file).size > MAX_BYTES)) return;
      appendFileSync(this.file, `${JSON.stringify({ at: new Date().toISOString(), kind, ...what })}\n`, { mode: 0o600 });
    } catch {
      // a recording must never break an answer
    }
  }
}
