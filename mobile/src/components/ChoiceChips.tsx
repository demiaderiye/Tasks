import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing } from '@/constants/theme';

export interface ChoiceOption<Value> {
  value: Value;
  label: string;
}

interface ChoiceChipsProps<Value> {
  label?: string;
  options: readonly ChoiceOption<Value>[];
  isSelected: (value: Value) => boolean;
  onPress: (value: Value) => void;
  error?: string;
  disabled?: boolean;
}

/** Chip row used for single-select (priority, filters) and multi-select (weekdays). */
export function ChoiceChips<Value extends string | number | null>({
  label,
  options,
  isSelected,
  onPress,
  error,
  disabled = false,
}: ChoiceChipsProps<Value>) {
  return (
    <View style={styles.container}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.row}>
        {options.map((option) => {
          const selected = isSelected(option.value);
          return (
            <Pressable
              key={String(option.value)}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => onPress(option.value)}
              style={[styles.chip, selected && styles.chipSelected, disabled && styles.disabled]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  label: { color: colors.text, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.text },
  chipTextSelected: { color: colors.primaryText, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  error: { color: colors.danger, fontSize: 13 },
});
