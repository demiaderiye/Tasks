import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import { Appearance } from 'react-native';

import { applyThemePreference, loadThemePreference, saveThemePreference } from './themePreference';

const getItem = jest.mocked(SecureStore.getItem);
const setItem = jest.mocked(SecureStore.setItem);

describe('theme preference', () => {
  let setColorScheme: jest.SpiedFunction<typeof Appearance.setColorScheme>;

  beforeEach(() => {
    getItem.mockReset();
    setItem.mockReset();
    setColorScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  });

  it('defaults to the system theme on a new install', () => {
    getItem.mockReturnValue(null);
    expect(loadThemePreference()).toBe('system');
  });

  it('falls back to the system theme for an unrecognized stored value', () => {
    getItem.mockReturnValue('sepia');
    expect(loadThemePreference()).toBe('system');
  });

  it.each(['system', 'light', 'dark'] as const)('reads a stored "%s" choice', (stored) => {
    getItem.mockReturnValue(stored);
    expect(loadThemePreference()).toBe(stored);
  });

  it('persists the choice and applies it at once', () => {
    saveThemePreference('dark');

    expect(setItem).toHaveBeenCalledWith('appearance.theme', 'dark');
    expect(setColorScheme).toHaveBeenCalledWith('dark');
  });

  it.each([
    ['system', 'auto'],
    ['light', 'light'],
    ['dark', 'dark'],
  ] as const)('applies "%s" as the "%s" override', (preference, override) => {
    applyThemePreference(preference);
    expect(setColorScheme).toHaveBeenCalledWith(override);
  });
});
