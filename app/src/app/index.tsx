import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dismissOnScroll, keyboardBehavior, useKeyboardVisible } from '../ui/keyboard';
import { canDelete, deleteConversation, listConversations, onConversationsChanged, type LocalSummary } from '../state/conversations';
import { confirm } from '../ui/confirm';
import { Sheet } from '../ui/Sheet';
import { useDevice } from '../state/device';
import { DeviceArt, Lockup } from '../ui/Brand';
import { Composer } from '../ui/Composer';
import { libraryMark, plural, relativeTime } from '../ui/format';
import { ChevronRightIcon, LockIcon, SettingsIcon } from '../ui/Icons';
import { Button, Card, Eyebrow, IconButton, Notice, StatusDot } from '../ui/kit';
import { fonts, makeStyles, useType } from '../ui/theme';
import { UpdateCard } from '../ui/UpdateCard';
import { useWide } from '../ui/Sidebar';

/** Home: the device, its library, updates, recent questions, and the ask field. */
export default function Home() {
  const styles = useStyles();
  const type = useType();
  // The desktop's sidebar shows the logo already.
  const wide = useWide();
  const { ready, saved, info, connection, problem, vaultProblem, finding, searchNote, retry } = useDevice();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardVisible();
  const [question, setQuestion] = useState('');
  const [recent, setRecent] = useState<LocalSummary[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [lastTry, setLastTry] = useState<string | null>(null);
  // Long-press on a recent chat: its menu.
  const [held, setHeld] = useState<LocalSummary | null>(null);
  const [heldOpen, setHeldOpen] = useState(false);

  // A fast failure would flash by unseen, so "Trying…" stays up for a moment.
  const tryAgain = async () => {
    setRetrying(true);
    try {
      await Promise.all([retry(), new Promise((r) => setTimeout(r, 800))]);
    } finally {
      setLastTry(new Date().toLocaleTimeString());
      setRetrying(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      let live = true;
      const load = () => {
        if (saved)
          listConversations(saved.id)
            .then((list) => live && setRecent(list.slice(0, 5)))
            .catch(() => {});
      };
      load();
      const off = onConversationsChanged(load);
      return () => {
        live = false;
        off();
      };
    }, [saved]),
  );

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const pack = info?.pack ?? null;
  const sources = info?.library.sources ?? 0;
  const libraryHeading = sources ? `${plural(sources, 'source')} · ${plural(info?.library.excerpts ?? 0, 'excerpt')}` : 'Your library is empty';
  const online = connection === 'online';
  const thinking = online && info?.status === 'thinking';
  const statusText = online
    ? `${thinking ? 'Thinking' : 'Connected'} · Wi-Fi${saved?.key ? ' · Encrypted' : ' · Not encrypted'}`
    : connection === 'connecting'
      ? 'Connecting…'
      : finding
        ? 'Looking for your Bevel…'
        : connection === 'unpaired'
          ? 'Not paired'
          : 'Can’t reach your Bevel';

  const ask = () => {
    const q = question.trim();
    if (!q) return;
    setQuestion('');
    router.push({ pathname: '/chat/[id]', params: { id: 'new', q } });
  };

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 12 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode={dismissOnScroll}>
        <View style={styles.header}>
          {wide ? <View /> : <Lockup />}
          <IconButton label="Your Bevel settings" onPress={() => router.push('/device')}>
            <SettingsIcon />
          </IconButton>
        </View>

        <Card style={styles.deviceCard}>
          <DeviceArt width={80} lit={online} thinking={thinking} />
          <View style={styles.center}>
            <Text style={styles.deviceName}>{saved.name}</Text>
            <View style={styles.inline}>
              <StatusDot tone={online ? (thinking ? 'busy' : 'on') : connection === 'connecting' ? 'wait' : 'off'} />
              <Text style={type.small} accessibilityLiveRegion="polite">
                {statusText}
              </Text>
            </View>
          </View>
          {connection === 'unpaired' ? (
            <View style={styles.stretch}>
              <Notice tone="error">{saved.name} says it doesn’t know this phone. If this is a surprise, check you’re on your own Wi-Fi before pairing again.</Notice>
              <Button label="Pair again" onPress={() => router.push('/pair')} />
              <Button label="Try again" variant="ghost" loading={retrying} onPress={() => void tryAgain()} />
            </View>
          ) : null}
          {connection === 'offline' ? (
            <View style={styles.stretch}>
              <Notice tone="error">{searchNote ?? problem ?? 'Can’t reach your Bevel.'}</Notice>
              <Text style={[type.small, { textAlign: 'center' }]} accessibilityLiveRegion="polite">
                {finding ? 'Searching this Wi-Fi. This can take about 20 seconds.' : retrying ? `Trying ${saved.host}:${saved.port}…` : lastTry ? `Still no answer from ${saved.host}:${saved.port} (tried at ${lastTry}).` : `Looking at ${saved.host}:${saved.port}`}
              </Text>
              <Button label={finding ? 'Searching…' : retrying ? 'Trying…' : 'Try again'} variant="secondary" loading={retrying || finding} onPress={() => void tryAgain()} />
              {/* A computer types the new address instead (Change address). */}
              {Platform.OS === 'web' ? null : <Button label="Scan to reconnect" variant="ghost" onPress={() => router.push('/reconnect')} />}
              <Button label="Change address" variant="ghost" onPress={() => router.push({ pathname: '/device', params: { edit: '1' } })} />
            </View>
          ) : null}
        </Card>

        {info?.vault === 'locked' ? (
          <Card>
            <Eyebrow>Locked</Eyebrow>
            <Text style={type.heading}>{vaultProblem ? 'Your Bevel is locked' : 'Unlocking…'}</Text>
            <Text style={type.small}>{vaultProblem ?? 'Your library is encrypted. This phone is unlocking it.'}</Text>
            {vaultProblem ? <Button label="Enter recovery key" variant="secondary" onPress={() => router.push({ pathname: '/vault', params: { mode: 'recover' } })} /> : null}
          </Card>
        ) : null}

        <Card>
          <Eyebrow>Library</Eyebrow>
          <Text style={type.heading}>{libraryHeading}</Text>
          {sources ? (
            <View style={styles.inline}>
              <LockIcon />
              <Text style={type.small}>Stays on your Bevel</Text>
            </View>
          ) : (
            <Text style={type.small}>Add notes and files, and Bevel answers from them. Everything stays on your Bevel.</Text>
          )}
          <Button label={sources ? 'Open library' : 'Add to your library'} variant="secondary" onPress={() => router.push('/library')} />
          {info?.recording ? <Notice>Test recording is on. What you ask and what Bevel does is saved, not encrypted, on your test computer. Turn it off in Settings.</Notice> : null}
          {info?.model.provider === 'mock' ? <Notice>Demo mode: no AI model is running, so answers quote your library directly.</Notice> : null}
          {info && !info.model.ready ? <Notice>{info.model.detail ?? 'The AI model isn’t ready yet.'}</Notice> : null}
        </Card>

        {pack ? <UpdateCard /> : null}

        {recent.length ? (
          <View style={{ gap: 8 }}>
            <View style={styles.sectionHead}>
              <Eyebrow>Recent</Eyebrow>
              <Pressable accessibilityRole="button" onPress={() => router.push('/history')} hitSlop={12} style={({ pressed }) => pressed && { opacity: 0.7 }}>
                <Text style={styles.seeAll}>See all</Text>
              </Pressable>
            </View>
            <Card style={styles.list}>
              {recent.map((c, i) => (
                <Pressable
                  key={c.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Open “${c.title}”`}
                  onPress={() => router.push({ pathname: '/chat/[id]', params: { id: c.id } })}
                  onLongPress={() => {
                    setHeld(c);
                    setHeldOpen(true);
                  }}
                  delayLongPress={350}
                  accessibilityHint="Long-press for options"
                  style={({ pressed }) => [styles.listRow, i > 0 && styles.divider, pressed && { opacity: 0.7 }]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.listTitle} numberOfLines={1}>
                      {c.title}
                    </Text>
                    <Text style={styles.listMeta}>
                      {relativeTime(c.updatedAt)}
                      {libraryMark(c.inLibrary)}
                    </Text>
                  </View>
                  <ChevronRightIcon />
                </Pressable>
              ))}
            </Card>
          </View>
        ) : null}
      </ScrollView>

      <Sheet
        visible={heldOpen}
        title={held?.title}
        onClose={() => setHeldOpen(false)}
        options={
          held
            ? [
                { label: 'Open', onPress: () => router.push({ pathname: '/chat/[id]', params: { id: held.id } }) },
                canDelete(held)
                  ? {
                      label: 'Delete chat',
                      destructive: true,
                      onPress: () =>
                        setTimeout(async () => {
                          if (!(await confirm('Delete this chat?', `“${held.title}” will be deleted from this phone. This can’t be undone.`, 'Delete'))) return;
                          await deleteConversation(held.id);
                        }, 350),
                    }
                  : { label: 'In your library', detail: 'Remove it from your library to delete this chat', onPress: () => router.push({ pathname: '/chat/[id]', params: { id: held.id } }) },
                { label: 'See all chats', onPress: () => router.push('/history') },
              ]
            : []
        }
      />

      <View style={[styles.composer, { paddingBottom: keyboardUp ? 12 : Math.max(insets.bottom, 16) }]}>
        <Composer label="Ask, write, plan or code" value={question} onChange={setQuestion} onSend={ask} disabled={!info || info.vault === 'locked'} />
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  scroll: { paddingHorizontal: 20, paddingBottom: 24, gap: 16 },
  header: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  deviceCard: { alignItems: 'center', gap: 16, paddingTop: 24 },
  center: { alignItems: 'center', gap: 6 },
  deviceName: { fontFamily: fonts.semibold, fontSize: 18, color: colors.text },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stretch: { alignSelf: 'stretch', gap: 10 },
  list: { padding: 4, gap: 0 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 56 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  listTitle: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  listMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
  composer: { paddingHorizontal: 20, paddingTop: 8, backgroundColor: colors.bg },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  seeAll: { fontFamily: fonts.medium, fontSize: 14, color: colors.accentText },
}));
