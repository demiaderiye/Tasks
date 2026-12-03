import { Text, View } from 'react-native';

import type { StreakStatus } from '@/api/types';
import { borderWidths, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

import { describeDailyStreak } from './format';

interface StreakCardProps {
  title: string;
  status: StreakStatus;
  describe: (status: StreakStatus) => string;
}

/** Current and longest streak (both computed by the server). */
export function StreakCard({ title, status, describe }: StreakCardProps) {
  const styles = useStyles();
  const summary = `${title}: ${describe(status)}. Longest ${status.longest}.`;
  return (
    <View style={styles.card} accessible accessibilityLabel={summary}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.value}>{describe(status)}</Text>
      <Text style={styles.muted}>Longest {status.longest}</Text>
    </View>
  );
}

export function DailyStreakCard({ status }: { status: StreakStatus }) {
  return <StreakCard title="Daily streak" status={status} describe={describeDailyStreak} />;
}

const useStyles = createThemedStyles((colors) => ({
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
}));
