import { StyleSheet, View } from 'react-native';

import { colors, radius } from '@/constants/theme';

interface ProgressBarProps {
  /** 0..1; values outside are clamped. */
  ratio: number;
  color?: string;
  height?: number;
  accessibilityLabel?: string;
}

export function ProgressBar({
  ratio,
  color = colors.success,
  height = 8,
  accessibilityLabel,
}: ProgressBarProps) {
  const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  return (
    <View
      // An accessibility element of its own, so screen readers announce the value.
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[styles.track, { height }]}
    >
      <View style={[styles.fill, { width: `${percent}%`, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { borderRadius: radius.pill, backgroundColor: colors.chip, overflow: 'hidden' },
  fill: { height: '100%' },
});
