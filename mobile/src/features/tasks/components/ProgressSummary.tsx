import { Text, View } from 'react-native';

import { ProgressBar } from '@/components/ProgressBar';
import { borderWidths, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

interface ProgressSummaryProps {
  completed: number;
  scheduled: number;
  overdue: number;
}

/** Today's tasks: done, remaining and overdue (counted from the local Today list). */
export function ProgressSummary({ completed, scheduled, overdue }: ProgressSummaryProps) {
  const styles = useStyles();
  const ratio = scheduled === 0 ? 0 : completed / scheduled;
  const remaining = scheduled - completed;
  return (
    <View
      style={styles.card}
      accessibilityLabel={`${completed} of ${scheduled} done today, ${remaining} remaining, ${overdue} overdue`}
    >
      <Text style={styles.headline}>
        {completed} / {scheduled} done today
      </Text>
      <ProgressBar ratio={ratio} />
      <View style={styles.details}>
        {scheduled > 0 ? <Text style={styles.muted}>{remaining} remaining</Text> : null}
        {overdue > 0 ? <Text style={styles.overdue}>{overdue} overdue</Text> : null}
      </View>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  headline: { color: colors.text, fontSize: fontSizes.xl, fontWeight: fontWeights.semibold },
  details: { flexDirection: 'row', gap: spacing.md },
  muted: { color: colors.textMuted },
  overdue: { color: colors.warning, fontWeight: fontWeights.semibold },
}));
