import { useEffect, useId, useRef } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import Svg, { Defs, Ellipse, LinearGradient, Polygon, RadialGradient, Rect, Stop } from 'react-native-svg';
import { fonts, makeStyles, useColors } from './theme';

const MARK = '0,0 74,0 100,26 100,100 0,100';

/** The cut-corner mark. */
export function BevelMark({ size = 22, color }: { size?: number; color?: string }) {
  const colors = useColors();
  color ??= colors.text;
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Polygon points={MARK} fill={color} />
    </Svg>
  );
}

/** Mark + "bevel" wordmark, as on the hero board. */
export function Lockup({ size = 22 }: { size?: number }) {
  const styles = useStyles();
  return (
    <View style={styles.lockup} accessibilityRole="header" accessibilityLabel="Bevel">
      <BevelMark size={size} />
      <Text style={[styles.wordmark, { fontSize: size, letterSpacing: -0.02 * size }]}>bevel</Text>
    </View>
  );
}

const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);

/**
 * The Machined device, front view (72 × 110 mm, 10 units per mm).
 * The status light glows when the device is on and pulses while it thinks.
 */
export function DeviceArt({ width = 80, lit = true, thinking = false }: { width?: number; lit?: boolean; thinking?: boolean }) {
  const colors = useColors();
  const glow = useRef(new Animated.Value(lit ? 1 : 0.1)).current;
  // Gradient ids are page-wide on the web: a copy on a hidden screen with the same ids would
  // lend this one its gradients, and those don't paint, so each drawing gets its own.
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const id = (name: string) => `${name}${uid}`;

  useEffect(() => {
    if (thinking) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(glow, { toValue: 0.3, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
          Animated.timing(glow, { toValue: 1, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: false }),
        ]),
      );
      loop.start();
      return () => loop.stop();
    }
    Animated.timing(glow, { toValue: lit ? 1 : 0.1, duration: 300, useNativeDriver: false }).start();
    return undefined;
  }, [thinking, lit, glow]);

  return (
    <Svg
      width={width}
      height={(width * 1100) / 720}
      viewBox="0 0 720 1100"
      accessibilityRole="image"
      accessibilityLabel={thinking ? 'Your Bevel, thinking' : lit ? 'Your Bevel, on' : 'Your Bevel, not connected'}
    >
      <Defs>
        <LinearGradient id={id('bvChamfer')} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#FAFBFC" />
          <Stop offset="0.22" stopColor="#C5C8CE" />
          <Stop offset="0.5" stopColor="#7A7E87" />
          <Stop offset="0.78" stopColor="#474A51" />
          <Stop offset="1" stopColor="#2C2E33" />
        </LinearGradient>
        <LinearGradient id={id('bvFace')} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#35373C" />
          <Stop offset="1" stopColor="#1A1B1E" />
        </LinearGradient>
        <RadialGradient id={id('bvGlow')} cx="0.5" cy="0.5" r="0.5">
          <Stop offset="0" stopColor="#FFB65C" stopOpacity="0.85" />
          <Stop offset="0.45" stopColor="#F4A24C" stopOpacity="0.35" />
          <Stop offset="1" stopColor="#F4A24C" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect x={0} y={0} width={720} height={1100} rx={120} fill={`url(#${id('bvChamfer')})`} />
      <Rect x={24} y={24} width={672} height={1052} rx={98} fill={`url(#${id('bvFace')})`} />
      <Polygon points="300,360 389,360 420,391 420,480 300,480" fill={colors.ink} />
      <AnimatedEllipse cx={360} cy={880} rx={170} ry={70} fill={`url(#${id('bvGlow')})`} opacity={glow} />
      <Rect x={312} y={872} width={96} height={16} rx={8} fill={lit ? '#FFC27A' : '#4A3F33'} />
    </Svg>
  );
}

const useStyles = makeStyles((colors) => ({
  lockup: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wordmark: { fontFamily: fonts.display, color: colors.text, lineHeight: undefined, includeFontPadding: false },
}));
