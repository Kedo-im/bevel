import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LibraryList } from '../../../api/protocol';
import { useDevice } from '../../../state/device';
import { categoryInfo, isCategoryId } from '../../../ui/categories';
import { plural } from '../../../ui/format';
import { BackIcon, LockIcon } from '../../../ui/Icons';
import { Button, IconButton, Notice } from '../../../ui/kit';
import { SourceGroups, useSourceActions } from '../../../ui/SourceList';
import { fonts, makeStyles, radius, useColors, useType } from '../../../ui/theme';

/** One My Data category: what it holds, what may leave the Bevel, and adding to it. */
export default function CategoryScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client, refresh: refreshDevice } = useDevice();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ category: string }>();
  const id = isCategoryId(params.category) ? params.category : 'knowledge';
  const info = categoryInfo(id);
  const [list, setList] = useState<LibraryList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    try {
      setList(await client.library());
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Couldn’t load this category.');
    }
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

  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));
  // A Bevel from before categories sends none: everything there is Knowledge.
  const sources = list?.sources.filter((s) => (s.category ?? 'knowledge') === id) ?? [];
  const error = loadError ?? actions.error;
  const secret = info.privacy === 'secret';

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {info.name}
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
        <View style={{ gap: 10 }}>
          <Text style={type.body}>{info.about}</Text>
          <View style={styles.privacy}>
            {info.privacy === 'sensitive' || secret ? <LockIcon size={14} color={colors.textSecondary} /> : null}
            <Text style={[type.small, { flex: 1 }]}>{info.privacyNote}</Text>
          </View>
        </View>

        {secret ? (
          <Notice>The password manager is on its way. Until then, keep passwords out of notes: Bevel won’t store them here.</Notice>
        ) : (
          <>
            <View style={styles.actions}>
              <Button label="New note" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/library/[id]', params: { id: 'new', category: id } })} />
              <Button
                label={actions.uploading ? 'Adding…' : 'Add a file'}
                variant="secondary"
                style={{ flex: 1 }}
                loading={!!actions.uploading}
                onPress={() => void actions.addFile(id)}
              />
            </View>
            {id === 'knowledge' ? <Button label="Learn a topic from the web" variant="ghost" onPress={() => router.push('/research')} /> : null}
          </>
        )}
        {actions.uploading ? <Text style={[type.small, { textAlign: 'center' }]}>Reading “{actions.uploading}” on your Bevel…</Text> : null}
        {actions.notice ? <Notice>{actions.notice}</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}

        {list === null && !loadError ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 40 }} /> : null}

        {list && !sources.length && !secret ? (
          <Text style={[type.small, styles.empty]}>
            {id === 'memory' ? 'Nothing remembered yet. Soon Bevel will offer to remember what you tell it in chats, and you’ll approve each fact.' : `Nothing in ${info.name} yet.`}
          </Text>
        ) : null}

        {sources.length ? (
          <>
            <Text style={[type.small, { textAlign: 'center' }]}>{plural(sources.length, 'item')}</Text>
            <SourceGroups sources={sources} deleting={actions.deleting} onDelete={(s) => void actions.remove(s)} />
          </>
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
  actions: { flexDirection: 'row', gap: 12 },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 12, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  empty: { textAlign: 'center', paddingHorizontal: 24, paddingVertical: 24 },
}));
