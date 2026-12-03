import { StyleSheet, useColorScheme } from 'react-native';

import { palettes, type ColorScheme, type Palette } from '@/constants/theme';

/**
 * The scheme the app is drawn in. React Native reports the user's override here once
 * `applyThemePreference` has set one, and the device setting otherwise, and re-renders
 * on either change.
 */
export function useActiveColorScheme(): ColorScheme {
  return useColorScheme() === 'dark' ? 'dark' : 'light';
}

/** Colors for values passed as props (icon colors, placeholders, spinners). */
export function useColors(): Palette {
  return palettes[useActiveColorScheme()];
}

/** What `StyleSheet.create` accepts. */
type StyleMap = Parameters<typeof StyleSheet.create>[0];

/**
 * A component's stylesheet written once against semantic colors. Both schemes' sheets
 * are built up front, so switching themes swaps objects instead of restyling, and every
 * instance of a component shares them.
 */
export function createThemedStyles<S extends StyleMap>(
  factory: (colors: Palette) => S & StyleMap,
): () => Readonly<S> {
  const sheets: Record<ColorScheme, Readonly<S>> = {
    light: StyleSheet.create(factory(palettes.light)),
    dark: StyleSheet.create(factory(palettes.dark)),
  };
  return function useThemedStyles() {
    return sheets[useActiveColorScheme()];
  };
}
