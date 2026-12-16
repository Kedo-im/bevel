import { Text, View } from 'react-native';
import type { LinkKind } from '../api/protocol';
import { BluetoothIcon, CableIcon, WifiIcon } from './Icons';
import { fonts, makeStyles, radius, useColors, useType } from './theme';

const OPTIONS: { kind: LinkKind; label: string; Icon: typeof WifiIcon }[] = [
  { kind: 'wifi', label: 'Wi-Fi', Icon: WifiIcon },
  { kind: 'usb', label: 'USB-C', Icon: CableIcon },
  { kind: 'bluetooth', label: 'Bluetooth', Icon: BluetoothIcon },
];

/**
 * How the phone talks to the Bevel. Wi-Fi works today (test computer); USB-C and
 * Bluetooth are shown, disabled, until the hardware exists.
 */
export function ConnectionPicker({ active = 'wifi' }: { active?: LinkKind }) {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel="Connection">
        {OPTIONS.map(({ kind, label, Icon }) => {
          const on = kind === active;
          const available = kind === 'wifi';
          return (
            <View
              key={kind}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled: !available }}
              accessibilityLabel={available ? label : `${label}, arrives with the Bevel device`}
              style={[styles.option, on && styles.on]}
            >
              <Icon color={on ? colors.text : colors.textMuted} />
              <Text style={[styles.label, { color: on ? colors.text : colors.textMuted }]}>{label}</Text>
            </View>
          );
        })}
      </View>
      <Text style={type.small}>USB-C and Bluetooth arrive with the Bevel device. A test computer connects over Wi-Fi.</Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  group: { flexDirection: 'row', gap: 4, padding: 4, backgroundColor: colors.bg, borderRadius: radius.md },
  option: { flex: 1, height: 44, borderRadius: radius.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  on: { backgroundColor: colors.border },
  label: { fontFamily: fonts.medium, fontSize: 14 },
}));
