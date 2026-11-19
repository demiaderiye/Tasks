import { StyleSheet, Text, View } from 'react-native';

import type { ReturnBonus, StreakStatus } from '@/api/types';
import { borderWidths, colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

import { describeDailyStreak, describeNextMilestone, describeReturnBonus } from '../progression';

interface StreakCardProps {
  title: string;
  status: StreakStatus;
  describe: (status: StreakStatus) => string;
}

/** Current/longest streak with the next milestone reward (all computed by the server). */
export function StreakCard({ title, status, describe }: StreakCardProps) {
  const next = describeNextMilestone(status);
  const summary = `${title}: ${describe(status)}. Longest ${status.longest}.${
    next ? ` Next milestone ${next}.` : ''
  }`;
  return (
    <View style={styles.card} accessible accessibilityLabel={summary}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.value}>{describe(status)}</Text>
      <Text style={styles.muted}>
        Longest {status.longest}
        {next ? ` · next milestone ${next}` : ' · every milestone reached'}
      </Text>
    </View>
  );
}

export function DailyStreakCard({ status }: { status: StreakStatus }) {
  return <StreakCard title="Daily streak" status={status} describe={describeDailyStreak} />;
}

export function ReturnBonusBanner({ bonus }: { bonus: ReturnBonus }) {
  return (
    <View style={styles.banner} accessibilityRole="summary">
      <Text style={styles.bannerText}>{describeReturnBonus(bonus)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xxs,
  },
  title: { color: colors.textMuted, fontWeight: fontWeights.semibold, fontSize: fontSizes.sm },
  value: { color: colors.text, fontWeight: fontWeights.bold, fontSize: fontSizes.xxl },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  banner: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warningBorder,
    borderWidth: borderWidths.thin,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  bannerText: { color: colors.text },
});
