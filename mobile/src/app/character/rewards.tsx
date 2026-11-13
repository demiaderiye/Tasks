import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { RewardHistoryEntry } from '@/api/types';
import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { colors, radius, spacing } from '@/constants/theme';
import { RewardChips } from '@/features/character/components/RewardChips';
import { useRewardHistory, useSkillNames } from '@/features/character/hooks';
import { describeReward } from '@/features/character/progression';

/** Reward ledger, loaded a page at a time as the list scrolls (online only). */
export default function RewardHistoryScreen() {
  const history = useRewardHistory();
  const skillNames = useSkillNames();

  if (history.isLoading) return <LoadingState />;
  if (!history.data) {
    return <ErrorMessage error={history.error} onRetry={() => void history.refetch()} />;
  }
  const entries = history.data.pages.flatMap((page) => page.results);

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <FlatList
        data={entries}
        keyExtractor={(entry) => entry.id}
        contentContainerStyle={styles.content}
        onEndReached={() => {
          if (history.hasNextPage && !history.isFetchingNextPage) void history.fetchNextPage();
        }}
        ListEmptyComponent={
          <EmptyState title="No rewards yet" message="Complete a task to earn your first XP." />
        }
        ListFooterComponent={history.isFetchingNextPage ? <LoadingState /> : undefined}
        renderItem={({ item }) => <RewardRow entry={item} skillNames={skillNames} />}
      />
    </SafeAreaView>
  );
}

function RewardRow({
  entry,
  skillNames,
}: {
  entry: RewardHistoryEntry;
  skillNames: ReadonlyMap<string, string>;
}) {
  const reversed = entry.kind === 'reversal';
  const when = entry.completed_at ?? entry.created_at;
  return (
    <View style={styles.row}>
      <Text style={styles.title}>{entry.task_title ?? 'Task'}</Text>
      <Text style={styles.muted}>
        {reversed ? 'Reopened — reward reversed' : 'Completed'} ·{' '}
        {new Date(when).toLocaleDateString()}
      </Text>
      <RewardChips parts={describeReward(entry, skillNames)} muted={reversed} />
      {entry.leveled_up ? (
        <Text style={styles.level}>Reached level {entry.level_after}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.sm },
  row: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  title: { color: colors.text, fontWeight: '600', fontSize: 16 },
  muted: { color: colors.textMuted, fontSize: 13 },
  level: { color: colors.primary, fontWeight: '600' },
});
