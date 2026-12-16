import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import type { Backup } from '../api/protocol';

/**
 * Hands a backup to the phone's share sheet (Files, Drive, iCloud, email…). The file is
 * encrypted: it opens only with the recovery key, so any of those places is fine.
 */
export async function shareBackup(backup: Backup, deviceName: string): Promise<void> {
  const day = backup.createdAt.slice(0, 10);
  const name = `${deviceName.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'Bevel'} backup ${day}.bevelbackup`;
  const json = JSON.stringify(backup);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  await file.write(json);
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone can’t share files from the app.');
  try {
    await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Save your Bevel backup' });
  } finally {
    // The copy in the app's cache isn't needed once it's been handed over.
    setTimeout(() => {
      if (file.exists) file.delete();
    }, 60_000);
  }
}
