import { Pressable, ScrollView, Text, View } from 'react-native';

import {
  MIN_TOUCH_SIZE,
  borderWidths,
  fontSizes,
  fontWeights,
  opacity,
  radius,
  spacing,
} from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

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
  /** One scrollable row instead of wrapping (for long option lists). */
  scrollable?: boolean;
}

/** Chip row used for single-select (priority, filters) and multi-select (weekdays). */
export function ChoiceChips<Value extends string | number | null>({
  label,
  options,
  isSelected,
  onPress,
  error,
  disabled = false,
  scrollable = false,
}: ChoiceChipsProps<Value>) {
  const styles = useStyles();
  const chips = options.map((option) => {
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
        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
      </Pressable>
    );
  });
  return (
    <View style={styles.container}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      {scrollable ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={[styles.row, styles.noWrap]}>{chips}</View>
        </ScrollView>
      ) : (
        <View style={styles.row}>{chips}</View>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { gap: spacing.xs },
  label: { color: colors.text, fontWeight: fontWeights.semibold },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  noWrap: { flexWrap: 'nowrap' },
  chip: {
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.text },
  chipTextSelected: { color: colors.primaryText, fontWeight: fontWeights.semibold },
  disabled: { opacity: opacity.disabled },
  error: { color: colors.danger, fontSize: fontSizes.sm },
}));
