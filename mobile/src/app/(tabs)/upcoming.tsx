import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, SectionList, StyleSheet, Text } from 'react-native';

import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { colors, spacing, typography } from '@/constants/theme';
import { useCategories, useCategoryColors } from '@/features/categories/hooks';
import { SyncStatusBanner } from '@/features/sync/SyncStatusBanner';
import { syncNow, useSyncStore } from '@/features/sync/syncStore';
import { OccurrenceCard } from '@/features/tasks/components/OccurrenceCard';
import { UpcomingControls } from '@/features/tasks/components/UpcomingControls';
import { useToday, useToggleOccurrence, useUpcomingEntries } from '@/features/tasks/hooks';
import {
  customRangeError,
  groupByDate,
  hasActiveFilters,
  initialUpcomingSelection,
  selectedRange,
} from '@/features/tasks/upcoming';
import { formatDisplayDate } from '@/lib/dates';

export default function UpcomingScreen() {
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
  ) : hasActiveFilters(selection.filters) ? (
    <EmptyState title="Nothing matches" message="Try other filters or reset them." />
  ) : (
    <EmptyState title="Nothing coming up" message="No tasks are scheduled in this range." />
  );

  return (
    <Screen scroll={false}>
      <SectionList
        sections={groupByDate(data ?? [])}
        keyExtractor={(entry) => entry.occurrence.id}
        // Dates scroll with their tasks; virtualization keeps a 30-day range cheap.
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={isSyncing} onRefresh={() => void syncNow()} />}
        ListHeaderComponent={
          <>
            <SyncStatusBanner />
            <UpcomingControls
              selection={selection}
              onChange={setSelection}
              today={today}
              categories={categories}
              rangeError={rangeError}
            />
          </>
        }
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

const styles = StyleSheet.create({
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  date: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
});
