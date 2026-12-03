import { router } from 'expo-router';
import { useState } from 'react';
import { SectionList, Text } from 'react-native';

import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { ThemedRefreshControl } from '@/components/ThemedRefreshControl';
import { spacing, typography } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { useCategories, useCategoryColors } from '@/features/categories/hooks';
import { SyncStatusBanner } from '@/features/sync/SyncStatusBanner';
import { syncNow, useSyncStore } from '@/features/sync/syncStore';
import { OccurrenceCard } from '@/features/tasks/components/OccurrenceCard';
import { UpcomingControls } from '@/features/tasks/components/UpcomingControls';
import { useToday, useToggleOccurrence, useUpcomingEntries } from '@/features/tasks/hooks';
import {
  customRangeError,
  DEFAULT_UPCOMING_FILTERS,
  groupByDate,
  initialUpcomingSelection,
  selectedRange,
} from '@/features/tasks/upcoming';
import { formatDisplayDate } from '@/lib/dates';
import { countActiveFilters } from '@/lib/filters';

export default function UpcomingScreen() {
  const styles = useStyles();
  const today = useToday();
  const [selection, setSelection] = useState(() => initialUpcomingSelection(today));
  const range = selectedRange(selection, today);
  const rangeError = selection.range === 'custom' ? customRangeError(range, today) : null;
  const { data, isLoading, error, refetch } = useUpcomingEntries(
    { ...range, ...selection.filters },
    { enabled: rangeError === null },
  );
  const categories = useCategories().data ?? [];
  const categoryColors = useCategoryColors();
  const toggle = useToggleOccurrence();
  const isSyncing = useSyncStore((state) => state.isSyncing);

  // An invalid custom range is explained under the date fields.
  const emptyState = rangeError ? undefined : isLoading ? (
    <LoadingState />
  ) : error ? (
    <ErrorMessage error={error} onRetry={() => void refetch()} />
  ) : countActiveFilters(selection.filters, DEFAULT_UPCOMING_FILTERS) > 0 ? (
    <EmptyState title="Nothing matches" message="Try other filters or reset them." />
  ) : (
    <EmptyState title="Nothing coming up" message="No tasks are scheduled in this range." />
  );

  return (
    <Screen scroll={false}>
      {/* Stays in place while the list scrolls; everything else is the list. */}
      <UpcomingControls
        selection={selection}
        range={range}
        onChange={setSelection}
        today={today}
        categories={categories}
        rangeError={rangeError}
      />
      <SectionList
        sections={groupByDate(data ?? [])}
        keyExtractor={(entry) => entry.occurrence.id}
        // Dates scroll with their tasks; virtualization keeps a 30-day range cheap.
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        refreshControl={
          <ThemedRefreshControl refreshing={isSyncing} onRefresh={() => void syncNow()} />
        }
        ListHeaderComponent={<SyncStatusBanner />}
        renderSectionHeader={({ section }) => (
          <Text style={styles.date} accessibilityRole="header">
            {formatDisplayDate(section.date)}
          </Text>
        )}
        renderItem={({ item }) => (
          <OccurrenceCard
            entry={item}
            today={today}
            categoryColor={item.task.category ? categoryColors.get(item.task.category) : null}
            onToggle={toggle}
            onOpen={() => router.push(`/tasks/${item.task.id}`)}
          />
        )}
        ListEmptyComponent={emptyState}
      />
    </Screen>
  );
}

const useStyles = createThemedStyles((colors) => ({
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  date: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
}));
