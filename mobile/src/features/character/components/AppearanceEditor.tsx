import { StyleSheet, View } from 'react-native';

import type { Appearance, Catalog } from '@/api/types';
import { ChoiceChips } from '@/components/ChoiceChips';
import { spacing } from '@/constants/theme';

import { portraitModel } from '../appearance';
import { Portrait } from './Portrait';

interface AppearanceEditorProps {
  catalog: Pick<Catalog, 'appearance' | 'classes'>;
  classKey: string;
  value: Appearance;
  onChange: (appearance: Appearance) => void;
  disabled?: boolean;
}

/** Live portrait preview above one chip row per appearance feature. */
export function AppearanceEditor({
  catalog,
  classKey,
  value,
  onChange,
  disabled = false,
}: AppearanceEditorProps) {
  const portrait = portraitModel(value, catalog, classKey);
  return (
    <View style={styles.container}>
      <View style={styles.preview}>
        <Portrait layers={portrait.layers} size={140} accessibilityLabel={portrait.label} />
      </View>
      {catalog.appearance.map((feature) => (
        <ChoiceChips
          key={feature.key}
          label={feature.name}
          options={feature.options.map((option) => ({ value: option.key, label: option.name }))}
          isSelected={(option) => (value[feature.key] ?? feature.default) === option}
          onPress={(option) => onChange({ ...value, [feature.key]: option })}
          disabled={disabled}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.md },
  preview: { alignItems: 'center' },
});
