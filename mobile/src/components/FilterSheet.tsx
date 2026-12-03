import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  MIN_TOUCH_SIZE,
  borderWidths,
  fontSizes,
  fontWeights,
  opacity,
  radius,
  spacing,
} from '@/constants/theme';
import { createThemedStyles, useColors } from '@/features/appearance/theme';

import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

interface FilterSheetProps {
  /** Filters differing from their defaults (see `countActiveFilters`). */
  activeCount: number;
  onReset: () => void;
  /** The screen's filter controls; they edit the screen's state directly. */
  children: ReactNode;
}

/**
 * A "Filters" button showing how many filters are on, opening the filters in a bottom
 * sheet. Shared by the task lists, so they keep one filter interface.
 */
export function FilterSheet({ activeCount, onReset, children }: FilterSheetProps) {
  const styles = useStyles();
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={activeCount > 0 ? `Filters, ${activeCount} active` : 'Filters'}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.button,
          activeCount > 0 && styles.buttonActive,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons name="options-outline" size={fontSizes.xxl} color={colors.primary} />
        <Text style={styles.label}>Filters</Text>
        {activeCount > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{activeCount}</Text>
          </View>
        ) : null}
      </Pressable>
      <BottomSheet visible={open} title="Filters" onClose={() => setOpen(false)}>
        {children}
        {activeCount > 0 ? (
          <Button label="Reset filters" variant="secondary" onPress={onReset} />
        ) : null}
      </BottomSheet>
    </>
  );
}

const useStyles = createThemedStyles((colors) => ({
  button: {
    minHeight: MIN_TOUCH_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  // An outline as well as the count, so "filtered" does not rely on color alone.
  buttonActive: { borderColor: colors.primary },
  pressed: { opacity: opacity.pressed },
  label: { color: colors.primary, fontWeight: fontWeights.semibold },
  badge: {
    minWidth: fontSizes.xxl,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  badgeText: { color: colors.primaryText, fontSize: fontSizes.xs, fontWeight: fontWeights.bold },
}));
