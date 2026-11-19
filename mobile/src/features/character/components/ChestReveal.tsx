import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, Text, View } from 'react-native';

import { borderWidths, colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

import type { ReceivedItemView } from '../items';

interface ChestRevealProps {
  chestName: string;
  items: readonly ReceivedItemView[];
}

const STAGGER_MS = 250;

/**
 * Shows what the server rolled. The animation is decoration only (the items are already
 * owned when this renders) and is skipped when the system "reduce motion" setting is on.
 */
export function ChestReveal({ chestName, items }: ChestRevealProps) {
  const reduceMotion = useReduceMotion();
  return (
    <View style={styles.card} accessibilityLiveRegion="polite">
      <Text style={styles.title}>{chestName} opened</Text>
      {items.map((item, index) => (
        <RevealRow key={item.key} item={item} delay={index * STAGGER_MS} animate={!reduceMotion} />
      ))}
    </View>
  );
}

function RevealRow({
  item,
  delay,
  animate,
}: {
  item: ReceivedItemView;
  delay: number;
  animate: boolean;
}) {
  // State, not a ref: the animated value is created once and read during render.
  const [progress] = useState(() => new Animated.Value(animate ? 0 : 1));
  useEffect(() => {
    if (!animate) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 350,
      delay,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [animate, delay, progress]);

  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] });
  return (
    <Animated.View
      style={[
        styles.item,
        { borderColor: item.rarity?.color ?? colors.border },
        { opacity: progress, transform: [{ scale }] },
      ]}
    >
      <Text style={styles.itemName}>
        {item.name}
        {item.quantity > 1 ? ` ×${item.quantity}` : ''}
      </Text>
      {item.rarity ? (
        <Text style={[styles.rarity, { color: item.rarity.color }]}>{item.rarity.name}</Text>
      ) : null}
    </Animated.View>
  );
}

/** null until known; treated as "reduce" so nothing animates before the answer arrives. */
function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState<boolean | null>(null);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduce(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return reduce ?? true;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.chip,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { color: colors.text, fontWeight: fontWeights.bold, fontSize: fontSizes.xl },
  item: {
    backgroundColor: colors.surface,
    borderWidth: borderWidths.medium,
    borderRadius: radius.md,
    padding: spacing.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  itemName: { color: colors.text, fontWeight: fontWeights.semibold },
  rarity: { fontWeight: fontWeights.bold },
});
