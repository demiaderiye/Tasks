import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing } from '@/constants/theme';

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
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(ratio * 100)}%` }]} />
      </View>
      {overdue > 0 ? <Text style={styles.overdue}>{overdue} overdue</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  headline: { color: colors.text, fontSize: 17, fontWeight: '600' },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: colors.chip, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: colors.success },
  overdue: { color: colors.warning, fontWeight: '600' },
});
