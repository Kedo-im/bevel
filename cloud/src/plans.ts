import type { CloudKind, CloudPlan } from '../../shared/cloud.ts';

/** Placeholders until the founder sets them (docs/CLOUD.md). */
export const PLANS: Record<CloudPlan, Record<CloudKind, number>> = {
  included: { search: 50, ai: 0 },
  plus: { search: 500, ai: 100 },
};
