/**
 * Semantic colors. Both palettes have the same keys, so components name a role (never a
 * shade) and get the right value for the active scheme through `useColors` /
 * `createThemedStyles` (features/appearance/theme.ts). Text roles keep at least 4.5:1
 * contrast against `background`, `surface` and `chip` in both schemes (theme.test.ts).
 */
const lightColors = {
  background: '#F6F7FB',
  surface: '#FFFFFF',
  border: '#E3E6EF',
  text: '#151826',
  textMuted: '#5E6579',
  primary: '#5B4BDB',
  /** Text and icons on `primary`, `danger` and `success` fills. */
  primaryText: '#FFFFFF',
  danger: '#C43C3C',
  success: '#17804F',
  warning: '#9E6100',
  warningSurface: '#FFF7E6',
  warningBorder: '#F3D9A4',
  /** Selected-but-quiet surfaces: secondary buttons, progress tracks. */
  chip: '#ECEAFB',
  /** Dims the screen behind a bottom sheet. */
  overlay: 'rgba(21, 24, 38, 0.45)',
};

export type Palette = typeof lightColors;
export type ColorToken = keyof Palette;

const darkColors: Palette = {
  background: '#0F1117',
  surface: '#1A1D27',
  border: '#2F3444',
  text: '#E7E9F0',
  textMuted: '#A3A9BB',
  primary: '#A99FF8',
  primaryText: '#16132E',
  danger: '#F28B8B',
  success: '#5CCB95',
  warning: '#EDB352',
  warningSurface: '#2A2214',
  warningBorder: '#5A461C',
  chip: '#2A2745',
  overlay: 'rgba(0, 0, 0, 0.6)',
};

export type ColorScheme = 'light' | 'dark';

export const palettes: Record<ColorScheme, Palette> = { light: lightColors, dark: darkColors };

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { md: 10, lg: 16, pill: 999 } as const;

/** Smallest tappable size (dp), Android's accessibility guideline. */
export const MIN_TOUCH_SIZE = 48;

/** Type scale (sp). Prefer the `typography` roles below; use sizes for one-off emphasis. */
export const fontSizes = {
  xs: 12,
  sm: 13,
  base: 15,
  lg: 16,
  xl: 17,
  xxl: 18,
  title: 22,
} as const;

export const fontWeights = { semibold: '600', bold: '700' } as const;

export const typography = {
  title: { fontSize: fontSizes.title, fontWeight: fontWeights.bold },
  heading: { fontSize: fontSizes.xl, fontWeight: fontWeights.semibold },
  body: { fontSize: fontSizes.base },
  caption: { fontSize: fontSizes.sm },
} as const;

export const borderWidths = { thin: 1, thick: 3 } as const;

/** Opacity of interaction states (pressed, dimmed while busy, disabled). */
export const opacity = { pressed: 0.8, dimmed: 0.6, disabled: 0.5 } as const;

/** Category colors offered in the picker; the API accepts any #RRGGBB. */
export const CATEGORY_COLORS = [
  '#5B4BDB',
  '#22C55E',
  '#0EA5E9',
  '#F59E0B',
  '#EF4444',
  '#EC4899',
  '#14B8A6',
  '#6B7280',
] as const;

/** What screen readers say for each picker color. */
export const CATEGORY_COLOR_NAMES: Record<(typeof CATEGORY_COLORS)[number], string> = {
  '#5B4BDB': 'Purple',
  '#22C55E': 'Green',
  '#0EA5E9': 'Blue',
  '#F59E0B': 'Amber',
  '#EF4444': 'Red',
  '#EC4899': 'Pink',
  '#14B8A6': 'Teal',
  '#6B7280': 'Gray',
};
