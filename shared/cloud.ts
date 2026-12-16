/** What a Bevel and Bevel Cloud say to each other (docs/CLOUD.md). Types and one string builder, no dependencies. */
export type CloudPlan = 'included' | 'plus';
export type CloudKind = 'search' | 'ai';

export interface CloudAccount {
  plan: CloudPlan;
  /** For each kind: how many this month, and the most. */
  used: Record<CloudKind, number>;
  limit: Record<CloudKind, number>;
  /** Set up and within the cloud's own budget right now. */
  available: Record<CloudKind, boolean>;
  /** ISO date the month's counts start over. */
  resetsAt: string;
  billing: CloudBilling;
}

export interface CloudBilling {
  available: boolean;
  /** No real money moves. */
  test: boolean;
  price: { amount: number; currency: string; interval: string } | null;
  /** A payment page was opened and hasn't settled. */
  pending: boolean;
  subscribed: boolean;
  /** The last renewal failed; Plus ends soon unless the card is fixed. */
  pastDue: boolean;
  /** Cancelled: Plus stops then. */
  endsAt: string | null;
  renewsAt: string | null;
}

export interface CloudSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export type CloudErrorCode = 'bad_request' | 'unauthorized' | 'quota' | 'rate_limited' | 'unavailable' | 'not_available';

/** What a request's signature covers. */
export function cloudSigned(method: string, path: string, time: string, nonce: string, bodySha256Hex: string): string {
  return `bevel-cloud-v1\n${method}\n${path}\n${time}\n${nonce}\n${bodySha256Hex}`;
}

export const cloudEnrollSigned = (claim: string): string => `bevel-cloud-enroll-v1\n${claim}`;
