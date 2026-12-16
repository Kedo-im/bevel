/**
 * Bevel brand tokens for the app (see brand/BRAND.md in the hand-off package).
 * Dark and light follow the phone's setting. The light palette comes from the Bevel App
 * mockups on bevelcomputer.com: warm white, white cards, ink text, amber the only accent.
 */
import { StyleSheet, useColorScheme } from 'react-native';

export interface Palette {
  scheme: 'dark' | 'light';
  bg: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  /** Amber as a fill: buttons, borders, bars, selection. */
  accent: string;
  accentBright: string;
  /** Amber as text or an icon on the background, dark enough to read in light mode. */
  accentText: string;
  /** A faint amber wash behind something selected or switched on. */
  accentWash: string;
  /** Text on amber, in both modes. */
  ink: string;
  danger: string;
  dangerBorder: string;
  success: string;
  /** A notice's box. */
  noticeBg: string;
  noticeBorder: string;
  /** Dims the screen behind a sheet. */
  backdrop: string;
  /** The desktop sidebar, and a row under the pointer. */
  sidebar: string;
  hover: string;
}

export const dark: Palette = {
  scheme: 'dark',
  bg: '#111214',
  surface: '#1B1C1F',
  surfaceRaised: '#232428',
  border: '#2A2C30',
  borderStrong: '#3A3C41',
  text: '#F2F2F3',
  textSecondary: '#A6A8AD',
  textMuted: '#8C8F96',
  accent: '#F0A54A',
  accentBright: '#FFC27A',
  accentText: '#F0A54A',
  accentWash: 'rgba(240,165,74,0.06)',
  ink: '#141518',
  danger: '#FF8A7A',
  dangerBorder: '#5A2E2A',
  success: '#7FD1A8',
  noticeBg: '#1F1A14',
  noticeBorder: '#4A3B26',
  backdrop: 'rgba(0,0,0,0.5)',
  sidebar: '#0C0D0F',
  hover: 'rgba(255,255,255,0.04)',
};

export const light: Palette = {
  scheme: 'light',
  bg: '#F7F6F3',
  surface: '#FFFFFF',
  surfaceRaised: '#EFEDE9',
  border: '#E4E2DD',
  borderStrong: '#CFCDC8',
  text: '#141518',
  textSecondary: '#55585E',
  textMuted: '#63666C',
  accent: '#F0A54A',
  accentBright: '#E8912A',
  accentText: '#8A5512',
  accentWash: 'rgba(240,165,74,0.10)',
  ink: '#141518',
  danger: '#B3261E',
  dangerBorder: '#E8B4AE',
  success: '#2F7A4D',
  noticeBg: '#FBF3E7',
  noticeBorder: '#EBCB9E',
  backdrop: 'rgba(20,21,24,0.32)',
  sidebar: '#EDEBE7',
  hover: 'rgba(20,21,24,0.04)',
};

/** The palette for the phone's current setting. Re-renders when it changes. */
export function useColors(): Palette {
  return useColorScheme() === 'light' ? light : dark;
}

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  display: 'SpaceGrotesk_600SemiBold',
  displayMedium: 'SpaceGrotesk_500Medium',
} as const;

export const radius = { sm: 10, md: 14, lg: 20, xl: 24 } as const;

const typeFor = (colors: Palette) =>
  ({
    eyebrow: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 0.96, textTransform: 'uppercase' as const, color: colors.textMuted },
    body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.text },
    small: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
    title: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.56, color: colors.text },
    heading: { fontFamily: fonts.display, fontSize: 20, lineHeight: 25, letterSpacing: -0.2, color: colors.text },
  }) as const;
const types = { dark: typeFor(dark), light: typeFor(light) };

/** Text styles in the current palette. */
export function useType(): ReturnType<typeof typeFor> {
  return types[useColors().scheme];
}

/**
 * A stylesheet made from the palette, once per palette:
 * `const useStyles = makeStyles((colors) => ({ … }))`, then `const styles = useStyles()` in a component.
 */
type StyleInput = Parameters<typeof StyleSheet.create>[0];
export function makeStyles<T extends StyleInput>(make: (colors: Palette) => T & StyleInput): () => Readonly<T> {
  const made: Partial<Record<Palette['scheme'], Readonly<T>>> = {};
  return function useStyles() {
    const colors = useColors();
    return (made[colors.scheme] ??= StyleSheet.create(make(colors)));
  };
}
