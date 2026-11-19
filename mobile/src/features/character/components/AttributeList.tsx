import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ATTRIBUTES, type Attribute, type AttributeValues, type CatalogEntry } from '@/api/types';
import {
  borderWidths,
  colors,
  fontSizes,
  fontWeights,
  opacity,
  radius,
  spacing,
} from '@/constants/theme';

interface AttributeListProps {
  values: AttributeValues;
  /** Equipment modifiers shown on top of the base values (display mode). */
  bonuses?: AttributeValues;
  /** Catalog names and descriptions; falls back to the attribute key. */
  definitions?: readonly CatalogEntry[];
  /** Allocation mode: previewed points per attribute plus the +/- handlers. */
  preview?: AttributeValues;
  canIncrease?: (attribute: Attribute) => boolean;
  onAdjust?: (attribute: Attribute, delta: 1 | -1) => void;
}

/**
 * Primary attributes; with `onAdjust` it doubles as the allocation editor. Equipment
 * bonuses are displayed separately because allocation only ever changes base values.
 */
export function AttributeList({
  values,
  bonuses,
  definitions = [],
  preview,
  canIncrease,
  onAdjust,
}: AttributeListProps) {
  const byKey = new Map(definitions.map((definition) => [definition.key, definition]));
  return (
    <View style={styles.list}>
      {ATTRIBUTES.map((attribute) => {
        const definition = byKey.get(attribute);
        const name = definition?.name ?? attribute;
        const added = preview?.[attribute] ?? 0;
        const bonus = bonuses?.[attribute] ?? 0;
        const total = values[attribute] + added + bonus;
        return (
          <View key={attribute} style={styles.row}>
            <View style={styles.label}>
              <Text style={styles.name}>{name}</Text>
              {definition?.description ? (
                <Text style={styles.description}>{definition.description}</Text>
              ) : null}
            </View>
            {onAdjust ? (
              <View style={styles.stepper}>
                <StepButton
                  symbol="−"
                  accessibilityLabel={`Remove a point from ${name}`}
                  disabled={added === 0}
                  onPress={() => onAdjust(attribute, -1)}
                />
                <StepButton
                  symbol="+"
                  accessibilityLabel={`Add a point to ${name}`}
                  disabled={!(canIncrease?.(attribute) ?? true)}
                  onPress={() => onAdjust(attribute, 1)}
                />
              </View>
            ) : null}
            <Text
              style={styles.value}
              accessibilityLabel={
                bonus !== 0
                  ? `${name} ${total}, including ${bonus} from equipment`
                  : `${name} ${total}`
              }
            >
              {total}
              {added > 0 ? <Text style={styles.added}> (+{added})</Text> : null}
              {bonus !== 0 ? (
                <Text style={styles.bonus}>
                  {' '}
                  ({bonus > 0 ? '+' : ''}
                  {bonus} gear)
                </Text>
              ) : null}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

interface StepButtonProps {
  symbol: string;
  accessibilityLabel: string;
  disabled: boolean;
  onPress: () => void;
}

function StepButton({ symbol, accessibilityLabel, disabled, onPress }: StepButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={[styles.stepButton, disabled && styles.disabled]}
    >
      <Text style={styles.stepText}>{symbol}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  label: { flex: 1 },
  name: { color: colors.text, fontWeight: fontWeights.semibold, fontSize: fontSizes.lg },
  description: { color: colors.textMuted, fontSize: fontSizes.sm },
  value: {
    color: colors.text,
    fontWeight: fontWeights.bold,
    fontSize: fontSizes.xxl,
    minWidth: 40,
    textAlign: 'right',
  },
  added: { color: colors.success, fontSize: fontSizes.md },
  bonus: { color: colors.primary, fontSize: fontSizes.sm },
  stepper: { flexDirection: 'row', gap: spacing.sm },
  stepButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.chip,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { color: colors.primary, fontSize: fontSizes.display, fontWeight: fontWeights.bold },
  disabled: { opacity: opacity.faded },
});
