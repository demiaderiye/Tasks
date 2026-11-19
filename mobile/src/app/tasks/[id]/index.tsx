import { router, Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { confirmAction } from '@/components/confirmAction';
import { EmptyState, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { DIFFICULTY_LABELS, PRIORITY_LABELS } from '@/constants/tasks';
import { borderWidths, colors, radius, spacing, typography } from '@/constants/theme';
import { useCategories } from '@/features/categories/hooks';
import { StreakCard } from '@/features/character/components/StreakCard';
import { useCharacter, useStreaks } from '@/features/character/hooks';
import { describeTaskStreak } from '@/features/character/progression';
import { OccurrenceCard } from '@/features/tasks/components/OccurrenceCard';
import { describeSchedule } from '@/features/tasks/format';
import {
  useTask,
  useTaskActions,
  useTaskHistory,
  useTaskOccurrences,
  useToday,
  useToggleOccurrence,
} from '@/features/tasks/hooks';
import type { OccurrenceEntry } from '@/features/tasks/taskRepository';
import { formatDisplayDate } from '@/lib/dates';

const UPCOMING_LIMIT = 5;

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = useToday();
  const { data: task, isLoading } = useTask(id);
  const occurrences = useTaskOccurrences(id).data ?? [];
  const history = useTaskHistory(id);
  const categories = useCategories().data ?? [];
  const toggle = useToggleOccurrence();
  const { update } = useTaskActions();
  const hasCharacter = useCharacter().data?.status === 'ready';
  // Streaks exist for recurring tasks only; one-off tasks have no entry.
  const streak = useStreaks(hasCharacter).data?.data.tasks.find((entry) => entry.task_id === id);

  if (isLoading) return <LoadingState />;
  if (!task) return <EmptyState title="Task not found" message="It may have been removed." />;

  const category = categories.find((candidate) => candidate.id === task.category);
  // Current and next few occurrences; older ones appear in the history below.
  const actionable = occurrences.filter(isCurrentOrUpcoming(today)).slice(0, UPCOMING_LIMIT);
  const localCompleted = occurrences.filter((entry) => entry.facts.isCompleted).reverse();

  const toggleArchived = async () => {
    const archiving = task.is_active;
    const confirmed =
      !archiving ||
      (await confirmAction({
        title: 'Archive task?',
        message: 'It disappears from your lists. History is kept and you can restore it.',
        confirmLabel: 'Archive',
        destructive: true,
      }));
    if (confirmed) update.mutate({ task, changes: { is_active: !archiving } });
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: task.title }} />
      <View style={styles.card}>
        <Text style={styles.title}>{task.title}</Text>
        {task.description ? <Text style={styles.body}>{task.description}</Text> : null}
        <Detail label="Schedule" value={describeSchedule(task)} />
        <Detail label="Priority" value={PRIORITY_LABELS[task.priority]} />
        <Detail
          label="Difficulty"
          value={`${task.difficulty} · ${DIFFICULTY_LABELS[task.difficulty] ?? ''}`}
        />
        <Detail label="Category" value={category?.name ?? 'None'} />
        {!task.is_active ? <Detail label="Status" value="Archived" /> : null}
      </View>

      {streak ? (
        <StreakCard title="Task streak" status={streak} describe={describeTaskStreak} />
      ) : null}

      {task.is_active && actionable.length > 0 ? (
        <>
          <Text style={styles.section}>Up next</Text>
          {actionable.map((entry) => (
            <OccurrenceCard
              key={entry.occurrence.id}
              entry={entry}
              today={today}
              categoryColor={category?.color}
              onToggle={toggle}
              onOpen={() => undefined}
              showDate
            />
          ))}
        </>
      ) : null}

      <Text style={styles.section}>Completion history</Text>
      {history.data ? (
        history.data.results.length === 0 ? (
          <Text style={styles.muted}>No completions yet.</Text>
        ) : (
          history.data.results.map((completion) => (
            <Text key={completion.id} style={styles.historyRow}>
              {completion.scheduled_for ? formatDisplayDate(completion.scheduled_for) : 'Anytime'}
              {' — completed '}
              {new Date(completion.completed_at).toLocaleString()}
              {completion.reopened_at ? ' (reopened)' : ''}
            </Text>
          ))
        )
      ) : (
        // Offline (or still loading): fall back to what this device knows.
        <>
          <Text style={styles.muted}>Showing history stored on this device.</Text>
          {localCompleted.map((entry) => (
            <Text key={entry.occurrence.id} style={styles.historyRow}>
              {entry.occurrence.scheduled_for
                ? formatDisplayDate(entry.occurrence.scheduled_for)
                : 'Anytime'}
              {' — completed'}
            </Text>
          ))}
        </>
      )}

      <Button
        label="Edit"
        variant="secondary"
        onPress={() => router.push(`/tasks/${task.id}/edit`)}
      />
      <Button
        label={task.is_active ? 'Archive' : 'Restore'}
        variant={task.is_active ? 'danger' : 'secondary'}
        loading={update.isPending}
        onPress={() => void toggleArchived()}
      />
    </Screen>
  );
}

function isCurrentOrUpcoming(today: string) {
  return (entry: OccurrenceEntry) => {
    if (entry.state === 'overdue' || entry.state === 'unscheduled') return true;
    const date = entry.occurrence.scheduled_for;
    return entry.state !== 'missed' && date !== null && date >= today;
  };
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.body}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { ...typography.title, color: colors.text },
  section: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
  body: { color: colors.text },
  muted: { color: colors.textMuted },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  historyRow: { color: colors.text, paddingVertical: spacing.xs },
});
