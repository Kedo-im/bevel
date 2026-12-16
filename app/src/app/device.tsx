import Constants from 'expo-constants';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { shareBackup } from '../ui/backupFile';
import { confirm } from '../ui/confirm';
import { dismissOnScroll, keyboardBehavior } from '../ui/keyboard';
import { isValidHost } from '../api/pairing';
import type { PhoneInfo, PlanInfo } from '../api/protocol';
import { useDevice } from '../state/device';
import { ConnectionPicker } from '../ui/ConnectionPicker';
import { plural, relativeTime } from '../ui/format';
import { BackIcon, GlobeIcon, LockIcon } from '../ui/Icons';
import { Button, Card, Eyebrow, IconButton, Notice, Row, StatusLine } from '../ui/kit';
import { fonts, makeStyles, radius, useColors, useType } from '../ui/theme';
import { UpdateCard } from '../ui/UpdateCard';

/** Everything about the paired Bevel: connection, plan, model, library, updates, phones, and forgetting it. */
export default function DeviceScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, info, client, connection, forget, changeAddress, refresh } = useDevice();
  const [backingUp, setBackingUp] = useState(false);
  const [backupNote, setBackupNote] = useState<{ text: string; error?: boolean } | null>(null);
  const backUp = async () => {
    if (!client || !saved) return;
    setBackingUp(true);
    setBackupNote(null);
    try {
      await shareBackup(await client.backup(), saved.name);
      setBackupNote({ text: 'Backup made. Check that it was saved where you chose.' });
    } catch (err) {
      setBackupNote({ text: err instanceof Error ? err.message : 'The backup didn’t work.', error: true });
    } finally {
      setBackingUp(false);
    }
  };
  const insets = useSafeAreaInsets();
  const [phones, setPhones] = useState<PhoneInfo[]>([]);
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const [editing, setEditing] = useState(edit === '1');
  const [host, setHost] = useState(saved?.host ?? '');
  const [port, setPort] = useState(String(saved?.port ?? ''));
  const [addrError, setAddrError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    client
      ?.phones()
      .then(setPhones)
      .catch(() => {});
  }, [client]);

  const [plan, setPlan] = useState<PlanInfo | null>(null);
  useFocusEffect(
    useCallback(() => {
      client
        ?.plan()
        .then(setPlan)
        .catch(() => {});
    }, [client]),
  );
  const account = plan?.account ?? null;

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const saveAddress = async () => {
    setAddrError(null);
    setSaving(true);
    try {
      await changeAddress(host.trim(), Number(port));
      setEditing(false);
      await refresh();
    } catch (err) {
      setAddrError(err instanceof Error ? err.message : 'That address didn’t work.');
    } finally {
      setSaving(false);
    }
  };

  const removePhone = async (p: PhoneInfo) => {
    if (!client || !(await confirm(`Unpair ${p.name}?`, 'That phone will need to pair again to use this Bevel.', 'Unpair'))) return;
    try {
      await client.removePhone(p.id);
      setPhones((all) => all.filter((x) => x.id !== p.id));
    } catch {
      // the list refreshes next time
    }
  };

  const removeCollection = async () => {
    if (!client || !info?.pack || !(await confirm(`Remove ${info.pack.name}?`, `Its ${plural(info.pack.documents, 'document')} and ${plural(info.pack.chunks, 'excerpt')} are deleted from your Bevel. Your own notes, files and chats stay.`, 'Remove'))) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      await client.removePack();
      await refresh();
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : 'That didn’t work.');
    } finally {
      setRemoving(false);
    }
  };

  const switchRecording = async () => {
    if (!client || !info) return;
    setSwitching(true);
    try {
      await client.setRecording(!info.recording);
      await refresh();
    } catch {
      // the button stays as it was
    } finally {
      setSwitching(false);
    }
  };

  const forgetDevice = async () => {
    if (!(await confirm('Forget this Bevel?', `This phone will be unpaired. Your conversations stay on this phone and your library stays on the Bevel.${info && info.vault !== 'off' ? ' This phone’s unlock key is erased too. If the Bevel restarts before you pair again, only your recovery key or another paired phone can open the library.' : ''}`, 'Forget'))) return;
    setLeaving(true);
    await forget({ unpairOnDevice: true });
    router.replace('/pair');
  };

  const m = info?.model;
  const p = info?.pack;
  const addressReady = isValidHost(host) && Number.isInteger(Number(port)) && Number(port) > 0;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          Your Bevel
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode={dismissOnScroll}>
        <Card>
          <Eyebrow>Device</Eyebrow>
          <Row label="Name" value={saved.name} />
          <Row label="ID" value={saved.id} />
          <Row label="Runs on" value={info ? (info.testMode ? 'Test computer' : 'Bevel device') : '—'} />
          <Row label="Software" value={info ? `Bevel Core ${info.coreVersion}` : '—'} />
          <Row label="Status" value={connection === 'online' ? (info?.status === 'thinking' ? 'Thinking' : info?.status === 'updating' ? 'Updating' : 'Ready') : connection === 'connecting' ? 'Connecting…' : 'Not reachable'} />
        </Card>

        <Card>
          <Eyebrow>Connection</Eyebrow>
          <ConnectionPicker active={saved.link} />
          <Row label="Address" value={`${saved.host}:${saved.port}`} />
          <Row label="Encryption" value={saved.key ? 'On' : 'Off'} />
          {!saved.key ? <Notice>This phone was paired before the link was encrypted. Tap “Forget this Bevel” below, then pair again to turn encryption on.</Notice> : null}
          {editing ? (
            <View style={{ gap: 10 }}>
              <TextInput value={host} onChangeText={setHost} placeholder="192.168.1.20" placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Address" style={styles.input} />
              <TextInput value={port} onChangeText={setPort} placeholder="7337" placeholderTextColor={colors.textMuted} keyboardType="number-pad" accessibilityLabel="Port" style={styles.input} />
              {addrError ? <Notice tone="error">{addrError}</Notice> : null}
              <Button label="Save address" loading={saving} disabled={!addressReady} onPress={saveAddress} />
              <Button label="Cancel" variant="ghost" onPress={() => setEditing(false)} />
            </View>
          ) : (
            <Button label="Change address" variant="secondary" onPress={() => setEditing(true)} />
          )}
          <Text style={type.small}>Use this if the test computer's address changed (for example, after a restart).</Text>
        </Card>

        <Card>
          <Eyebrow>Library protection</Eyebrow>
          {!info ? (
            <StatusLine icon={<LockIcon size={20} color={colors.textMuted} />} title="Not known yet">
              Shown once your Bevel connects.
            </StatusLine>
          ) : info.vault === 'off' ? (
            <>
              <StatusLine icon={<LockIcon size={20} color={colors.textMuted} />} title="Off">
                Encrypt your library, so your Bevel can’t be read without your phone or recovery key.
              </StatusLine>
              {saved.key ? (
                <Button label="Protect my library" onPress={() => router.push({ pathname: '/vault', params: { mode: 'setup' } })} />
              ) : (
                <Notice>Pair this phone again first, to use the encrypted link.</Notice>
              )}
              {saved.key && info.library.sources === (info.pack?.documents ?? 0) ? (
                <Button label="Restore a backup" variant="ghost" onPress={() => router.push({ pathname: '/vault', params: { mode: 'restore' } })} />
              ) : null}
            </>
          ) : (
            <>
              <StatusLine icon={<LockIcon size={20} color={colors.accentText} />} title={info.vault === 'locked' ? 'Locked' : 'On'} active>
                {info.vault === 'locked' ? 'Encrypted, and waiting to be unlocked.' : 'Your library is encrypted. Your phone unlocks it after a restart.'}
              </StatusLine>
              {info.vault === 'locked' ? (
                <Button label="Enter recovery key" variant="secondary" onPress={() => router.push({ pathname: '/vault', params: { mode: 'recover' } })} />
              ) : (
                <View style={styles.backup}>
                  <Text style={styles.phoneName}>Backup</Text>
                  <Text style={type.small}>Opens only with your recovery key, so any cloud folder is safe. Keep the key somewhere else.</Text>
                  <Button label="Back up library" variant="secondary" loading={backingUp} onPress={() => void backUp()} />
                  {backupNote?.error ? <Notice tone="error">{backupNote.text}</Notice> : backupNote ? <Text style={[type.small, { textAlign: 'center' }]}>{backupNote.text}</Text> : null}
                </View>
              )}
            </>
          )}
        </Card>

        <Card>
          <Eyebrow>Your plan</Eyebrow>
          <StatusLine icon={<GlobeIcon size={20} color={account ? colors.accentText : colors.textMuted} />} title={account ? (account.plan === 'plus' ? 'Bevel Plus' : 'Included with your Bevel') : 'On your Bevel only'} active={!!account}>
            {account ? (account.plan === 'plus' ? 'Advanced AI and web search, for when your library isn’t enough.' : 'Web search, for when your library isn’t enough. Bevel Plus adds Advanced AI.') : 'Shown once Bevel’s service can be reached.'}
          </StatusLine>
          <Button label="See your plan" variant="secondary" onPress={() => router.push('/services')} />
        </Card>

        <Card>
          <Eyebrow>AI model</Eyebrow>
          <Row label="Runtime" value={m ? (m.provider === 'mock' ? 'Demo mode (no model)' : m.provider === 'ollama' ? 'Ollama' : 'OpenAI-compatible server') : '—'} />
          <Row label="Chat model" value={m?.chat ?? '—'} />
          <Row label="Search model" value={m?.embed ?? 'Keyword search'} />
          <Row label="Ready" value={m ? (m.ready ? 'Yes' : 'No') : '—'} />
          {m?.detail ? <Text style={type.small}>{m.detail}</Text> : null}
        </Card>

        <Card>
          <Eyebrow>Library</Eyebrow>
          <Row label="Contents" value={info && info.vault !== 'locked' ? `${plural(info.library.sources, 'source')}, ${plural(info.library.excerpts, 'excerpt')}` : '—'} />
          <Row label="Search" value={info ? (info.library.searchMode === 'vector' ? 'Meaning + keywords' : 'Keywords') : '—'} />
          {p ? <Row label="Added collection" value={`${p.name} ${p.version}, ${plural(p.documents, 'document')}`} /> : null}
          {p ? <Button label={`Remove ${p.name}`} variant="ghost" loading={removing} onPress={() => void removeCollection()} /> : null}
          {removeError ? <Notice tone="error">{removeError}</Notice> : null}
          <Button label="Open library" variant="secondary" onPress={() => router.push('/library')} />
        </Card>

        {info?.testMode ? (
          <Card>
            <Eyebrow>Test recording</Eyebrow>
            <Text style={type.small}>
              {info.recording
                ? 'On. What you ask, the notes used and what Bevel does is saved in a plain file on your test computer, so faults can be found. It stops after 7 days.'
                : 'Saves what you ask, the notes used and what Bevel does in a plain, unencrypted file on your test computer, so whoever is fixing Bevel can read it. Avoid real health or money questions while it’s on.'}
            </Text>
            <Button label={info.recording ? 'Turn off and delete' : 'Turn on'} variant="secondary" loading={switching} onPress={() => void switchRecording()} />
          </Card>
        ) : null}

        <UpdateCard />

        <Card>
          <Eyebrow>Paired phones</Eyebrow>
          {phones.map((ph) => (
            <View key={ph.id} style={styles.phone}>
              <View style={{ flex: 1 }}>
                <Text style={styles.phoneName}>
                  {ph.name}
                  {ph.current ? <Text style={{ color: colors.accentText }}> · This phone</Text> : null}
                </Text>
                <Text style={type.small}>
                  Paired {relativeTime(ph.pairedAt)}
                  {ph.encrypted === false ? ' · Not encrypted: pair again' : ''}
                </Text>
              </View>
              {!ph.current ? <Button label="Unpair" variant="ghost" onPress={() => void removePhone(ph)} /> : null}
            </View>
          ))}
          {!phones.length ? <Text style={type.small}>—</Text> : null}
        </Card>

        <Button label="Forget this Bevel" variant="danger" loading={leaving} onPress={() => void forgetDevice()} />
        <Text style={[type.small, { textAlign: 'center', color: colors.textMuted }]}>Bevel app {Constants.expoConfig?.version ?? ''}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16 },
  input: { minHeight: 48, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, color: colors.text, fontFamily: fonts.regular, fontSize: 16 },
  backup: { gap: 8, marginTop: 6, paddingTop: 16, borderTopWidth: 1, borderTopColor: colors.border },
  phone: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  phoneName: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
}));
