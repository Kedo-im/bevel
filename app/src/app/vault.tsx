import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Backup } from '../api/protocol';
import { bytesToUtf8, fromBase64 } from '../../../shared/secure.ts';
import { useDevice } from '../state/device';
import { ensureUnlockSecret } from '../state/unlock';
import { BackIcon, LockIcon } from '../ui/Icons';
import { dismissOnScroll, keyboardBehavior } from '../ui/keyboard';
import { Button, Card, IconButton, Notice } from '../ui/kit';
import { pickDocument } from '../ui/pickFile';
import { fonts, makeStyles, radius, useColors, useType } from '../ui/theme';

/**
 * Encryption at rest (docs/SECURITY.md).
 * - `mode=setup`: turn it on, and show the recovery key once.
 * - `mode=recover`: unlock with the recovery key (a new phone, or a lost one).
 * - `mode=restore`: put a backup onto a new Bevel.
 */
export default function VaultScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client, refresh } = useDevice();
  const insets = useSafeAreaInsets();
  const { mode = 'setup' } = useLocalSearchParams<{ mode?: 'setup' | 'recover' | 'restore' }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [savedIt, setSavedIt] = useState(false);
  const [typed, setTyped] = useState('');
  const [backup, setBackup] = useState<{ name: string; backup: Backup } | null>(null);

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const turnOn = () =>
    run(async () => {
      if (!client) return;
      const res = await client.vaultSetup(await ensureUnlockSecret(saved.id));
      setRecoveryKey(res.recoveryKey);
    });

  const confirmSetup = () =>
    run(async () => {
      if (!client || !recoveryKey) return;
      await client.vaultConfirm(await ensureUnlockSecret(saved.id), recoveryKey);
      await refresh();
      back();
    });

  const unlockWithKey = () =>
    run(async () => {
      if (!client) return;
      await client.vaultRecover(await ensureUnlockSecret(saved.id), typed);
      await refresh();
      back();
    });

  const chooseBackup = () =>
    run(async () => {
      const file = await pickDocument();
      if (!file) return;
      let parsed: Backup;
      try {
        parsed = JSON.parse(bytesToUtf8(fromBase64(file.data))) as Backup;
      } catch {
        throw new Error('That file isn’t a Bevel backup.');
      }
      if (parsed.format !== 'bevel-backup') throw new Error('That file isn’t a Bevel backup.');
      setBackup({ name: file.name, backup: parsed });
    });

  const restoreNow = () =>
    run(async () => {
      if (!client || !backup) return;
      await client.restore(backup.backup, await ensureUnlockSecret(saved.id), typed);
      await refresh();
      router.replace('/library');
    });

  const keyField = (
    <TextInput
      value={typed}
      onChangeText={setTyped}
      placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
      placeholderTextColor={colors.textMuted}
      autoCapitalize="characters"
      autoCorrect={false}
      accessibilityLabel="Recovery key"
      style={styles.input}
      multiline
    />
  );

  const title = mode === 'recover' ? 'Unlock your Bevel' : mode === 'restore' ? 'Restore a backup' : 'Protect My Data';

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode={dismissOnScroll}>
        {error ? <Notice tone="error">{error}</Notice> : null}

        {mode === 'setup' && !recoveryKey ? (
          <>
            <View style={styles.hero}>
              <LockIcon size={28} color={colors.accentText} />
              <Text style={type.body}>Your notes, files and everything Bevel learns are encrypted on your Bevel. Only this phone can unlock them.</Text>
            </View>
            <Card style={{ gap: 10 }}>
              <Text style={type.small}>• After your Bevel restarts, it stays locked until this phone connects. The app unlocks it for you.</Text>
              <Text style={type.small}>• Someone who takes your Bevel can’t read it.</Text>
              <Text style={type.small}>• You’ll get a recovery key next. Keep it safe: it unlocks your Bevel if you lose this phone, and it opens your backups.</Text>
            </Card>
            <Button label="Get my recovery key" loading={busy} onPress={() => void turnOn()} />
          </>
        ) : null}

        {mode === 'setup' && recoveryKey ? (
          <>
            <Text style={type.heading}>Your recovery key</Text>
            <Text style={type.small}>Write it down or save it in a password manager. It’s shown only now. Without it and without this phone, My Data can’t be opened by anyone, including us.</Text>
            <View style={styles.keyBox}>
              <Text style={styles.key} selectable accessibilityLabel={`Recovery key: ${recoveryKey.split('').join(' ')}`}>
                {recoveryKey.replace(/-/g, ' ')}
              </Text>
            </View>
            <Button label="Save it…" variant="secondary" onPress={() => void Share.share({ message: `Bevel recovery key for ${saved.name}: ${recoveryKey}` })} />
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: savedIt }} onPress={() => setSavedIt(!savedIt)} style={styles.check}>
              <View style={[styles.box, savedIt && styles.boxOn]}>{savedIt ? <Text style={styles.tick}>✓</Text> : null}</View>
              <Text style={[type.body, { flex: 1 }]}>I’ve saved my recovery key</Text>
            </Pressable>
            <Text style={type.small}>Nothing is encrypted yet. If you leave now, protection stays off and this key won’t work.</Text>
            <Button label="Turn on protection" loading={busy} disabled={!savedIt} onPress={() => void confirmSetup()} />
          </>
        ) : null}

        {mode === 'recover' ? (
          <>
            <Text style={type.body}>Your Bevel is locked, and this phone can’t unlock it yet. Enter the recovery key you saved when you turned on protection. After this, this phone unlocks it by itself.</Text>
            {keyField}
            <Button label="Unlock" loading={busy} disabled={typed.replace(/[^0-9a-z]/gi, '').length !== 32} onPress={() => void unlockWithKey()} />
          </>
        ) : null}

        {mode === 'restore' ? (
          <>
            <Text style={type.body}>Put a backup onto this Bevel. It must have no notes or files yet. You’ll need the recovery key of the Bevel the backup came from.</Text>
            {backup ? (
              <Card style={{ gap: 4 }}>
                <Text style={styles.fileName}>{backup.name}</Text>
                <Text style={type.small}>
                  From {backup.backup.device.name} · {new Date(backup.backup.createdAt).toLocaleDateString()} · {backup.backup.sources} sources
                </Text>
              </Card>
            ) : (
              <Button label="Choose the backup file" variant="secondary" loading={busy && !backup} onPress={() => void chooseBackup()} />
            )}
            {backup ? keyField : null}
            {backup ? <Button label="Restore" loading={busy} disabled={typed.replace(/[^0-9a-z]/gi, '').length !== 32} onPress={() => void restoreNow()} /> : null}
            {Platform.OS === 'web' ? <Text style={type.small}>On a web preview, choose the file from this computer.</Text> : null}
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16 },
  hero: { gap: 12, alignItems: 'flex-start' },
  keyBox: { backgroundColor: colors.surface, borderColor: colors.accent, borderWidth: 1, borderRadius: radius.md, padding: 18 },
  key: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 32, letterSpacing: 1.5, color: colors.text, textAlign: 'center' },
  check: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 14 },
  input: {
    minHeight: 72,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: fonts.medium,
    fontSize: 17,
    letterSpacing: 1,
  },
  fileName: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
}));
