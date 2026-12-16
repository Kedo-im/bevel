import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DATA_CATEGORIES, type CategorySuggestion, type DataCategory, type LibraryList } from '../../api/protocol';
import { useDevice } from '../../state/device';
import { BevelMark } from '../../ui/Brand';
import { categoryInfo, categoryName, PLACEABLE } from '../../ui/categories';
import { plural } from '../../ui/format';
import { BackIcon, ChevronRightIcon, LockIcon } from '../../ui/Icons';
import { Button, Card, IconButton, Notice } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';
import { useWide } from '../../ui/Sidebar';
import { useSourceActions } from '../../ui/SourceList';
import { fonts, makeStyles, radius, useColors, useType } from '../../ui/theme';

/** My Data (docs/MYDATA.md): everything on the Bevel, by category. */
export default function MyDataScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const wide = useWide();
  const { ready, saved, client, refresh: refreshDevice } = useDevice();
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<LibraryList | null>(null);
  const [suggestions, setSuggestions] = useState<CategorySuggestion[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [choosing, setChoosing] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      setList(await client.library());
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Couldn’t load My Data.');
      return;
    }
    // An older Bevel has no suggestions; that's not worth an error.
    client.categorySuggestions().then((r) => setSuggestions(r.suggestions), () => setSuggestions([]));
  }, [client]);

  const actions = useSourceActions(client, async () => {
    await load();
    refreshDevice();
  });

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const count = (id: DataCategory) => list?.categories?.find((c) => c.id === id)?.sources ?? (id === 'knowledge' ? (list?.sources.length ?? 0) : 0);
  const error = loadError ?? actions.error;
  const sortTargets = [...new Set(suggestions.map((s) => categoryName(s.category)))];

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          My Data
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
            {plural(list.totals.sources, 'item')} · {plural(list.totals.excerpts, 'excerpt')} · {list.totals.searchMode === 'vector' ? 'search by meaning and keywords' : 'keyword search'}
          </Text>
        ) : null}

        <View style={styles.actions}>
          <Button label="New note" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/library/[id]', params: { id: 'new' } })} />
          <Button
            label={actions.uploading ? 'Adding…' : 'Add a file'}
            variant="secondary"
            style={{ flex: 1 }}
            loading={!!actions.uploading}
            onPress={() => setChoosing(true)}
          />
        </View>
        {actions.uploading ? <Text style={[type.small, { textAlign: 'center' }]}>Reading “{actions.uploading}” on your Bevel…</Text> : null}
        {actions.notice ? <Notice>{actions.notice}</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}

        {suggestions.length ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/library/sort')} style={({ pressed }) => [styles.sort, pressed && { opacity: 0.8 }]}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.sortTitle}>Sort your data</Text>
              <Text style={type.small}>
                {suggestions.length === 1 ? '1 item in Knowledge looks like it belongs' : `${suggestions.length} items in Knowledge look like they belong`} in {sortTargets.join(' or ')}.
              </Text>
            </View>
            <ChevronRightIcon color={colors.accentText} />
          </Pressable>
        ) : null}

        {list === null && !loadError ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 40 }} /> : null}

        {list && !list.sources.length ? (
          <View style={styles.empty}>
            <BevelMark size={28} color={colors.textMuted} />
            <Text style={[type.small, { textAlign: 'center' }]}>
              Nothing here yet. Write a note, or add a file (Markdown, text, PDF, Word, CSV or JSON). Bevel answers from what you keep here, and it all stays on your Bevel.
            </Text>
          </View>
        ) : null}

        {list ? (
          <View style={styles.grid}>
            {DATA_CATEGORIES.map((c) => {
              const soon = c.privacy === 'secret';
              const n = count(c.id);
              return (
                <Pressable
                  key={c.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${c.name}, ${soon ? 'coming soon' : plural(n, 'item')}`}
                  disabled={soon}
                  onPress={() => router.push({ pathname: '/library/category/[category]', params: { category: c.id } })}
                  style={({ pressed }) => [styles.tile, { width: wide ? '31.5%' : '48%' }, soon && { opacity: 0.55 }, pressed && { opacity: 0.75 }]}
                >
                  <View style={styles.tileTop}>
                    <Text style={styles.tileName} numberOfLines={1}>
                      {c.name}
                    </Text>
                    {c.privacy === 'sensitive' || c.privacy === 'secret' ? <LockIcon size={14} color={colors.textMuted} /> : null}
                  </View>
                  <Text style={styles.tileAbout} numberOfLines={3}>
                    {categoryInfo(c.id).about}
                  </Text>
                  <Text style={[styles.tileCount, n > 0 && { color: colors.text }]}>{soon ? 'Coming soon' : n ? plural(n, 'item') : 'Empty'}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <Button label="Learn a topic from the web" variant="ghost" onPress={() => router.push('/research')} />
      </ScrollView>

      <Sheet
        visible={choosing}
        title="Where does the file go?"
        onClose={() => setChoosing(false)}
        options={PLACEABLE.map((c) => ({ label: c.name, detail: c.privacy === 'sensitive' ? 'Private' : undefined, onPress: () => void actions.addFile(c.id) }))}
      />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16, flexGrow: 1 },
  actions: { flexDirection: 'row', gap: 12 },
  empty: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 8 },
  sort: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.noticeBorder,
    backgroundColor: colors.accentWash,
  },
  sortTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  tile: {
    minHeight: 118,
    padding: 14,
    gap: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  tileTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tileName: { flex: 1, fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
  tileAbout: { fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 17, color: colors.textMuted },
  tileCount: { marginTop: 'auto', fontFamily: fonts.medium, fontSize: 13, color: colors.textMuted },
}));
