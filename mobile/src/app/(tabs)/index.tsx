import { router } from 'expo-router';
import { Text } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { ThemedRefreshControl } from '@/components/ThemedRefreshControl';
import { spacing, typography } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { useCategoryColors } from '@/features/categories/hooks';
import { useWeeklyCompletion } from '@/features/progress/hooks';
import { WeeklyCompletionCard } from '@/features/progress/WeeklyCompletionCard';
import { DailyStreakCard } from '@/features/streaks/StreakCard';
import { useStreaks } from '@/features/streaks/hooks';
import { SyncStatusBanner } from '@/features/sync/SyncStatusBanner';
import { syncNow, useSyncStore } from '@/features/sync/syncStore';
import { OccurrenceCard } from '@/features/tasks/components/OccurrenceCard';
import { ProgressSummary } from '@/features/tasks/components/ProgressSummary';
import { useToday, useTodayEntries, useToggleOccurrence } from '@/features/tasks/hooks';
import type { OccurrenceEntry } from '@/features/tasks/taskRepository';
import { formatDisplayDate } from '@/lib/dates';

export default function TodayScreen() {
  const styles = useStyles();
  const today = useToday();
  const { data, isLoading, error, refetch } = useTodayEntries();
  const toggle = useToggleOccurrence();
  const categoryColors = useCategoryColors();
  const isSyncing = useSyncStore((state) => state.isSyncing);
  const pendingCount = useSyncStore((state) => state.pendingCount);
  const dailyStreak = useStreaks().data?.data.daily;
  const weekly = useWeeklyCompletion();

  const renderEntry = (entry: OccurrenceEntry) => (
    <OccurrenceCard
      key={entry.occurrence.id}
      entry={entry}
      today={today}
      categoryColor={entry.task.category ? categoryColors.get(entry.task.category) : null}
      onToggle={toggle}
      onOpen={() => router.push(`/tasks/${entry.task.id}`)}
    />
  );

  return (
    <Screen
      refreshControl={
        <ThemedRefreshControl refreshing={isSyncing} onRefresh={() => void syncNow()} />
      }
    >
      <Text style={styles.date}>{formatDisplayDate(today)}</Text>
      <SyncStatusBanner />
      {isLoading ? <LoadingState /> : null}
      {error ? <ErrorMessage error={error} onRetry={() => void refetch()} /> : null}
      {data ? (
        <>
          <ProgressSummary
            completed={data.dueToday.filter((entry) => entry.facts.isCompleted).length}
            scheduled={data.dueToday.length}
            overdue={data.overdue.length}
          />
          {dailyStreak ? <DailyStreakCard status={dailyStreak} /> : null}
          {weekly.data ? (
            <WeeklyCompletionCard
              summary={weekly.data.data}
              offlineSince={weekly.data.fromCache ? weekly.data.fetchedAt : null}
              pendingChanges={pendingCount}
            />
          ) : weekly.error ? (
            // Never estimated locally: without a server answer there is no rate to show.
            <Text style={styles.muted}>The weekly completion rate shows once you are online.</Text>
          ) : null}
          {data.overdue.length > 0 ? <Text style={styles.section}>Overdue</Text> : null}
          {data.overdue.map(renderEntry)}
          <Text style={styles.section}>Today</Text>
          {data.dueToday.length === 0 ? (
            <EmptyState title="Nothing due today" message="Add a task or enjoy the rest day." />
          ) : (
            data.dueToday.map(renderEntry)
          )}
        </>
      ) : null}
      <Button label="Add task" onPress={() => router.push('/tasks/new')} />
    </Screen>
  );
}

const useStyles = createThemedStyles((colors) => ({
  date: { ...typography.title, color: colors.text },
  section: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
  muted: { color: colors.textMuted },
}));
