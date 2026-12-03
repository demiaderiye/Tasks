import { StyleSheet, View } from 'react-native';

import type { Category, IsoDate } from '@/api/types';
import { Button } from '@/components/Button';
import { ChoiceChips } from '@/components/ChoiceChips';
import { DateTimeField } from '@/components/DateTimeField';
import { spacing } from '@/constants/theme';

import {
  DEFAULT_UPCOMING_FILTERS,
  RANGE_LABELS,
  hasActiveFilters,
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
  onChange: (selection: UpcomingSelection) => void;
  today: IsoDate;
  categories: readonly Category[];
  /** Why the custom range cannot be shown (from `customRangeError`), if it cannot. */
  rangeError: string | null;
}

/** Date range and filters of the Upcoming screen; the screen owns the state. */
export function UpcomingControls({
  selection,
  onChange,
  today,
  categories,
  rangeError,
}: UpcomingControlsProps) {
  const { filters } = selection;
  const bounds = upcomingBounds(today);
  const setFilters = (changes: Partial<UpcomingFilters>) =>
    onChange({ ...selection, filters: { ...filters, ...changes } });
  const setCustom = (changes: Partial<DateRange>) =>
    onChange({ ...selection, custom: { ...selection.custom, ...changes } });

  return (
    <View style={styles.container}>
      <ChoiceChips
        options={RANGE_OPTIONS}
        isSelected={(value) => value === selection.range}
        onPress={(range) => onChange({ ...selection, range })}
        scrollable
      />
      {selection.range === 'custom' ? (
        <View style={styles.customRange}>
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
        </View>
      ) : null}
      <TaskAttributeFilters
        priority={filters.priority}
        categoryId={filters.categoryId}
        categories={categories}
        onPriorityChange={(priority) => setFilters({ priority })}
        onCategoryChange={(categoryId) => setFilters({ categoryId })}
      />
      <ChoiceChips
        options={KIND_OPTIONS}
        isSelected={(value) => value === filters.kind}
        onPress={(kind) => setFilters({ kind })}
      />
      <ChoiceChips
        options={STATUS_OPTIONS}
        isSelected={(value) => value === filters.status}
        onPress={(status) => setFilters({ status })}
      />
      {hasActiveFilters(filters) ? (
        <Button
          label="Reset filters"
          variant="secondary"
          onPress={() => onChange({ ...selection, filters: DEFAULT_UPCOMING_FILTERS })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.md },
  customRange: { gap: spacing.sm },
});
