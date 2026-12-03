/**
 * The device's theme choice: System (default), Light or Dark.
 *
 * A per-device display setting, so it is not stored on the server and survives sign-out
 * (SQLite `meta` is emptied on sign-out). It lives in expo-secure-store only because that
 * store, already a dependency, reads synchronously: the choice is applied before the first
 * frame, so a dark-theme user never sees a light flash at startup.
 *
 * `Appearance.setColorScheme` makes React Native report the chosen scheme to
 * `useColorScheme` and switches the native night mode, so Alert dialogs and the date
 * pickers follow it too.
 */
import * as SecureStore from 'expo-secure-store';
import { Appearance } from 'react-native';

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'system';

export const THEME_PREFERENCE_LABELS: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

const STORAGE_KEY = 'appearance.theme';

const SCHEME_OVERRIDES: Record<ThemePreference, Parameters<typeof Appearance.setColorScheme>[0]> = {
  system: 'auto',
  light: 'light',
  dark: 'dark',
};

function isThemePreference(value: string | null): value is ThemePreference {
  return (THEME_PREFERENCES as readonly (string | null)[]).includes(value);
}

/** The stored choice; anything missing or unrecognized means the default. */
export function loadThemePreference(): ThemePreference {
  const stored = SecureStore.getItem(STORAGE_KEY);
  return isThemePreference(stored) ? stored : DEFAULT_THEME_PREFERENCE;
}

export function applyThemePreference(preference: ThemePreference): void {
  Appearance.setColorScheme(SCHEME_OVERRIDES[preference]);
}

export function saveThemePreference(preference: ThemePreference): void {
  SecureStore.setItem(STORAGE_KEY, preference);
  applyThemePreference(preference);
}
