import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ClarifyAnswer } from '../api/clarify';
import type { ClarifyQuestion } from '../api/protocol';
import { Button, IconButton } from './kit';
import { CloseIcon } from './Icons';
import { fonts, makeStyles, radius, useColors, useType } from './theme';

/** Questions before an answer, one at a time: tap a choice, or write your own. */
export function AskCard({ questions, answers, onAnswers, onPlus, onCancel }: { questions: ClarifyQuestion[]; answers: (ClarifyAnswer | null)[]; onAnswers: (a: (ClarifyAnswer | null)[]) => void; /** A choice that's part of Bevel Plus. */ onPlus: (id: 'web' | 'ai') => void; onCancel: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const [text, setText] = useState('');
  const step = answers.length;
  const q = questions[step];
  if (!q) return null;
  const pick = (value: string | null) => {
    setText('');
    onAnswers([...answers, value ? { kind: q.kind, text: value } : null]);
  };
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.question} accessibilityRole="header" accessibilityLiveRegion="polite">
          {q.question}
        </Text>
        <IconButton label="Cancel" onPress={onCancel}>
          <CloseIcon />
        </IconButton>
      </View>
      {q.options.map((o, i) => (
        <Pressable key={o.label} accessibilityRole="button" accessibilityLabel={o.needsPlus ? `${o.label}. Part of Bevel Plus. ${o.detail ?? ''}` : o.detail ? `${o.label}. ${o.detail}` : o.label} onPress={() => (o.needsPlus ? onPlus(o.id === 'web' ? 'web' : 'ai') : pick(o.id ?? (q.kind === 'purpose' ? lower(o.label) : o.label)))} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
          <Text style={styles.number}>{i + 1}</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>{o.label}</Text>
            {o.detail ? <Text style={type.small}>{o.detail}</Text> : null}
          </View>
          {o.needsPlus ? <Text style={styles.plus}>Plus</Text> : null}
        </Pressable>
      ))}
      {q.hint ? (
      <View style={styles.row}>
        <Text style={styles.number}>{q.options.length + 1}</Text>
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => text.trim() && pick(text.trim())}
          returnKeyType="done"
          placeholder={`${q.hint}…`}
          placeholderTextColor={colors.textMuted}
          accessibilityLabel={q.hint}
          maxLength={120}
          style={styles.input}
        />
        {text.trim() ? <Button label="OK" variant="secondary" onPress={() => pick(text.trim())} /> : null}
      </View>
      ) : null}
      <View style={styles.foot}>
        <Text style={[type.small, { flex: 1 }]}>{questions.length > 1 ? `${step + 1} of ${questions.length}` : ''}</Text>
        {step ? <Button label="Back" variant="ghost" onPress={() => onAnswers(answers.slice(0, -1))} /> : null}
        <Button label="Skip" variant="ghost" onPress={() => pick(null)} />
      </View>
    </View>
  );
}

/** "Patent filing" → "patent filing", so it doesn't look like a name. "IP strategy" stays. */
const lower = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);

const useStyles = makeStyles((colors) => ({
  card: { borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  question: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22, color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  pressed: { opacity: 0.6 },
  number: { width: 26, height: 26, lineHeight: 26, borderRadius: 8, overflow: 'hidden', textAlign: 'center', backgroundColor: colors.border, color: colors.textSecondary, fontFamily: fonts.semibold, fontSize: 13 },
  label: { fontFamily: fonts.regular, fontSize: 16, color: colors.text },
  plus: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: colors.accent, color: colors.accentText, fontFamily: fonts.semibold, fontSize: 12 },
  input: { flex: 1, minHeight: 44, color: colors.text, fontFamily: fonts.regular, fontSize: 16 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
}));
