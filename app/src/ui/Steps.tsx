import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Phase, TimelineItem } from '../state/conversations';
import { CheckIcon } from './Icons';
import { fonts, makeStyles, radius, useColors, useType } from './theme';

/**
 * What Bevel is doing, as one line: its latest step while it works, a summary once done. A tap
 * opens the steps, and for Advanced AI exactly what was shared. A turn can have a few of these,
 * with a short note from Bevel between them, the way the Claude app shows its work.
 */
export function StepLine({ phase, active = false, since }: { phase: Phase; active?: boolean; since?: number }) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const seconds = useSeconds(active ? since : undefined);
  const label = active ? `${phase.steps[phase.steps.length - 1] ?? phase.title}${seconds >= 3 ? ` · ${seconds}s` : ''}` : phase.title;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityHint="Shows the steps" accessibilityLiveRegion="polite" onPress={() => setOpen(true)} hitSlop={6} style={({ pressed }) => [styles.line, pressed && { opacity: 0.6 }]}>
        {active ? <ActivityIndicator size="small" color={colors.accentText} style={styles.icon} /> : <View style={styles.icon}><CheckIcon size={14} color={colors.textMuted} /></View>}
        <Text style={[styles.label, active && styles.labelActive]} numberOfLines={1}>
          {label}
        </Text>
        <Text style={styles.more}>›</Text>
      </Pressable>
      <StepsSheet visible={open} phase={phase} active={active} onClose={() => setOpen(false)} />
    </>
  );
}

/** The turn so far: step lines, the owner's notes where they came in, and Bevel's notes between. */
export function Timeline({ items }: { items: TimelineItem[] }) {
  const styles = useStyles();
  return (
    <>
      {items.map((it, i) =>
        it.kind === 'steps' ? (
          <StepLine key={i} phase={it.phase} />
        ) : it.kind === 'you' ? (
          <View key={i} style={styles.you} accessibilityLabel={`Your note: ${it.text}`}>
            <Text style={styles.youText}>{it.text}</Text>
          </View>
        ) : (
          <Text key={i} style={styles.bevel}>
            {it.text}
          </Text>
        ),
      )}
    </>
  );
}

function useSeconds(since?: number): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [since]);
  return since ? Math.round((Date.now() - since) / 1000) : 0;
}

function StepsSheet({ visible, phase, active, onClose }: { visible: boolean; phase: Phase; active: boolean; onClose: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]} accessibilityViewIsModal>
        <View style={styles.grip} />
        <Text style={styles.title} accessibilityRole="header">
          {phase.title}
        </Text>
        <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
          {phase.steps.map((s, i) => (
            <View key={i} style={styles.step}>
              {active && i === phase.steps.length - 1 ? <ActivityIndicator size="small" color={colors.accentText} style={styles.icon} /> : <View style={styles.icon}><CheckIcon size={14} color={colors.accentText} /></View>}
              <Text style={[type.small, { flex: 1, color: colors.text }]}>{s.replace(/…$/, '')}</Text>
            </View>
          ))}
          {phase.shared?.length ? (
            <View style={styles.shared}>
              <Text style={styles.sharedTitle}>Shared with Advanced AI, word for word</Text>
              {phase.shared.map((s, i) => (
                <Text key={i} style={type.small}>
                  {i ? '• ' : ''}
                  {s}
                </Text>
              ))}
              {phase.hidden?.length ? <Text style={[type.small, { marginTop: 4 }]}>{phase.hidden.map((n) => `${n.token} is ${n.name}`).join(' · ')}. Only you see this.</Text> : null}
            </View>
          ) : null}
        </ScrollView>
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.close, pressed && { opacity: 0.7 }]}>
          <Text style={styles.closeText}>Close</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((colors) => ({
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, alignSelf: 'flex-start', maxWidth: '100%' },
  icon: { width: 18, alignItems: 'center' },
  label: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.textMuted },
  labelActive: { color: colors.textSecondary },
  more: { fontFamily: fonts.medium, fontSize: 16, color: colors.textMuted },
  you: { alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: colors.border, borderRadius: radius.lg, borderBottomRightRadius: 6, paddingHorizontal: 14, paddingVertical: 8 },
  youText: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, color: colors.text },
  bevel: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.text },
  backdrop: { flex: 1, backgroundColor: colors.backdrop },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, borderTopWidth: 1, borderColor: colors.border, paddingTop: 10, paddingHorizontal: 20, gap: 12 },
  grip: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border },
  title: { fontFamily: fonts.semibold, fontSize: 16, color: colors.text },
  step: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  shared: { gap: 4, marginTop: 6, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  sharedTitle: { fontFamily: fonts.medium, fontSize: 13, color: colors.textSecondary, marginBottom: 2 },
  close: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  closeText: { fontFamily: fonts.medium, fontSize: 16, color: colors.textSecondary },
}));
