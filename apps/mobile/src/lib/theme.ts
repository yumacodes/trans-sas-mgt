import { Platform } from 'react-native';

/** The TST blue from the logo, and a calm, light shop palette around it. */
export const colors = {
  brand: '#2E3094',
  brandDark: '#1F2170',
  brandSoft: '#EEF0FB',
  brandTint: '#DADDF6',
  accent: '#F47230',
  ink: '#14152B',
  inkMuted: '#5D6078',
  inkSubtle: '#8D90A6',
  line: '#E6E7EF',
  canvas: '#F5F6FA',
  surface: '#FFFFFF',
  surfaceMuted: '#F0F1F6',
  success: '#0A8F3C',
  successSoft: '#E5F6EC',
  warning: '#B26B00',
  warningSoft: '#FFF3DC',
  danger: '#C8302F',
  dangerSoft: '#FCE9E9',
  white: '#FFFFFF',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28, xxxl: 40 } as const;
export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;

export const font = {
  title: { fontSize: 28, fontWeight: '700' as const, letterSpacing: -0.5, color: colors.ink },
  h2: { fontSize: 20, fontWeight: '700' as const, letterSpacing: -0.3, color: colors.ink },
  h3: { fontSize: 17, fontWeight: '600' as const, color: colors.ink },
  body: { fontSize: 15, lineHeight: 21, color: colors.ink },
  small: { fontSize: 13, lineHeight: 18, color: colors.inkMuted },
  tiny: { fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.4, color: colors.inkSubtle },
  price: { fontSize: 16, fontWeight: '700' as const, color: colors.ink, fontVariant: ['tabular-nums' as const] },
};

export const shadow = Platform.select({
  ios: { shadowColor: '#14152B', shadowOpacity: 0.07, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  default: { elevation: 2 },
});
