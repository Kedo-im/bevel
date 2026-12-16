/** Bevel brand tokens for the app (see brand/BRAND.md in the hand-off package). */
export const colors = {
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
  ink: '#141518',
  danger: '#FF8A7A',
  success: '#7FD1A8',
} as const;

export const fonts = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  display: 'SpaceGrotesk_600SemiBold',
  displayMedium: 'SpaceGrotesk_500Medium',
} as const;

export const radius = { sm: 10, md: 14, lg: 20, xl: 24 } as const;

export const type = {
  eyebrow: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 0.96, textTransform: 'uppercase' as const, color: colors.textMuted },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.text },
  small: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  title: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.56, color: colors.text },
  heading: { fontFamily: fonts.display, fontSize: 20, lineHeight: 25, letterSpacing: -0.2, color: colors.text },
} as const;
