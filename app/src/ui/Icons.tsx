import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useColors } from './theme';

export interface IconProps {
  size?: number;
  color?: string;
}

const stroke = (color: string, width = 1.8) => ({
  stroke: color,
  strokeWidth: width,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  fill: 'none',
});

export function SettingsIcon({ size = 20, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M4 7h10" {...s} />
      <Path d="M18 7h2" {...s} />
      <Circle cx={16} cy={7} r={2} {...s} />
      <Path d="M4 17h4" {...s} />
      <Path d="M12 17h8" {...s} />
      <Circle cx={10} cy={17} r={2} {...s} />
    </Svg>
  );
}

export function BackIcon({ size = 22, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M15 5l-7 7 7 7" {...stroke(color, 2)} />
    </Svg>
  );
}

export function SendIcon({ size = 20, color }: IconProps) {
  const colors = useColors();
  color ??= colors.ink;
  const s = stroke(color, 2);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 19V5" {...s} />
      <Path d="M5 12l7-7 7 7" {...s} />
    </Svg>
  );
}

export function StopIcon({ size = 18, color }: IconProps) {
  const colors = useColors();
  color ??= colors.ink;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={6} y={6} width={12} height={12} rx={2.5} fill={color} />
    </Svg>
  );
}

export function LockIcon({ size = 16, color }: IconProps) {
  const colors = useColors();
  color ??= colors.textSecondary;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={4} y={11} width={16} height={10} rx={2} {...s} />
      <Path d="M8 11V7a4 4 0 0 1 8 0v4" {...s} />
    </Svg>
  );
}

export function WifiIcon({ size = 16, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M2.5 9a14 14 0 0 1 19 0" {...s} />
      <Path d="M5.5 12.5a9.5 9.5 0 0 1 13 0" {...s} />
      <Path d="M8.5 16a5 5 0 0 1 7 0" {...s} />
      <Circle cx={12} cy={19.5} r={1} fill={color} />
    </Svg>
  );
}

export function BluetoothIcon({ size = 16, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M7 7l10 10-5 5V2l5 5L7 17" {...stroke(color)} />
    </Svg>
  );
}

export function CableIcon({ size = 16, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M9 2v5" {...s} />
      <Path d="M15 2v5" {...s} />
      <Path d="M6 7h12v4a6 6 0 0 1-12 0z" {...s} />
      <Path d="M12 17v5" {...s} />
    </Svg>
  );
}

export function NewChatIcon({ size = 20, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 20h9" {...s} />
      <Path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" {...s} />
    </Svg>
  );
}

export function ScanIcon({ size = 20, color }: IconProps) {
  const colors = useColors();
  color ??= colors.ink;
  const s = stroke(color, 2);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M3 8V5a2 2 0 0 1 2-2h3" {...s} />
      <Path d="M16 3h3a2 2 0 0 1 2 2v3" {...s} />
      <Path d="M21 16v3a2 2 0 0 1-2 2h-3" {...s} />
      <Path d="M8 21H5a2 2 0 0 1-2-2v-3" {...s} />
      <Path d="M7 12h10" {...s} />
    </Svg>
  );
}

export function ThumbIcon({ size = 18, color, down = false }: IconProps & { down?: boolean }) {
  const colors = useColors();
  color ??= colors.textMuted;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" style={down ? { transform: [{ rotate: '180deg' }] } : undefined}>
      <Path d="M7 10v11H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3z" {...s} />
      <Path d="M7 10l4-7a2.5 2.5 0 0 1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.3l-1.3 8a2 2 0 0 1-2 1.7H7" {...s} />
    </Svg>
  );
}

export function GlobeIcon({ size = 18, color }: IconProps) {
  const colors = useColors();
  color ??= colors.textMuted;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={9} {...s} />
      <Path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" {...s} />
    </Svg>
  );
}

export function LibraryIcon({ size = 18, color }: IconProps) {
  const colors = useColors();
  color ??= colors.textMuted;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z M5 18a2 2 0 0 1 2-2h11 M9 8h5" {...s} />
    </Svg>
  );
}

export function CloseIcon({ size = 22, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  const s = stroke(color, 2);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M6 6l12 12M18 6L6 18" {...s} />
    </Svg>
  );
}

export function TrashIcon({ size = 20, color }: IconProps) {
  const colors = useColors();
  color ??= colors.textSecondary;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M4 7h16" {...s} />
      <Path d="M9 7V4.5h6V7" {...s} />
      <Path d="M6 7l1 13h10l1-13" {...s} />
      <Path d="M10 11v5M14 11v5" {...s} />
    </Svg>
  );
}

export function ChevronRightIcon({ size = 18, color }: IconProps) {
  const colors = useColors();
  color ??= colors.textMuted;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M9 5l7 7-7 7" {...stroke(color, 2)} />
    </Svg>
  );
}

export function AlertIcon({ size = 18, color }: IconProps) {
  const colors = useColors();
  color ??= colors.accentText;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 3l10 18H2z" {...s} />
      <Path d="M12 10v5" {...s} />
      <Circle cx={12} cy={18} r={0.9} fill={color} />
    </Svg>
  );
}

export function CheckIcon({ size = 16, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M5 12.5l4.5 4.5L19 7.5" {...stroke(color, 2.6)} />
    </Svg>
  );
}

export function HomeIcon({ size = 20, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M4 11 12 4.5l8 6.5V20H4z" {...stroke(color)} />
    </Svg>
  );
}

export function ChatsIcon({ size = 20, color }: IconProps) {
  const colors = useColors();
  color ??= colors.text;
  const s = stroke(color);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M4.5 6h15M4.5 12h15M4.5 18h9" {...s} />
    </Svg>
  );
}
