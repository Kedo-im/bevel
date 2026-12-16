import { getRandomValues } from 'expo-crypto';

/**
 * The encrypted link's keys and nonces need a secure random source. React Native may not
 * provide crypto.getRandomValues; expo-crypto's comes from the operating system.
 * Imported first in the root layout, before anything pairs or seals.
 */
const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (typeof g.crypto?.getRandomValues !== 'function') {
  g.crypto = { ...(g.crypto ?? {}), getRandomValues: getRandomValues as unknown };
}
