import { router } from 'expo-router';
import { Pressable, RefreshControl, StyleSheet, Text } from 'react-native';

import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { colors, opacity, spacing, typography } from '@/constants/theme';
import { describeTaskStreak } from '@/features/streaks/format';
import { useStreaks } from '@/features/streaks/hooks';
import { DailyStreakCard, StreakCard } from '@/features/streaks/StreakCard';

export default function StreaksScreen() {
  const { data, isLoading, isRefetching, error, refetch } = useStreaks();

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />}
    >
      {isLoading ? <LoadingState /> : null}
      {error ? <ErrorMessage error={error} onRetry={() => void refetch()} /> : null}
      {data ? (
        <>
          {data.fromCache ? (
            <Text style={styles.muted}>
              Offline · showing streaks from {new Date(data.fetchedAt).toLocaleString()}
            </Text>
          ) : null}
          <DailyStreakCard status={data.data.daily} />
          <Text style={styles.section}>Recurring tasks</Text>
          {data.data.tasks.length === 0 ? (
            <EmptyState
              title="No recurring tasks"
              message="Repeat a task daily or weekly to build a streak."
            />
          ) : (
            data.data.tasks.map((entry) => (
              <Pressable
                key={entry.task_id}
                accessibilityRole="button"
                onPress={() => router.push(`/tasks/${entry.task_id}`)}
                style={({ pressed }) => pressed && styles.pressed}
              >
                <StreakCard title={entry.task_title} status={entry} describe={describeTaskStreak} />
              </Pressable>
            ))
          )}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
  muted: { color: colors.textMuted },
  pressed: { opacity: opacity.pressed },
});
