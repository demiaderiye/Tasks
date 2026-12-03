import { View } from 'react-native';

import { radius } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

const TRACK_HEIGHT = 8;

interface ProgressBarProps {
  /** 0..1; values outside are clamped. */
  ratio: number;
  accessibilityLabel?: string;
}

export function ProgressBar({ ratio, accessibilityLabel }: ProgressBarProps) {
  const styles = useStyles();
  const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  return (
    <View
      // An accessibility element of its own, so screen readers announce the value.
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={styles.track}
    >
      <View style={[styles.fill, { width: `${percent}%` }]} />
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  track: {
    height: TRACK_HEIGHT,
    borderRadius: radius.pill,
    backgroundColor: colors.chip,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: colors.success },
}));
