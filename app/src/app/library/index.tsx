import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LibraryList, LibrarySource } from '../../api/protocol';
import { useDevice } from '../../state/device';
import { BevelMark } from '../../ui/Brand';
import { confirm } from '../../ui/confirm';
import { plural, relativeTime } from '../../ui/format';
import { BackIcon, TrashIcon } from '../../ui/Icons';
import { Button, Card, Eyebrow, IconButton, Notice } from '../../ui/kit';
import { pickDocument } from '../../ui/pickFile';
import { fonts, makeStyles, useColors, useType } from '../../ui/theme';

const KIND_LABEL: Record<LibrarySource['kind'], string> = { note: 'Note', file: 'File', pack: 'Collection document', chat: 'From a chat', web: 'Web page' };

/** Everything on the Bevel: the owner's notes and files, then any installed pack. */
export default function LibraryScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client, refresh: refreshDevice } = useDevice();
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<LibraryList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      setList(await client.library());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t load your library.');
    }
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const addFile = async () => {
    if (!client) return;
    setNotice(null);
    setError(null);
    try {
      const file = await pickDocument();
      if (!file) return;
      setUploading(file.name);
      const res = await client.addFile(file.name, file.data);
      setNotice(res.warning ?? `Added “${res.source.title}” (${plural(res.source.excerpts, 'excerpt')}).`);
      await load();
      refreshDevice();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That file couldn’t be added.');
    } finally {
      setUploading(null);
    }
  };

  const remove = async (s: LibrarySource) => {
    if (!client) return;
    const what = s.kind === 'pack' ? 'This document is removed from its collection until that’s installed again.' : 'This can’t be undone.';
    if (!(await confirm(`Delete “${s.title}”?`, `It will be removed from your Bevel. ${what}`, 'Delete'))) return;
    setDeleting(s.id);
    try {
      await client.removeSource(s.id);
      await load();
      refreshDevice();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t delete that.');
    } finally {
      setDeleting(null);
    }
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const own = list?.sources.filter((s) => s.collection.kind === 'own') ?? [];
  const groups = new Map<string, LibrarySource[]>();
  for (const s of list?.sources ?? []) {
    if (s.collection.kind === 'own') continue;
    groups.set(s.collection.name, [...(groups.get(s.collection.name) ?? []), s]);
  }

  const row = (s: LibrarySource, i: number) => (
    <View key={s.id} style={[styles.row, i > 0 && styles.divider]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open “${s.title}”`}
        onPress={() => router.push({ pathname: '/library/[id]', params: { id: s.id } })}
        style={({ pressed }) => [styles.open, pressed && { opacity: 0.7 }]}
      >
        <Text style={styles.rowTitle} numberOfLines={2}>
          {s.title}
        </Text>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {KIND_LABEL[s.kind]}
          {s.kind === 'file' ? ` · ${s.origin}` : ''} · {relativeTime(s.updatedAt)}
        </Text>
      </Pressable>
      {deleting === s.id ? (
        <ActivityIndicator color={colors.textMuted} style={styles.trash} />
      ) : (
        <IconButton label={`Delete “${s.title}”`} onPress={() => void remove(s)} style={styles.trash}>
          <TrashIcon />
        </IconButton>
      )}
    </View>
  );

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          Library
        </Text>
        <View style={{ width: 44 }} />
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
        {list ? (
          <Text style={[type.small, { textAlign: 'center' }]}>
            {plural(list.totals.sources, 'source')} · {plural(list.totals.excerpts, 'excerpt')} · {list.totals.searchMode === 'vector' ? 'search by meaning and keywords' : 'keyword search'}
          </Text>
        ) : null}

        <View style={styles.actions}>
          <Button label="New note" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/library/[id]', params: { id: 'new' } })} />
          <Button label={uploading ? 'Adding…' : 'Add a file'} variant="secondary" style={{ flex: 1 }} loading={!!uploading} onPress={() => void addFile()} />
        </View>
        <Button label="Learn a topic from the web" variant="ghost" onPress={() => router.push('/research')} />
        {uploading ? <Text style={[type.small, { textAlign: 'center' }]}>Reading “{uploading}” on your Bevel…</Text> : null}
        {notice ? <Notice>{notice}</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}

        {list === null && !error ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 40 }} /> : null}

        {list && !list.sources.length ? (
          <View style={styles.empty}>
            <BevelMark size={28} color={colors.textMuted} />
            <Text style={[type.small, { textAlign: 'center' }]}>
              Your library is empty. Write a note, or add a file (Markdown, text, PDF, Word, CSV or JSON). Bevel answers from what you keep here, and it all stays on your Bevel.
            </Text>
          </View>
        ) : null}

        {own.length ? (
          <View style={{ gap: 8 }}>
            <Eyebrow>Yours</Eyebrow>
            <Card style={styles.list}>{own.map(row)}</Card>
          </View>
        ) : null}

        {[...groups].map(([name, items]) => (
          <View key={name} style={{ gap: 8 }}>
            <Eyebrow>{name}</Eyebrow>
            <Card style={styles.list}>{items.map(row)}</Card>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16, flexGrow: 1 },
  actions: { flexDirection: 'row', gap: 12 },
  empty: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 40 },
  list: { padding: 4, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  open: { flex: 1, gap: 3, paddingLeft: 14, paddingRight: 4, paddingVertical: 12 },
  rowTitle: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  rowMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
  trash: { width: 44, height: 44, marginRight: 4 },
}));
