import { StyleSheet, Text, View } from 'react-native';

import { ProgressBar } from '@/components/ProgressBar';
import { borderWidths, colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

interface ProgressSummaryProps {
  completed: number;
  scheduled: number;
  overdue: number;
}

export function ProgressSummary({ completed, scheduled, overdue }: ProgressSummaryProps) {
  const ratio = scheduled === 0 ? 0 : completed / scheduled;
  return (
    <View
      style={styles.card}
      accessibilityLabel={`${completed} of ${scheduled} done today, ${overdue} overdue`}
    >
      <Text style={styles.headline}>
        {completed} / {scheduled} done today
      </Text>
      <ProgressBar ratio={ratio} />
      {overdue > 0 ? <Text style={styles.overdue}>{overdue} overdue</Text> : null}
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
  headline: { color: colors.text, fontSize: fontSizes.xl, fontWeight: fontWeights.semibold },
  overdue: { color: colors.warning, fontWeight: fontWeights.semibold },
});
