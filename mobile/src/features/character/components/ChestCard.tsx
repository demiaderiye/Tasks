import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { ChestDefinition } from '@/api/types';
import { Button } from '@/components/Button';
import { borderWidths, colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

import type { ChestAvailability, ChestOddsView } from '../items';

interface ChestCardProps {
  chest: ChestDefinition;
  odds: readonly ChestOddsView[];
  availability: ChestAvailability;
  opening: boolean;
  onOpen: () => void;
}

const UNAVAILABLE_REASON: Record<ChestAvailability, string | null> = {
  available: null,
  offline: 'Connect to open chests.',
  not_enough_gold: 'Not enough gold yet. Complete tasks to earn more.',
};

/** A chest bought with earned gold only. Its odds are published by the server. */
export function ChestCard({ chest, odds, availability, opening, onOpen }: ChestCardProps) {
  const [showOdds, setShowOdds] = useState(false);
  const reason = UNAVAILABLE_REASON[availability];
  return (
    <View style={styles.card}>
      <Text style={styles.name}>{chest.name}</Text>
      <Text style={styles.muted}>{chest.description}</Text>
      <Text style={styles.body}>
        {chest.gold_cost} gold · {chest.rolls} item{chest.rolls === 1 ? '' : 's'}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showOdds }}
        onPress={() => setShowOdds((shown) => !shown)}
        hitSlop={8}
      >
        <Text style={styles.link}>{showOdds ? 'Hide odds' : 'View odds'}</Text>
      </Pressable>
      {showOdds ? (
        <View style={styles.odds}>
          {odds.map((entry) => (
            <View key={entry.itemKey} style={styles.oddsRow}>
              <Text style={[styles.body, styles.oddsName]}>
                {entry.name}
                {entry.rarity ? (
                  <Text style={{ color: entry.rarity.color }}> · {entry.rarity.name}</Text>
                ) : null}
              </Text>
              <Text style={styles.body}>{entry.chancePercent}%</Text>
            </View>
          ))}
        </View>
      ) : null}
      <Button
        label={`Open for ${chest.gold_cost} gold`}
        disabled={availability !== 'available'}
        loading={opening}
        onPress={onOpen}
      />
      {reason ? <Text style={styles.muted}>{reason}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  name: { color: colors.text, fontWeight: fontWeights.bold, fontSize: fontSizes.xl },
  body: { color: colors.text },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  link: { color: colors.primary, fontWeight: fontWeights.semibold },
  odds: { gap: spacing.xs },
  oddsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  oddsName: { flexShrink: 1 },
});
