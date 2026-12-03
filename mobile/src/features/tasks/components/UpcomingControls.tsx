import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { Category, IsoDate } from '@/api/types';
import { BottomSheet } from '@/components/BottomSheet';
import { ChoiceChips } from '@/components/ChoiceChips';
import { DateTimeField } from '@/components/DateTimeField';
import { FilterSheet } from '@/components/FilterSheet';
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
import { countActiveFilters } from '@/lib/filters';

import {
  DEFAULT_UPCOMING_FILTERS,
  RANGE_LABELS,
  describeRangeDates,
  upcomingBounds,
  type DateRange,
  type RangeChoice,
  type ScheduleKindFilter,
  type UpcomingFilters,
  type UpcomingSelection,
  type UpcomingStatusFilter,
} from '../upcoming';
import { TaskAttributeFilters } from './TaskAttributeFilters';

const RANGE_OPTIONS = (Object.keys(RANGE_LABELS) as RangeChoice[]).map((value) => ({
  value,
  label: RANGE_LABELS[value],
}));

const KIND_OPTIONS: { value: ScheduleKindFilter; label: string }[] = [
  { value: 'all', label: 'Any type' },
  { value: 'one_time', label: 'One-time' },
  { value: 'recurring', label: 'Recurring' },
];

const STATUS_OPTIONS: { value: UpcomingStatusFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'completed', label: 'Completed early' },
  { value: 'all', label: 'All' },
];

interface UpcomingControlsProps {
  selection: UpcomingSelection;
  /** The dates `selection` covers (from `selectedRange`). */
  range: DateRange;
  onChange: (selection: UpcomingSelection) => void;
  today: IsoDate;
  categories: readonly Category[];
  /** Why the custom range cannot be shown (from `customRangeError`), if it cannot. */
  rangeError: string | null;
}

/**
 * One row above the Upcoming list: the date range and a Filters button, each opening a
 * bottom sheet. The screen owns the state, so choices survive closing the sheets.
 */
export function UpcomingControls({
  selection,
  range,
  onChange,
  today,
  categories,
  rangeError,
}: UpcomingControlsProps) {
  const styles = useStyles();
  const colors = useColors();
  const [rangeOpen, setRangeOpen] = useState(false);
  const { filters } = selection;
  const bounds = upcomingBounds(today);
  const rangeLabel = RANGE_LABELS[selection.range];
  const rangeDates = describeRangeDates(range);
  const setFilters = (changes: Partial<UpcomingFilters>) =>
    onChange({ ...selection, filters: { ...filters, ...changes } });
  const setCustom = (changes: Partial<DateRange>) =>
    onChange({ ...selection, custom: { ...selection.custom, ...changes } });
  const chooseRange = (choice: RangeChoice) => {
    onChange({ ...selection, range: choice });
    // A preset is complete in one tap; a custom range still needs its dates.
    if (choice !== 'custom') setRangeOpen(false);
  };

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Date range: ${rangeLabel}, ${rangeDates}`}
          accessibilityHint="Changes the date range"
          onPress={() => setRangeOpen(true)}
          style={({ pressed }) => [styles.rangeButton, pressed && styles.pressed]}
        >
          <Ionicons name="calendar-outline" size={fontSizes.xxl} color={colors.primary} />
          <View style={styles.rangeText}>
            <Text style={styles.rangeLabel}>{rangeLabel}</Text>
            <Text style={styles.rangeDates}>{rangeDates}</Text>
          </View>
          <Ionicons name="chevron-down" size={fontSizes.lg} color={colors.textMuted} />
        </Pressable>
        <FilterSheet
          activeCount={countActiveFilters(filters, DEFAULT_UPCOMING_FILTERS)}
          onReset={() => onChange({ ...selection, filters: DEFAULT_UPCOMING_FILTERS })}
        >
          <TaskAttributeFilters
            priority={filters.priority}
            categoryId={filters.categoryId}
            categories={categories}
            onPriorityChange={(priority) => setFilters({ priority })}
            onCategoryChange={(categoryId) => setFilters({ categoryId })}
          />
          <ChoiceChips
            label="Type"
            options={KIND_OPTIONS}
            isSelected={(value) => value === filters.kind}
            onPress={(kind) => setFilters({ kind })}
          />
          <ChoiceChips
            label="Status"
            options={STATUS_OPTIONS}
            isSelected={(value) => value === filters.status}
            onPress={(status) => setFilters({ status })}
          />
        </FilterSheet>
      </View>
      {rangeError ? (
        <Text style={styles.error} accessibilityRole="alert">
          {rangeError}
        </Text>
      ) : null}
      <BottomSheet visible={rangeOpen} title="Date range" onClose={() => setRangeOpen(false)}>
        <ChoiceChips
          options={RANGE_OPTIONS}
          isSelected={(value) => value === selection.range}
          onPress={chooseRange}
        />
        {selection.range === 'custom' ? (
          <>
            <DateTimeField
              label="From"
              mode="date"
              value={selection.custom.start}
              onChange={(start) => (start ? setCustom({ start }) : undefined)}
              clearable={false}
              minDate={bounds.start}
              maxDate={bounds.end}
            />
            <DateTimeField
              label="To"
              mode="date"
              value={selection.custom.end}
              onChange={(end) => (end ? setCustom({ end }) : undefined)}
              clearable={false}
              minDate={bounds.start}
              maxDate={bounds.end}
              error={rangeError ?? undefined}
            />
          </>
        ) : null}
      </BottomSheet>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm },
  rangeButton: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  pressed: { opacity: opacity.pressed },
  rangeText: { flex: 1 },
  rangeLabel: { color: colors.text, fontWeight: fontWeights.semibold },
  rangeDates: { color: colors.textMuted, fontSize: fontSizes.sm },
  error: { color: colors.danger, fontSize: fontSizes.sm },
}));
