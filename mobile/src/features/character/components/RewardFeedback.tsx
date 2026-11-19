import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { borderWidths, colors, fontWeights, radius, spacing } from '@/constants/theme';
import { useSyncStore } from '@/features/sync/syncStore';

import { useSkillNames } from '../hooks';
import { confirmedRewardsHeading, describeReward, summarizeConfirmedRewards } from '../progression';
import { LevelUpBanner } from './LevelUpBanner';
import { RewardChips } from './RewardChips';

/**
 * Rewards the server confirmed during recent syncs. Offline completions show nothing here
 * until their sync result arrives, so unverified rewards are never presented as earned.
 */
export function RewardFeedback() {
  const rewards = useSyncStore((state) => state.rewards);
  const skillNames = useSkillNames();
  if (rewards.length === 0) return null;

  const summary = summarizeConfirmedRewards(rewards);
  const dismiss = () => useSyncStore.getState().update({ rewards: [] });

  return (
    <View style={styles.container}>
      {summary.levelUp ? (
        <LevelUpBanner
          level={summary.levelUp.level}
          attributePoints={summary.levelUp.attributePoints}
          onAllocate={() => {
            dismiss();
            router.push('/character/allocate');
          }}
        />
      ) : null}
      <View style={styles.card} accessibilityLiveRegion="polite">
        <Text style={styles.title}>{confirmedRewardsHeading(rewards)}</Text>
        <RewardChips parts={describeReward(summary, skillNames)} />
        <Pressable accessibilityRole="button" onPress={dismiss}>
          <Text style={styles.dismiss}>Dismiss</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
  },
  title: { color: colors.text, fontWeight: fontWeights.semibold },
  dismiss: { color: colors.primary, fontWeight: fontWeights.semibold },
});
