export const colors = {
  background: '#F6F7FB',
  surface: '#FFFFFF',
  border: '#E3E6EF',
  text: '#151826',
  textMuted: '#646B80',
  primary: '#5B4BDB',
  primaryText: '#FFFFFF',
  danger: '#D14343',
  success: '#1F9D63',
  warning: '#C77C02',
  warningSurface: '#FFF7E6',
  warningBorder: '#F3D9A4',
  chip: '#ECEAFB',
  /** Full-screen viewer backdrop and the text/icons on it. */
  overlay: '#151826',
  onOverlay: '#FFFFFF',
} as const;

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { sm: 6, md: 10, lg: 16, pill: 999 } as const;

/** Type scale (sp). Prefer the `typography` roles below; use sizes for one-off emphasis. */
export const fontSizes = {
  xs: 12,
  sm: 13,
  md: 14,
  base: 15,
  lg: 16,
  xl: 17,
  xxl: 18,
  display: 20,
  title: 22,
} as const;

export const fontWeights = { semibold: '600', bold: '700' } as const;

export const typography = {
  title: { fontSize: fontSizes.title, fontWeight: fontWeights.bold },
  heading: { fontSize: fontSizes.xl, fontWeight: fontWeights.semibold },
  body: { fontSize: fontSizes.base },
  caption: { fontSize: fontSizes.sm },
} as const;

export const borderWidths = { thin: 1, medium: 2, thick: 3, accent: 4 } as const;

/** Opacity of interaction states (pressed, dimmed while busy, disabled, faded out). */
export const opacity = { pressed: 0.8, dimmed: 0.6, disabled: 0.5, faded: 0.4 } as const;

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
