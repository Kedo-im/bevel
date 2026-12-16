import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { keyFromBase64, keyToBase64, newKey } from '../../../shared/secure.ts';

/**
 * This phone's unlock secret for one Bevel (docs/SECURITY.md). The Bevel keeps the library's
 * key wrapped with it, so the library opens only when this phone (or the recovery key) is
 * present. Kept in the Keychain / Keystore; never shown.
 */
const keyFor = (deviceId: string) => `bevel.unlock.${deviceId.replace(/[^A-Za-z0-9_.-]/g, '_')}`;

async function read(k: string): Promise<string | null> {
  try {
    return Platform.OS === 'web' ? (globalThis.localStorage?.getItem(k) ?? null) : await SecureStore.getItemAsync(k);
  } catch {
    return null;
  }
}

/** The secret for this Bevel, or null if this phone has never had one. */
export async function getUnlockSecret(deviceId: string): Promise<Uint8Array | null> {
  const v = await read(keyFor(deviceId));
  return v ? keyFromBase64(v) : null;
}

/** The secret for this Bevel, made now if there isn't one. */
export async function ensureUnlockSecret(deviceId: string): Promise<Uint8Array> {
  const existing = await getUnlockSecret(deviceId);
  if (existing) return existing;
  const secret = newKey();
  const v = keyToBase64(secret);
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(keyFor(deviceId), v);
  else await SecureStore.setItemAsync(keyFor(deviceId), v);
  return secret;
}

export async function clearUnlockSecret(deviceId: string): Promise<void> {
  if (Platform.OS === 'web') globalThis.localStorage?.removeItem(keyFor(deviceId));
  else await SecureStore.deleteItemAsync(keyFor(deviceId));
}
