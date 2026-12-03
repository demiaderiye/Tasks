import { useState } from 'react';

import { ChoiceChips } from '@/components/ChoiceChips';

import {
  THEME_PREFERENCES,
  THEME_PREFERENCE_LABELS,
  loadThemePreference,
  saveThemePreference,
  type ThemePreference,
} from './themePreference';

const OPTIONS = THEME_PREFERENCES.map((value) => ({
  value,
  label: THEME_PREFERENCE_LABELS[value],
}));

/** System / Light / Dark; applies at once and is remembered on this device. */
export function ThemePreferencePicker() {
  const [preference, setPreference] = useState<ThemePreference>(loadThemePreference);
  return (
    <ChoiceChips
      label="Theme"
      options={OPTIONS}
      isSelected={(value) => value === preference}
      onPress={(value) => {
        saveThemePreference(value);
        setPreference(value);
      }}
    />
  );
}
