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
  chip: '#ECEAFB',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { sm: 6, md: 10, lg: 16, pill: 999 } as const;

export const typography = {
  title: { fontSize: 22, fontWeight: '700' },
  heading: { fontSize: 17, fontWeight: '600' },
  body: { fontSize: 15 },
  caption: { fontSize: 13 },
} as const;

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
