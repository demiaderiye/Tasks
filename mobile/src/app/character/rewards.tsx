import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { RewardHistoryEntry } from '@/api/types';
import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { borderWidths, colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';
import { RewardChips } from '@/features/character/components/RewardChips';
import { useCatalog, useRewardHistory, useSkillNames } from '@/features/character/hooks';
import { describeReward, rewardSourceLabel } from '@/features/character/progression';

/** Reward ledger, loaded a page at a time as the list scrolls (online only). */
export default function RewardHistoryScreen() {
  const history = useRewardHistory();
  const skillNames = useSkillNames();
  const chests = useCatalog().data?.chests;
  const chestNames = new Map((chests ?? []).map((chest) => [chest.key, chest.name]));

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
        renderItem={({ item }) => (
          <RewardRow entry={item} skillNames={skillNames} chestNames={chestNames} />
        )}
      />
    </SafeAreaView>
  );
}

function RewardRow({
  entry,
  skillNames,
  chestNames,
}: {
  entry: RewardHistoryEntry;
  skillNames: ReadonlyMap<string, string>;
  chestNames: ReadonlyMap<string, string>;
}) {
  const reversed = entry.kind === 'reversal';
  const when = entry.completed_at ?? entry.created_at;
  return (
    <View style={styles.row}>
      <Text style={styles.title}>{rewardSourceLabel(entry, chestNames)}</Text>
      <Text style={styles.muted}>
        {reversed ? 'Reversed (task reopened)' : HAPPENED[entry.source_type]} ·{' '}
        {new Date(when).toLocaleDateString()}
      </Text>
      <RewardChips parts={describeReward(entry, skillNames)} muted={reversed} />
      {entry.bonus_gold > 0 ? (
        <Text style={styles.muted}>Includes {entry.bonus_gold} welcome-back bonus gold</Text>
      ) : null}
      {entry.leveled_up ? (
        <Text style={styles.level}>Reached level {entry.level_after}</Text>
      ) : null}
    </View>
  );
}

const HAPPENED: Record<RewardHistoryEntry['source_type'], string> = {
  task_completion: 'Completed',
  streak_milestone: 'Milestone reached',
  chest_opening: 'Spent',
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.sm },
  row: {
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  title: { color: colors.text, fontWeight: fontWeights.semibold, fontSize: fontSizes.lg },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  level: { color: colors.primary, fontWeight: fontWeights.semibold },
});
