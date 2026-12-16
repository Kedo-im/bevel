import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NOTE_MAX_CHARS, type LibrarySourceDetail } from '../../api/protocol';
import { useDevice } from '../../state/device';
import { confirm } from '../../ui/confirm';
import { plural, relativeTime } from '../../ui/format';
import { BackIcon } from '../../ui/Icons';
import { dismissOnScroll, keyboardBehavior } from '../../ui/keyboard';
import { Button, IconButton, Notice } from '../../ui/kit';
import { fonts, makeStyles, radius, useColors, useType } from '../../ui/theme';

/**
 * One source in the library. `id=new` writes a new note. A note opens in an editor;
 * files and pack documents are shown as read and can be deleted.
 */
export default function SourceScreen() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client, refresh: refreshDevice } = useDevice();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string }>();
  const isNew = params.id === 'new';
  const [source, setSource] = useState<LibrarySourceDetail | null>(null);
  const [loading, setLoading] = useState(!isNew);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
  const changed = isNew ? !!text.trim() : !!source && (title.trim() !== source.title || text.trim() !== source.text);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));

  const save = async () => {
    if (!client || !text.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const note = { title: title.trim() || undefined, text };
      const res = isNew ? await client.addNote(note) : await client.updateNote(params.id, note);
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

        {!loading && editing ? (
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

        {!loading && source && !editing ? (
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
  reader: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, padding: 16 },
  readerText: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.textSecondary },
}));
