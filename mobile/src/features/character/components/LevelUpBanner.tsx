import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { colors, radius, spacing, typography } from '@/constants/theme';
import { useReducedMotion } from '@/lib/useReducedMotion';

interface LevelUpBannerProps {
  level: number;
  attributePoints: number;
  onAllocate?: () => void;
}

/**
 * Inline (non-modal) celebration, so it never blocks the task list. The pop-in is skipped
 * when the OS asks for reduced motion.
 */
export function LevelUpBanner({ level, attributePoints, onAllocate }: LevelUpBannerProps) {
  const reducedMotion = useReducedMotion();
  // State, not a ref: the animated value is created once and read during render.
  const [scale] = useState(() => new Animated.Value(0.85));

  useEffect(() => {
    if (reducedMotion) {
      scale.setValue(1);
      return;
    }
    const animation = Animated.spring(scale, { toValue: 1, friction: 4, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [reducedMotion, scale]);

  return (
    <Animated.View
      style={[styles.banner, { transform: [{ scale }] }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
    >
      <Text style={styles.title}>Level up! You reached level {level}.</Text>
      {attributePoints > 0 ? (
        <View style={styles.body}>
          <Text style={styles.text}>+{attributePoints} attribute points to spend.</Text>
          {onAllocate ? (
            <Button label="Allocate points" variant="secondary" onPress={onAllocate} />
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: colors.primary,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { ...typography.heading, color: colors.primaryText },
  body: { gap: spacing.sm },
  text: { color: colors.primaryText },
});
