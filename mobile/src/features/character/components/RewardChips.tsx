import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing } from '@/constants/theme';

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
    fontWeight: '600',
    fontSize: 13,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  muted: { color: colors.textMuted },
});
