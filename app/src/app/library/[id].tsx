import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NOTE_MAX_CHARS, type DataCategory, type LibrarySourceDetail } from '../../api/protocol';
import { useDevice } from '../../state/device';
import { categoryInfo, hiddenOnScreen, isCategoryId, PLACEABLE } from '../../ui/categories';
import { confirm } from '../../ui/confirm';
import { plural, relativeTime } from '../../ui/format';
import { BackIcon, ChevronRightIcon, LockIcon } from '../../ui/Icons';
import { dismissOnScroll, keyboardBehavior } from '../../ui/keyboard';
import { Button, Card, IconButton, Notice } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';
import { fonts, makeStyles, radius, useColors, useType } from '../../ui/theme';

/**
 * One item in My Data. `id=new` writes a new note (in `category`, or Knowledge). A note opens
 * in an editor; files and pack documents are shown as read and can be deleted. Any item can move
 * to another category. Text from a private category (Identity, Money, Health) stays covered
 * until the owner taps.
 */
export default function SourceScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client, refresh: refreshDevice } = useDevice();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string; category?: string }>();
  const isNew = params.id === 'new';
  const [source, setSource] = useState<LibrarySourceDetail | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newCategory, setNewCategory] = useState<DataCategory>(isCategoryId(params.category) ? params.category : 'knowledge');
  const [choosing, setChoosing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    if (!client || isNew) return;
    let live = true;
    client
      .librarySource(params.id)
      .then((s) => {
        if (!live) return;
        setSource(s);
        setTitle(s.title);
        setText(s.text);
      })
      .catch((err: Error) => live && setError(err.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // Load once per screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const editing = isNew || !!source?.editable;
  const category: DataCategory = isNew ? newCategory : (source?.category ?? 'knowledge');
  const info = categoryInfo(category);
  const covered = !isNew && !!source && hiddenOnScreen(category) && !revealed;

  const choose = async (to: DataCategory) => {
    if (isNew) return setNewCategory(to);
    if (!client || !source || to === source.category) return;
    setMoving(true);
    setError(null);
    try {
      const moved = await client.moveSource(source.id, to);
      setSource({ ...source, category: moved.category });
      setNotice(`Moved to ${categoryInfo(moved.category).name}.`);
      refreshDevice();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t move it.');
    } finally {
      setMoving(false);
    }
  };
  const changed = isNew ? !!text.trim() : !!source && (title.trim() !== source.title || text.trim() !== source.text);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));

  const save = async () => {
    if (!client || !text.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const note = { title: title.trim() || undefined, text };
      const res = isNew ? await client.addNote({ ...note, category: newCategory }) : await client.updateNote(params.id, note);
      refreshDevice();
      if (res.warning) {
        setNotice(res.warning);
        if (isNew) router.replace({ pathname: '/library/[id]', params: { id: res.source.id } });
      } else back();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That note couldn’t be saved.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!client || !source) return;
    if (!(await confirm(`Delete “${source.title}”?`, 'It will be removed from your Bevel. This can’t be undone.', 'Delete'))) return;
    setDeleting(true);
    try {
      await client.removeSource(source.id);
      refreshDevice();
      back();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t delete that.');
      setDeleting(false);
    }
  };

  const heading = isNew ? 'New note' : source?.kind === 'note' || source?.kind === 'chat' ? 'Note' : (source?.title ?? '');

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
          {heading}
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode={dismissOnScroll}>
        {loading ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 40 }} /> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {notice ? <Notice>{notice}</Notice> : null}

        {!loading && (isNew || source) ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Category: ${info.name}. Change`}
            onPress={() => setChoosing(true)}
            disabled={moving}
            style={({ pressed }) => [styles.category, pressed && { opacity: 0.7 }]}
          >
            <Text style={[type.small, { flex: 1 }]}>
              {isNew ? 'Saving in ' : 'In '}
              <Text style={{ color: colors.text, fontFamily: fonts.medium }}>{info.name}</Text>
              {info.privacy === 'sensitive' ? ' · private' : ''}
            </Text>
            {moving ? <ActivityIndicator color={colors.textMuted} /> : <Text style={[type.small, { color: colors.accentText }]}>{isNew ? 'Change' : 'Move'}</Text>}
            {moving ? null : <ChevronRightIcon size={16} color={colors.accentText} />}
          </Pressable>
        ) : null}

        {covered ? (
          <Card style={styles.cover}>
            <LockIcon size={20} color={colors.textSecondary} />
            <Text style={[type.small, { textAlign: 'center' }]}>{info.name} is private, so its text stays hidden until you choose to see it.</Text>
            <Button label="Show" variant="secondary" onPress={() => setRevealed(true)} />
          </Card>
        ) : null}

        {!loading && editing && !covered ? (
          <>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Title (optional)"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Title"
              style={[styles.input, styles.titleInput]}
              maxLength={120}
              returnKeyType="next"
            />
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder="Write what you want Bevel to know: an idea, a decision, a meeting, a number to remember…"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Note"
              style={[styles.input, styles.body]}
              multiline
              textAlignVertical="top"
              maxLength={NOTE_MAX_CHARS}
              autoFocus={isNew}
            />
            <Text style={[type.small, { color: colors.textMuted }]}>
              {source?.kind === 'chat' ? 'Saved from a chat. ' : ''}Saved on your Bevel. Bevel uses it when it answers, and cites it.
            </Text>
            <Button label={isNew ? 'Save note' : 'Save changes'} loading={saving} disabled={!changed || !text.trim()} onPress={() => void save()} />
          </>
        ) : null}

        {!loading && source && !editing && !covered ? (
          <>
            <View style={{ gap: 4 }}>
              <Text style={type.heading}>{source.title}</Text>
              <Text style={type.small}>
                {source.kind === 'pack' ? `From “${source.collection.name}”` : source.origin} · {plural(source.excerpts, 'excerpt')} · added {relativeTime(source.addedAt)}
              </Text>
            </View>
            <View style={styles.reader}>
              <Text style={styles.readerText} selectable>
                {source.text}
              </Text>
            </View>
          </>
        ) : null}

        {source ? <Button label="Delete" variant="danger" loading={deleting} onPress={() => void remove()} /> : null}
      </ScrollView>
      <Sheet
        visible={choosing}
        title={isNew ? 'Save this note in' : `Move “${source?.title ?? ''}” to`}
        onClose={() => setChoosing(false)}
        options={PLACEABLE.filter((c) => c.id !== category).map((c) => ({ label: c.name, detail: c.privacy === 'sensitive' ? 'Private' : undefined, onPress: () => void choose(c.id) }))}
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 14, flexGrow: 1 },
  input: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  titleInput: { minHeight: 52, fontFamily: fonts.medium },
  body: { minHeight: 220, lineHeight: 23 },
  category: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  cover: { alignItems: 'center', gap: 12, paddingVertical: 28 },
  reader: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, padding: 16 },
  readerText: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.textSecondary },
}));
