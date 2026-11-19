import { router } from 'expo-router';
import { RefreshControl, StyleSheet, Text } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { colors, spacing, typography } from '@/constants/theme';
import { useCategoryColors } from '@/features/categories/hooks';
import { RewardFeedback } from '@/features/character/components/RewardFeedback';
import { DailyStreakCard, ReturnBonusBanner } from '@/features/character/components/StreakCard';
import { useCharacter, useStreaks } from '@/features/character/hooks';
import { SyncStatusBanner } from '@/features/sync/SyncStatusBanner';
import { syncNow, useSyncStore } from '@/features/sync/syncStore';
import { OccurrenceCard } from '@/features/tasks/components/OccurrenceCard';
import { ProgressSummary } from '@/features/tasks/components/ProgressSummary';
import { useToday, useTodayEntries, useToggleOccurrence } from '@/features/tasks/hooks';
import type { OccurrenceEntry } from '@/features/tasks/taskRepository';
import { formatDisplayDate } from '@/lib/dates';

export default function TodayScreen() {
  const today = useToday();
  const { data, isLoading, error, refetch } = useTodayEntries();
  const toggle = useToggleOccurrence();
  const categoryColors = useCategoryColors();
  const isSyncing = useSyncStore((state) => state.isSyncing);
  const character = useCharacter().data;
  const characterStatus = character?.status;
  const dailyStreak = useStreaks(characterStatus === 'ready').data?.data.daily;
  const returnBonus = character?.status === 'ready' ? character.sheet.return_bonus : null;

  const renderEntry = (entry: OccurrenceEntry) => (
    <OccurrenceCard
      key={entry.occurrence.id}
      entry={entry}
      today={today}
      categoryColor={entry.task.category ? categoryColors.get(entry.task.category) : null}
      onToggle={toggle}
      earnsRewards={characterStatus === 'ready'}
      onOpen={() => router.push(`/tasks/${entry.task.id}`)}
    />
  );

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={isSyncing} onRefresh={() => void syncNow()} />}
    >
      <Text style={styles.date}>{formatDisplayDate(today)}</Text>
      <SyncStatusBanner />
      <RewardFeedback />
      {returnBonus ? <ReturnBonusBanner bonus={returnBonus} /> : null}
      {characterStatus === 'none' ? (
        <Button
          label="Create your hero to earn XP"
          variant="secondary"
          onPress={() => router.push('/character')}
        />
      ) : null}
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

const styles = StyleSheet.create({
  date: { ...typography.title, color: colors.text },
  section: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
});
