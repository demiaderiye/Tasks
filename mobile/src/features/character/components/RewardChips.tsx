import { StyleSheet, Text, View } from 'react-native';

import { colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

/** Reward amounts as chips, e.g. "+50 XP", "+20 gold" (from progression.describeReward). */
export function RewardChips({ parts, muted = false }: { parts: string[]; muted?: boolean }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={parts.join(', ')}>
      {parts.map((part) => (
        <Text key={part} style={[styles.chip, muted && styles.muted]}>
          {part}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    backgroundColor: colors.chip,
    color: colors.primary,
    fontWeight: fontWeights.semibold,
    fontSize: fontSizes.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  muted: { color: colors.textMuted },
});
