import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { canDelete, deleteConversation, listConversations, onConversationsChanged, type LocalSummary } from '../state/conversations';
import { useDevice } from '../state/device';
import { BevelMark } from '../ui/Brand';
import { confirm } from '../ui/confirm';
import { libraryMark, plural, relativeTime } from '../ui/format';
import { BackIcon, NewChatIcon, TrashIcon } from '../ui/Icons';
import { Button, Card, IconButton, Notice } from '../ui/kit';
import { fonts, makeStyles, useColors, useType } from '../ui/theme';

/** Every conversation this phone has on the Bevel, newest first, with delete. */
export default function History() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved } = useDevice();
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<LocalSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const deviceId = saved?.id;
  const load = useCallback(async () => {
    if (!deviceId) return;
    try {
      setList(await listConversations(deviceId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t load your conversations.');
    }
  }, [deviceId]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return onConversationsChanged(() => void load());
    }, [load]),
  );

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const remove = async (c: LocalSummary) => {
    if (!(await confirm('Delete this conversation?', `“${c.title}” will be deleted from this phone. This can’t be undone.`, 'Delete'))) return;
    setDeleting(c.id);
    try {
      await deleteConversation(c.id);
      setList((l) => l?.filter((x) => x.id !== c.id) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t delete that conversation.');
    } finally {
      setDeleting(null);
    }
  };

  const loose = list?.filter(canDelete) ?? [];
  const removeLoose = async () => {
    const n = loose.length;
    if (!n || !(await confirm(`Delete ${plural(n, 'chat')}?`, 'Every chat with nothing in your library is deleted from this phone. Chats you added to your library stay. This can’t be undone.', 'Delete'))) return;
    setDeleting('all');
    try {
      for (const c of loose) await deleteConversation(c.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t delete those chats.');
    } finally {
      setDeleting(null);
    }
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          History
        </Text>
        <IconButton label="New question" onPress={() => router.push({ pathname: '/chat/[id]', params: { id: 'new' } })}>
          <NewChatIcon />
        </IconButton>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accentText}
            colors={[colors.accentText]}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
      >
        {error ? <Notice tone="error">{error}</Notice> : null}
        {list === null && !error ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 40 }} /> : null}
        {list && !list.length ? (
          <View style={styles.empty}>
            <BevelMark size={28} color={colors.textMuted} />
            <Text style={[type.small, { textAlign: 'center' }]}>No conversations yet. Your conversations are kept on this phone. To keep something on your Bevel, tap “Add to library” under an answer.</Text>
          </View>
        ) : null}
        {list?.length ? (
          <Card style={styles.list}>
            {list.map((c, i) => (
              <View key={c.id} style={[styles.row, i > 0 && styles.divider]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open “${c.title}”`}
                  onPress={() => router.push({ pathname: '/chat/[id]', params: { id: c.id } })}
                  style={({ pressed }) => [styles.open, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {c.title}
                  </Text>
                  <Text style={styles.rowMeta}>
                    {relativeTime(c.updatedAt)} · {plural(Math.ceil(c.messageCount / 2), 'question')}
                    {libraryMark(c.inLibrary)}
                  </Text>
                </Pressable>
                {deleting === c.id ? (
                  <ActivityIndicator color={colors.textMuted} style={styles.trash} />
                ) : canDelete(c) ? (
                  <IconButton label={`Delete “${c.title}”`} onPress={() => void remove(c)} style={styles.trash}>
                    <TrashIcon />
                  </IconButton>
                ) : (
                  <View style={styles.trash} />
                )}
              </View>
            ))}
          </Card>
        ) : null}
        {loose.length > 1 ? <Button label={deleting === 'all' ? 'Deleting…' : `Delete ${plural(loose.length, 'chat')} not in your library`} variant="danger" loading={deleting === 'all'} onPress={() => void removeLoose()} /> : null}
        {list?.some((c) => !canDelete(c)) ? <Text style={[type.small, { textAlign: 'center', color: colors.textMuted }]}>Chats with something in your library can’t be deleted. Remove it from your library first.</Text> : null}
        {list && list.length >= 50 ? <Text style={[type.small, { textAlign: 'center', color: colors.textMuted }]}>Showing your 50 most recent conversations.</Text> : null}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 60 },
  list: { padding: 4, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  open: { flex: 1, gap: 3, paddingLeft: 14, paddingRight: 4, paddingVertical: 12 },
  rowTitle: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  rowMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
  trash: { width: 44, height: 44, marginRight: 4 },
}));
