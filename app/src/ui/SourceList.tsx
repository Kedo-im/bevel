import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { BevelClient } from '../api/client';
import type { DataCategory, LibrarySource } from '../api/protocol';
import { categoryName } from './categories';
import { confirm } from './confirm';
import { plural, relativeTime } from './format';
import { TrashIcon } from './Icons';
import { Card, Eyebrow, IconButton } from './kit';
import { pickDocument } from './pickFile';
import { fonts, makeStyles, useColors } from './theme';

const KIND_LABEL: Record<LibrarySource['kind'], string> = { note: 'Note', file: 'File', pack: 'Collection document', chat: 'From a chat', web: 'Web page' };

/** Adding a file and deleting a source, shared by My Data and its category screens. */
export function useSourceActions(client: BevelClient | null, done: () => Promise<void> | void) {
  const [uploading, setUploading] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addFile = async (category: DataCategory) => {
    if (!client) return;
    setNotice(null);
    setError(null);
    try {
      const file = await pickDocument();
      if (!file) return;
      setUploading(file.name);
      const res = await client.addFile(file.name, file.data, category);
      setNotice(res.warning ?? `Added “${res.source.title}” to ${categoryName(category)} (${plural(res.source.excerpts, 'excerpt')}).`);
      await done();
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
      await done();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t delete that.');
    } finally {
      setDeleting(null);
    }
  };

  return { addFile, remove, uploading, deleting, notice, error, setError };
}

/** Sources as cards: the owner's own first, then each collection (packs, learned topics). */
export function SourceGroups({ sources, deleting, onDelete }: { sources: LibrarySource[]; deleting: string | null; onDelete: (s: LibrarySource) => void }) {
  const styles = useStyles();
  const colors = useColors();
  const groups = new Map<string, LibrarySource[]>();
  for (const s of sources) {
    const name = s.collection.kind === 'own' ? 'Yours' : s.collection.name;
    groups.set(name, [...(groups.get(name) ?? []), s]);
  }
  const ordered = [...groups].sort(([a], [b]) => (a === 'Yours' ? -1 : b === 'Yours' ? 1 : 0));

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
        <IconButton label={`Delete “${s.title}”`} onPress={() => onDelete(s)} style={styles.trash}>
          <TrashIcon />
        </IconButton>
      )}
    </View>
  );

  return (
    <>
      {ordered.map(([name, items]) => (
        <View key={name} style={{ gap: 8 }}>
          <Eyebrow>{name}</Eyebrow>
          <Card style={styles.list}>{items.map(row)}</Card>
        </View>
      ))}
    </>
  );
}

const useStyles = makeStyles((colors) => ({
  list: { padding: 4, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  open: { flex: 1, gap: 3, paddingLeft: 14, paddingRight: 4, paddingVertical: 12 },
  rowTitle: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  rowMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
  trash: { width: 44, height: 44, marginRight: 4 },
}));
