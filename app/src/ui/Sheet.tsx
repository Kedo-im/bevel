import { Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, makeStyles, radius, useColors } from './theme';

export interface SheetOption {
  label: string;
  onPress: () => void;
  /** Shown in the danger colour (for example, Delete). */
  destructive?: boolean;
  /** A short line under the label. */
  detail?: string;
}

/** A small menu that slides up from the bottom. Tapping outside or Cancel closes it. */
export function Sheet({ visible, title, options, onClose }: { visible: boolean; title?: string; options: SheetOption[]; onClose: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
      <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]} accessibilityViewIsModal>
        {title ? (
          <Text style={styles.title} numberOfLines={2}>
            {title}
          </Text>
        ) : null}
        {options.map((o) => (
          <Pressable
            key={o.label}
            accessibilityRole="button"
            onPress={() => {
              onClose();
              o.onPress();
            }}
            style={({ pressed }) => [styles.option, pressed && { backgroundColor: colors.surfaceRaised }]}
          >
            <Text style={[styles.label, o.destructive && { color: colors.danger }]}>{o.label}</Text>
            {o.detail ? <Text style={styles.detail}>{o.detail}</Text> : null}
          </Pressable>
        ))}
        <Pressable accessibilityRole="button" onPress={onClose} style={({ pressed }) => [styles.option, styles.cancel, pressed && { opacity: 0.7 }]}>
          <Text style={[styles.label, { color: colors.textSecondary }]}>Cancel</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((colors) => ({
  backdrop: { flex: 1, backgroundColor: colors.backdrop },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingTop: 12,
    paddingHorizontal: 12,
  },
  title: { fontFamily: fonts.medium, fontSize: 13, color: colors.textMuted, textAlign: 'center', paddingHorizontal: 16, paddingVertical: 8 },
  option: { minHeight: 52, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.md, gap: 2 },
  label: { fontFamily: fonts.medium, fontSize: 16, color: colors.text },
  detail: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
  cancel: { marginTop: 4, borderTopWidth: 1, borderTopColor: colors.border, borderRadius: 0, alignItems: 'center' },
}));
