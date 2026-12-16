import { randomUUID } from 'node:crypto';
import type { CloudBilling } from '../../shared/cloud.ts';
import type { Db, DeviceRow } from './db.ts';

/**
 * Stripe, in test mode only. The cloud asks Stripe what has been paid rather than believing
 * a notice or the phone, so only Stripe's own answer can grant Plus. It keeps Stripe's ids,
 * never a name, email or card: those are typed on Stripe's page.
 */

export const STRIPE_VERSION = '2026-11-18.endive';
/** Test keys only. Going live is a deliberate change here, with the steps in docs/CLOUD.md. */
export const isTestKey = (key: string): boolean => /^(sk|rk)_test_[A-Za-z0-9_]{8,}$/.test(key);

const CHECK_EVERY_MS = 10 * 60_000;
const PENDING_EVERY_MS = 2500;
/** A failed renewal keeps Plus this long, so a card problem isn't an instant cut-off. */
const GRACE_MS = 3 * 86_400_000;

export class BillingError extends Error {
  override name = 'BillingError';
  readonly code: 'not_available' | 'unavailable' | 'bad_request';

  constructor(code: BillingError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

interface Link {
  id: string;
  livemode: boolean;
  active: boolean;
  url: string;
}

interface Session {
  id: string;
  livemode: boolean;
  status: 'open' | 'complete' | 'expired';
  payment_status: string;
  payment_link: string | null;
  subscription: string | null;
  customer: string | null;
}

interface Subscription {
  id: string;
  livemode: boolean;
  status: string;
  cancel_at_period_end: boolean;
  cancel_at: number | null;
  items: { data: { current_period_start: number; current_period_end: number; price?: { id: string } }[] };
}

interface Price {
  id: string;
  livemode: boolean;
  active: boolean;
  unit_amount: number | null;
  currency: string;
  recurring: { interval: string } | null;
}

export class Stripe {
  private readonly key: string;
  private readonly base: string;

  constructor(key: string, base = 'https://api.stripe.com') {
    if (!isTestKey(key)) throw new Error('Only a Stripe test key (sk_test_ or rk_test_) is accepted.');
    this.key = key;
    this.base = base;
  }

  async call<T extends { livemode?: boolean }>(method: 'GET' | 'POST', path: string, params: Record<string, string> = {}, idempotency?: string): Promise<T> {
    let res: Response;
    let data: unknown;
    try {
      res = await fetch(`${this.base}/v1/${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.key}`,
          'stripe-version': STRIPE_VERSION,
          ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          ...(idempotency ? { 'idempotency-key': idempotency } : {}),
        },
        ...(method === 'POST' ? { body: new URLSearchParams(params).toString() } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      data = await res.json();
    } catch {
      throw new BillingError('unavailable', 'The payment service can’t be reached right now.');
    }
    if (!res.ok) {
      const e = (data as { error?: { type?: string; code?: string } }).error;
      // Stripe's message can quote what was sent: only its kind is kept.
      console.error(`stripe ${method} ${path.split('/')[0]}: ${res.status} ${e?.type ?? ''} ${e?.code ?? ''}`);
      throw new BillingError('unavailable', 'The payment service isn’t available right now.');
    }
    if ((data as { livemode?: boolean }).livemode) throw new BillingError('unavailable', 'The payment service isn’t available right now.');
    return data as T;
  }
}

const id = (v: string | null | undefined, prefix: string): string | null => (typeof v === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9_]+$`).test(v) ? v : null);
const stripeUrl = (u: string | null | undefined): string => {
  if (!u || !/^https:\/\/(buy|billing)\.stripe\.com\//.test(u)) throw new BillingError('unavailable', 'The payment page isn’t available right now.');
  return u;
};

export class Billing {
  private readonly stripe: Stripe;
  private readonly db: Db;
  private readonly priceId: string;
  private price: { at: number; value: Price } | null = null;
  private readonly busy = new Map<string, Promise<unknown>>();
  /** Devices whose owner opened the manage page: a change is likely, so Stripe is asked more often. */
  private readonly managing = new Map<string, number>();

  constructor(stripe: Stripe, db: Db, priceId: string) {
    this.stripe = stripe;
    this.db = db;
    this.priceId = priceId;
  }

  /** One thing at a time for each device, so two taps can't start two subscriptions. */
  private async alone<T>(device: string, fn: () => Promise<T>): Promise<T> {
    const before = this.busy.get(device) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(fn);
    this.busy.set(device, mine);
    try {
      return await mine;
    } finally {
      if (this.busy.get(device) === mine) this.busy.delete(device);
    }
  }

  /**
   * A payment link for this device alone, good for one payment. Stripe shows the confirmation
   * itself, so nothing on the owner's network has to be reachable from their browser.
   */
  checkout(device: DeviceRow): Promise<string> {
    return this.alone(device.id, async () => {
      await this.sync(device.id, true);
      const row = this.db.billing(device.id);
      if (row?.subscription && row.status && !ENDED.has(row.status)) throw new BillingError('bad_request', 'You already have Bevel Plus.');
      if (row?.session) {
        // Paid but not settled: another payment would charge twice.
        if ((await this.completed(row.session)).length) throw new BillingError('bad_request', 'Your payment is still being confirmed. Try again in a minute.');
        const open = await this.stripe.call<Link>('GET', `payment_links/${row.session}`);
        if (open.active) return stripeUrl(open.url);
      }
      const ref = randomUUID();
      const link = await this.stripe.call<Link>(
        'POST',
        'payment_links',
        {
          'line_items[0][price]': this.priceId,
          'line_items[0][quantity]': '1',
          'restrictions[completed_sessions][limit]': '1',
          'after_completion[type]': 'hosted_confirmation',
          'after_completion[hosted_confirmation][custom_message]': 'You have Bevel Plus. Close this page to go back to the Bevel app.',
        },
        ref,
      );
      const session = id(link.id, 'plink');
      const url = stripeUrl(link.url);
      if (!session) throw new BillingError('unavailable', 'The payment page isn’t available right now.');
      this.db.saveBilling(device.id, { ref, session });
      return url;
    });
  }

  /** Finished payments on a device's own link. */
  private async completed(link: string): Promise<Session[]> {
    const list = await this.stripe.call<{ data: Session[]; livemode?: boolean }>('GET', `checkout/sessions?payment_link=${link}&limit=100`);
    return list.data.filter((s) => s.status === 'complete' && s.payment_link === link && !s.livemode);
  }

  /** Stripe's own page to change the card or cancel. */
  async portal(device: DeviceRow): Promise<string> {
    const row = this.db.billing(device.id);
    if (!row?.customer) throw new BillingError('bad_request', 'There’s no subscription to manage.');
    this.managing.set(device.id, Date.now());
    return stripeUrl((await this.stripe.call<{ url: string; livemode?: boolean }>('POST', 'billing_portal/sessions', { customer: row.customer })).url);
  }

  /** Brings the device's plan up to date with Stripe. Quiet when Stripe can't be reached: the paid-until date stands. */
  refresh(device: string): Promise<void> {
    if (!this.db.billing(device)) return Promise.resolve();
    return this.alone(device, () => this.sync(device, false)).catch(() => {});
  }

  private async sync(device: string, force: boolean): Promise<void> {
    let row = this.db.billing(device);
    if (!row) return;
    const now = Date.now();
    if (row.session && (force || now - row.checkedAt > PENDING_EVERY_MS)) {
      const done = await this.completed(row.session);
      this.db.saveBilling(device, { checkedAt: now });
      // "complete" can still be waiting for the money.
      const paid = done.filter((s) => ['paid', 'no_payment_required'].includes(s.payment_status));
      // Should never happen; if it does, someone needs a refund.
      if (paid.length > 1) console.error(`billing: ${paid.length} payments on one link for ${device}. Refund the extra in Stripe.`);
      const subscription = id(paid[0]?.subscription, 'sub');
      const customer = id(paid[0]?.customer, 'cus');
      if (subscription && customer) {
        this.db.saveBilling(device, { session: null, subscription, customer, checkedAt: 0 });
        // Belt and braces: the link was already limited to one payment.
        await this.stripe.call<Link>('POST', `payment_links/${row.session}`, { active: 'false' }).catch(() => {});
      }
      row = this.db.billing(device);
    }
    if (!row?.subscription || (!force && now - row.checkedAt < (now - (this.managing.get(device) ?? 0) < 15 * 60_000 ? PENDING_EVERY_MS : CHECK_EVERY_MS))) return;
    const sub = await this.stripe.call<Subscription>('GET', `subscriptions/${row.subscription}`);
    const item = sub.items.data.find((i) => !i.price || i.price.id === this.priceId) ?? sub.items.data[0];
    const end = (item?.current_period_end ?? 0) * 1000;
    let until = 0;
    if (sub.status === 'active' || sub.status === 'trialing') until = Math.min(end + GRACE_MS, sub.cancel_at ? sub.cancel_at * 1000 : Infinity, sub.cancel_at_period_end ? end : Infinity);
    else if (sub.status === 'past_due') until = (item?.current_period_start ?? 0) * 1000 + GRACE_MS;
    const ends = sub.cancel_at ? sub.cancel_at * 1000 : sub.cancel_at_period_end ? end : 0;
    this.db.saveBilling(device, { checkedAt: now, status: sub.status, endsAt: ends ? new Date(ends).toISOString() : null, renewsAt: end ? new Date(end).toISOString() : null });
    this.db.setPlan(device, until > now ? 'plus' : 'included', until > now ? new Date(until).toISOString() : null);
  }

  async describe(device: string): Promise<CloudBilling> {
    const row = this.db.billing(device);
    const p = await this.priceNow().catch(() => null);
    return {
      available: !!p,
      test: true,
      price: p ? { amount: p.unit_amount ?? 0, currency: p.currency, interval: p.recurring?.interval ?? 'month' } : null,
      pending: !!row?.session,
      subscribed: !!row?.subscription && !!row.status && !ENDED.has(row.status),
      pastDue: row?.status === 'past_due',
      endsAt: row?.endsAt ?? null,
      renewsAt: row?.renewsAt ?? null,
    };
  }

  private async priceNow(): Promise<Price> {
    if (this.price && Date.now() - this.price.at < 3_600_000) return this.price.value;
    const value = await this.stripe.call<Price>('GET', `prices/${this.priceId}`);
    if (!value.active || value.unit_amount === null || !value.recurring) throw new BillingError('not_available', 'Bevel Plus isn’t available yet.');
    this.price = { at: Date.now(), value };
    return value;
  }
}

const ENDED = new Set(['canceled', 'incomplete_expired', 'unpaid']);

/** Makes the placeholder product and monthly price in Stripe's test mode. */
export async function createPlaceholderPrice(stripe: Stripe, cents: number): Promise<string> {
  const p = await stripe.call<Price>('POST', 'prices', { currency: 'usd', unit_amount: String(cents), 'recurring[interval]': 'month', 'product_data[name]': 'Bevel Plus (placeholder)' }, randomUUID());
  const price = id(p.id, 'price');
  if (!price) throw new BillingError('unavailable', 'Stripe sent back something unreadable.');
  return price;
}
