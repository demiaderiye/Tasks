import { DarkTheme, DefaultTheme, type Theme } from 'expo-router';

import { palettes, type ColorScheme, type Palette } from '@/constants/theme';

// Kept apart from theme.ts so components do not import the router.
function navigationTheme(base: Theme, colors: Palette): Theme {
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.primary,
      background: colors.background,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
      notification: colors.danger,
    },
  };
}

/** Headers and the tab bar (React Navigation draws them from this theme). */
export const NAVIGATION_THEMES: Record<ColorScheme, Theme> = {
  light: navigationTheme(DefaultTheme, palettes.light),
  dark: navigationTheme(DarkTheme, palettes.dark),
};
