import { DATA_CATEGORIES, DEFAULT_CATEGORY, type DataCategory, type PrivacyLevel } from '../../../shared/protocol.ts';

/** My Data's categories (docs/MYDATA.md). The privacy level comes from the category, never from the words in a note. */
const BY_ID = new Map(DATA_CATEGORIES.map((c) => [c.id, c]));

export function isCategory(v: unknown): v is DataCategory {
  return typeof v === 'string' && BY_ID.has(v as DataCategory);
}

export function privacyOf(category: DataCategory | null | undefined): PrivacyLevel {
  return BY_ID.get(category ?? DEFAULT_CATEGORY)?.privacy ?? 'normal';
}

/** Kept on the Bevel and never searched, answered from or sent: passwords. */
export const SECRET_CATEGORIES: readonly DataCategory[] = DATA_CATEGORIES.filter((c) => c.privacy === 'secret').map((c) => c.id);

/**
 * Categories the owner can put notes and files in today. Passwords wait for the password
 * manager (docs/MYDATA.md): it stores them apart, and Bevel signs in with them itself.
 */
export function canHold(category: DataCategory): boolean {
  return !SECRET_CATEGORIES.includes(category);
}
