import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/StatusViews';
import { palettes } from '@/constants/theme';

import { NAVIGATION_THEMES } from './navigationTheme';

// What React Native reports: the device setting, or the override the preference set.
const mockColorScheme = jest.fn<() => 'light' | 'dark' | null>();
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockColorScheme(),
}));

// The real router cannot load under Jest; only the base themes' shape matters here.
jest.mock('expo-router', () => ({
  DefaultTheme: { dark: false, colors: { primary: 'base' }, fonts: {} },
  DarkTheme: { dark: true, colors: { primary: 'base' }, fonts: {} },
}));

function textColor(text: string): unknown {
  return StyleSheet.flatten(screen.getByText(text).props.style).color;
}

describe('themed components', () => {
  beforeEach(() => {
    mockColorScheme.mockReset();
  });

  it('draws with the light palette in light mode', async () => {
    mockColorScheme.mockReturnValue('light');
    await render(<EmptyState title="Nothing here" />);
    expect(textColor('Nothing here')).toBe(palettes.light.text);
  });

  it('draws with the dark palette in dark mode', async () => {
    mockColorScheme.mockReturnValue('dark');
    await render(<EmptyState title="Nothing here" />);
    expect(textColor('Nothing here')).toBe(palettes.dark.text);
  });

  it('falls back to light when the platform reports no scheme', async () => {
    mockColorScheme.mockReturnValue(null);
    await render(<EmptyState title="Nothing here" />);
    expect(textColor('Nothing here')).toBe(palettes.light.text);
  });

  it('switches when the scheme changes while the app runs', async () => {
    mockColorScheme.mockReturnValue('light');
    const view = await render(<Button label="Save" variant="secondary" onPress={() => {}} />);
    expect(textColor('Save')).toBe(palettes.light.primary);

    mockColorScheme.mockReturnValue('dark');
    await view.rerender(<Button label="Save" variant="secondary" onPress={() => {}} />);
    expect(textColor('Save')).toBe(palettes.dark.primary);
  });
});

describe('navigation themes', () => {
  it('color headers and the tab bar from the same palettes', () => {
    expect(NAVIGATION_THEMES.light.dark).toBe(false);
    expect(NAVIGATION_THEMES.dark.dark).toBe(true);
    expect(NAVIGATION_THEMES.dark.colors).toMatchObject({
      background: palettes.dark.background,
      card: palettes.dark.surface,
      text: palettes.dark.text,
      primary: palettes.dark.primary,
    });
  });
});
