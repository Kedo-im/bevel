import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { AlertIcon } from './Icons';
import { fonts, makeStyles, radius, useColors, useType, type Palette } from './theme';

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Eyebrow({ children }: { children: ReactNode }) {
  const type = useType();
  return <Text style={type.eyebrow}>{children}</Text>;
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const v = variants(colors)[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: off, busy: loading }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.button, v.box, pressed && !off && { opacity: 0.85 }, off && { opacity: 0.5 }, style]}
    >
      {loading ? <ActivityIndicator color={v.text.color} /> : icon}
      <Text style={[styles.buttonText, v.text]}>{label}</Text>
    </Pressable>
  );
}

const variants = (colors: Palette): Record<Variant, { box: ViewStyle; text: { color: string } }> => ({
  primary: { box: { backgroundColor: colors.accent }, text: { color: colors.ink } },
  secondary: { box: { borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: 'transparent' }, text: { color: colors.text } },
  ghost: { box: { backgroundColor: 'transparent', paddingHorizontal: 8 }, text: { color: colors.textSecondary } },
  danger: { box: { borderWidth: 1, borderColor: colors.dangerBorder, backgroundColor: 'transparent' }, text: { color: colors.danger } },
});

export function IconButton({ onPress, label, children, style }: { onPress: () => void; label: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.iconButton, pressed && { opacity: 0.7 }, style]}
    >
      {children}
    </Pressable>
  );
}

export function StatusDot({ tone }: { tone: 'on' | 'busy' | 'off' | 'wait' }) {
  const colors = useColors();
  const styles = useStyles();
  const bg = tone === 'on' ? colors.accent : tone === 'busy' ? colors.accentBright : tone === 'wait' ? colors.textMuted : colors.danger;
  return <View style={[styles.dot, { backgroundColor: bg }]} />;
}

export function Notice({ children, tone = 'warn' }: { children: ReactNode; tone?: 'warn' | 'error' }) {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  return (
    <View style={[styles.notice, tone === 'error' && { borderColor: colors.dangerBorder }]} accessibilityRole="alert">
      <AlertIcon color={tone === 'error' ? colors.danger : colors.accentText} />
      <Text style={[type.small, { flex: 1, color: tone === 'error' ? colors.danger : colors.text }]}>{children}</Text>
    </View>
  );
}

/** An icon, a short state and one line about it. For states that need more words than a Row fits. */
export function StatusLine({ icon, title, children, active = false }: { icon: ReactNode; title: string; children: ReactNode; active?: boolean }) {
  const styles = useStyles();
  const type = useType();
  return (
    <View style={styles.statusLine} accessible>
      <View style={[styles.statusIcon, active && styles.statusIconOn]}>{icon}</View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.statusTitle}>{title}</Text>
        <Text style={type.small}>{children}</Text>
      </View>
    </View>
  );
}

export function Row({ label, value }: { label: string; value: ReactNode }) {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  return (
    <View style={styles.row}>
      <Text style={[type.small, { flexShrink: 0 }]}>{label}</Text>
      {typeof value === 'string' ? (
        <Text style={[type.small, { color: colors.text, flex: 1, textAlign: 'right' }]} numberOfLines={2}>
          {value}
        </Text>
      ) : (
        value
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.xl, padding: 20, gap: 10 },
  button: { minHeight: 48, paddingHorizontal: 18, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  buttonText: { fontFamily: fonts.semibold, fontSize: 15 },
  iconButton: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.noticeBorder, backgroundColor: colors.noticeBg },
  statusLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingVertical: 4 },
  statusIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceRaised },
  statusIconOn: { backgroundColor: 'rgba(240,165,74,0.14)' },
  statusTitle: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22, color: colors.text },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, minHeight: 28 },
}));
