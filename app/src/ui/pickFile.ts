import * as DocumentPicker from 'expo-document-picker';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { UPLOAD_MAX_BYTES } from '../api/protocol';

export interface PickedFile {
  name: string;
  /** The file's contents, base64-encoded for the upload. */
  data: string;
  size: number;
}

/**
 * Lets the owner choose a document and reads it for upload. Returns null if they cancel.
 * Bevel Core decides whether it can read the format, and says so if not.
 */
export async function pickDocument(): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets.length) return null;
  const a = res.assets[0];
  if (a.size && a.size > UPLOAD_MAX_BYTES) throw new Error('That file is too big. Bevel takes files up to 15 MB.');
  const data = await readBase64(a.uri, a.file);
  return { name: a.name, data, size: a.size ?? Math.floor((data.length * 3) / 4) };
}

/**
 * Reads a picked file as base64. React Native's fetch can read the picker's copy on every
 * platform. expo-file-system's newer File API refuses it in Expo Go on Android ("missing
 * read permission"), so it isn't used; the legacy reader is the fallback.
 */
async function readBase64(uri: string, webFile?: File): Promise<string> {
  try {
    const blob = webFile ?? (await (await fetch(uri)).blob());
    return await blobToBase64(blob);
  } catch (err) {
    try {
      return await LegacyFileSystem.readAsStringAsync(uri, { encoding: LegacyFileSystem.EncodingType.Base64 });
    } catch {
      throw new Error(`Bevel couldn’t read that file on this phone: ${(err as Error).message}`);
    }
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('The file couldn’t be read.'));
    reader.onload = () => {
      const url = String(reader.result ?? '');
      const comma = url.indexOf(',');
      if (comma < 0) reject(new Error('The file couldn’t be read.'));
      else resolve(url.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
}
