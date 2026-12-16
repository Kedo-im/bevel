import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { CloudKind, CloudPlan } from '../../shared/cloud.ts';

export interface DeviceRow {
  id: string;
  publicKey: string;
  plan: CloudPlan;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const monthOf = (d = new Date()): string => d.toISOString().slice(0, 7);

/**
 * Devices, plans and counts. There is deliberately no place to put a search or a question.
 * Early-access sign-ups from the website are kept apart and never linked to a device.
 */
export class Db {
  readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, public_key TEXT NOT NULL UNIQUE, plan TEXT NOT NULL DEFAULT 'included',
        plan_until TEXT, created_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS claims (hash TEXT PRIMARY KEY, created_at TEXT NOT NULL, used_at TEXT);
      CREATE TABLE IF NOT EXISTS usage (device TEXT NOT NULL, month TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (device, month, kind));
      CREATE TABLE IF NOT EXISTS billing (
        device TEXT PRIMARY KEY, ref TEXT, session TEXT, subscription TEXT, customer TEXT,
        status TEXT, ends_at TEXT, renews_at TEXT, checked_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS spend (month TEXT NOT NULL, kind TEXT NOT NULL, micros INTEGER NOT NULL, PRIMARY KEY (month, kind));
      CREATE TABLE IF NOT EXISTS signups (email TEXT PRIMARY KEY, name TEXT NOT NULL, country TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    `);
  }

  close(): void {
    this.db.close();
  }

  // ---- joining

  newClaim(): string {
    const claim = `BVLC-${randomBytes(15).toString('base64url')}`;
    this.db.prepare('INSERT INTO claims (hash, created_at) VALUES (?, ?)').run(sha(claim), new Date().toISOString());
    return claim;
  }

  /** Uses up a claim and adds the device, together. Null when the claim isn't good or the device was revoked. */
  enroll(claim: string, publicKey: string): DeviceRow | null {
    const id = `bd_${sha(publicKey).slice(0, 24)}`;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const at = new Date().toISOString();
      const ok = Number(this.db.prepare('UPDATE claims SET used_at = ? WHERE hash = ? AND used_at IS NULL').run(at, sha(claim)).changes) === 1;
      if (ok) this.db.prepare('INSERT OR IGNORE INTO devices (id, public_key, created_at) VALUES (?, ?, ?)').run(id, publicKey, at);
      this.db.exec('COMMIT');
      return ok ? this.device(id) : null;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  device(id: string): DeviceRow | null {
    const r = this.db.prepare('SELECT id, public_key AS publicKey, plan, plan_until AS until FROM devices WHERE id = ? AND revoked = 0').get(id) as (DeviceRow & { until: string | null }) | undefined;
    if (!r) return null;
    const plan: CloudPlan = r.plan === 'plus' && (!r.until || r.until > new Date().toISOString()) ? 'plus' : 'included';
    return { id: r.id, publicKey: r.publicKey, plan };
  }

  setPlan(id: string, plan: CloudPlan, until: string | null): boolean {
    return Number(this.db.prepare('UPDATE devices SET plan = ?, plan_until = ? WHERE id = ?').run(plan, until, id).changes) === 1;
  }

  revoke(id: string): boolean {
    return Number(this.db.prepare('UPDATE devices SET revoked = 1 WHERE id = ?').run(id).changes) === 1;
  }

  // ---- billing: Stripe's ids only

  billing(device: string): BillingRow | null {
    return (
      (this.db
        .prepare('SELECT ref, session, subscription, customer, status, ends_at AS endsAt, renews_at AS renewsAt, checked_at AS checkedAt FROM billing WHERE device = ?')
        .get(device) as BillingRow | undefined) ?? null
    );
  }

  saveBilling(device: string, change: Partial<BillingRow>): void {
    const r: BillingRow = { ref: null, session: null, subscription: null, customer: null, status: null, endsAt: null, renewsAt: null, checkedAt: 0, ...this.billing(device), ...change };
    this.db
      .prepare('INSERT OR REPLACE INTO billing (device, ref, session, subscription, customer, status, ends_at, renews_at, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(device, r.ref, r.session, r.subscription, r.customer, r.status, r.endsAt, r.renewsAt, r.checkedAt);
  }

  // ---- counts

  used(device: string, kind: CloudKind | 'needs'): number {
    const r = this.db.prepare('SELECT count FROM usage WHERE device = ? AND month = ? AND kind = ?').get(device, monthOf(), kind) as { count: number } | undefined;
    return Number(r?.count ?? 0);
  }

  spentMicros(kind: CloudKind | 'needs'): number {
    const r = this.db.prepare('SELECT micros FROM spend WHERE month = ? AND kind = ?').get(monthOf(), kind) as { micros: number } | undefined;
    return Number(r?.micros ?? 0);
  }

  /**
   * Takes one use and its estimated cost before anything is bought, so requests arriving
   * together can't pass a limit. Returns why not, or how to settle it.
   */
  reserve(device: string, kind: CloudKind | 'needs', limit: number, estimate: number, budget: number): 'quota' | 'budget' | Reservation {
    const month = monthOf();
    const micros = Math.ceil(estimate * 1e6);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const why = this.used(device, kind) >= limit ? 'quota' : this.spentMicros(kind) + micros > budget * 1e6 ? 'budget' : null;
      if (!why) {
        this.addUse(device, month, kind, 1);
        this.addSpend(month, kind, micros);
      }
      this.db.exec('COMMIT');
      if (why) return why;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return {
      done: (cost) => this.addSpend(month, kind, Math.ceil(cost * 1e6) - micros),
      // Nothing was delivered, so it doesn't count for the owner. The cost stays: it may have been charged.
      failed: (charged) => {
        this.addUse(device, month, kind, -1);
        if (!charged) this.addSpend(month, kind, -micros);
      },
    };
  }

  private addUse(device: string, month: string, kind: string, n: number): void {
    this.db.prepare('INSERT INTO usage (device, month, kind, count) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET count = MAX(0, count + excluded.count)').run(device, month, kind, n);
  }

  private addSpend(month: string, kind: string, micros: number): void {
    this.db.prepare('INSERT INTO spend (month, kind, micros) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET micros = MAX(0, micros + excluded.micros)').run(month, kind, micros);
  }

  // ---- early access (the website)

  /** Signing up again with the same email keeps the first date and updates the rest. */
  addSignup(email: string, name: string, country: string): void {
    const at = new Date().toISOString();
    this.db
      .prepare('INSERT INTO signups (email, name, country, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (email) DO UPDATE SET name = excluded.name, country = excluded.country, updated_at = excluded.updated_at')
      .run(email, name, country, at, at);
  }

  signups(): SignupRow[] {
    return this.db.prepare('SELECT email, name, country, created_at AS created FROM signups ORDER BY created_at').all() as never;
  }

  deleteSignup(email: string): boolean {
    return Number(this.db.prepare('DELETE FROM signups WHERE email = ?').run(email.trim().toLowerCase()).changes) === 1;
  }

  summary(): { id: string; plan: string; until: string | null; created: string; revoked: number; search: number; ai: number }[] {
    return this.db
      .prepare(
        `SELECT d.id, d.plan, d.plan_until AS until, d.created_at AS created, d.revoked,
          COALESCE((SELECT count FROM usage WHERE device = d.id AND month = ?1 AND kind = 'search'), 0) AS search,
          COALESCE((SELECT count FROM usage WHERE device = d.id AND month = ?1 AND kind = 'ai'), 0) AS ai
         FROM devices d ORDER BY d.created_at`,
      )
      .all(monthOf()) as never;
  }
}

export interface SignupRow {
  email: string;
  name: string;
  country: string;
  created: string;
}

export interface BillingRow {
  ref: string | null;
  session: string | null;
  subscription: string | null;
  customer: string | null;
  status: string | null;
  endsAt: string | null;
  renewsAt: string | null;
  checkedAt: number;
}

export interface Reservation {
  done(cost: number): void;
  failed(charged: boolean): void;
}
