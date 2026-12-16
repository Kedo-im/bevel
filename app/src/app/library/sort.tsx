import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { CategorySuggestion } from '../../api/protocol';
import { useDevice } from '../../state/device';
import { categoryInfo } from '../../ui/categories';
import { BackIcon } from '../../ui/Icons';
import { Button, Card, IconButton, Notice } from '../../ui/kit';
import { fonts, makeStyles, useColors, useType } from '../../ui/theme';

/**
 * "Sort your data": notes and files from before My Data, all in Knowledge, that look like
 * they belong elsewhere. Bevel only suggests, by fixed words; the owner moves or keeps each.
 */
export default function SortScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client } = useDevice();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<CategorySuggestion[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!client) return;
    client.categorySuggestions().then(
      (r) => setItems(r.suggestions),
      (err: Error) => setError(err.message),
    );
  }, [client]);

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));
  const done = (ids: string[]) => setItems((list) => list?.filter((s) => !ids.includes(s.sourceId)) ?? null);

  const run = async (key: string, ids: string[], work: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await work();
      done(ids);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const move = (s: CategorySuggestion) => run(`move-${s.sourceId}`, [s.sourceId], () => client!.moveSource(s.sourceId, s.category));
  const keep = (s: CategorySuggestion) => run(`keep-${s.sourceId}`, [s.sourceId], () => client!.dismissSuggestions([s.sourceId]));
  const moveAll = () =>
    run('all', items?.map((s) => s.sourceId) ?? [], async () => {
      for (const s of items ?? []) await client!.moveSource(s.sourceId, s.category);
    });

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          Sort your data
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]}>
        <Text style={type.small}>
          Everything you added before My Data is in Knowledge. These look like they belong somewhere else. Moving something into Identity, Money or Health makes it private: it’s never sent
          outside your Bevel unless you say so.
        </Text>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {items === null && !error ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 40 }} /> : null}

        {items && items.length > 1 ? <Button label={`Move all ${items.length}`} loading={busy === 'all'} disabled={!!busy} onPress={() => void moveAll()} /> : null}

        {items?.map((s) => {
          const to = categoryInfo(s.category);
          return (
            <Card key={s.sourceId} style={{ gap: 12 }}>
              <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/library/[id]', params: { id: s.sourceId } })} style={{ gap: 4 }}>
                <Text style={styles.itemTitle} numberOfLines={2}>
                  {s.title}
                </Text>
                <Text style={type.small}>Mentions {s.words.join(', ')}</Text>
              </Pressable>
              <View style={styles.row}>
                <Button label={`Move to ${to.name}`} style={styles.button} loading={busy === `move-${s.sourceId}`} disabled={!!busy} onPress={() => void move(s)} />
                <Button label="Keep in Knowledge" variant="secondary" style={styles.button} loading={busy === `keep-${s.sourceId}`} disabled={!!busy} onPress={() => void keep(s)} />
              </View>
            </Card>
          );
        })}

        {items && !items.length ? (
          <View style={styles.empty}>
            <Text style={[type.body, { textAlign: 'center' }]}>Everything’s sorted.</Text>
            <Button label="Back to My Data" variant="secondary" onPress={back} />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16, flexGrow: 1 },
  itemTitle: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  button: { flexGrow: 1, flexBasis: 150 },
  empty: { alignItems: 'center', gap: 16, paddingVertical: 32 },
}));
