import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { SavedDevice } from '../api/client.ts';

const KEY = 'bevel.device.v1';
const AI_AUTO_KEY = 'bevel.aiauto.v1';
const INSTALL_KEY = 'bevel.install.v1';

/** The pairing token is a secret, so it goes in the Keychain / Keystore (localStorage on web previews). */
export async function loadDevice(): Promise<SavedDevice | null> {
  try {
    const raw = Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) : await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as SavedDevice) : null;
  } catch {
    return null;
  }
}

export async function saveDevice(d: SavedDevice): Promise<void> {
  const raw = JSON.stringify(d);
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, raw);
  else await SecureStore.setItemAsync(KEY, raw);
}

export async function clearDevice(): Promise<void> {
  if (Platform.OS === 'web') globalThis.localStorage?.removeItem(KEY);
  else await SecureStore.deleteItemAsync(KEY);
}

/**
 * A random id for this install of the app, kept when a Bevel is forgotten (clearDevice
 * leaves it). The Bevel uses it to give this phone its conversations back when it pairs again.
 */
export async function installId(): Promise<string> {
  const read = () => (Platform.OS === 'web' ? globalThis.localStorage?.getItem(INSTALL_KEY) ?? null : SecureStore.getItemAsync(INSTALL_KEY));
  const write = (v: string) => (Platform.OS === 'web' ? globalThis.localStorage?.setItem(INSTALL_KEY, v) : SecureStore.setItemAsync(INSTALL_KEY, v));
  const existing = await read();
  if (existing) return existing;
  const id = Crypto.randomUUID().replace(/-/g, '');
  await write(id);
  return id;
}

/** Whether Bevel may use Advanced AI for requests that need it without asking each time. */
export async function aiAuto(): Promise<boolean> {
  try {
    return (Platform.OS === 'web' ? globalThis.localStorage?.getItem(AI_AUTO_KEY) : await SecureStore.getItemAsync(AI_AUTO_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function setAiAuto(on: boolean): Promise<void> {
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(AI_AUTO_KEY, on ? '1' : '0');
  else await SecureStore.setItemAsync(AI_AUTO_KEY, on ? '1' : '0');
}
