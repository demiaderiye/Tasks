import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useMemo, type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  borderWidths,
  colors,
  fontSizes,
  fontWeights,
  opacity,
  radius,
  spacing,
} from '@/constants/theme';

import { itemThumbnail } from '../appearance';
import type { EquipmentEntry } from '../equipment';
import { CharacterRenderer } from './CharacterRenderer';

type IconName = ComponentProps<typeof Ionicons>['name'];

const FALLBACK_ICON: IconName = 'help-circle-outline';
const BADGE_ICON_SIZE = 12;

/** A catalog icon name this release of the icon font knows, or a neutral fallback. */
export function knownIcon(name: string | undefined): IconName {
  return name !== undefined && name in Ionicons.glyphMap ? (name as IconName) : FALLBACK_ICON;
}

interface EquipmentTileProps {
  entry: EquipmentEntry;
  size: number;
  selected: boolean;
  /** Shown when the item has no art of its own (catalog category icon). */
  icon: IconName;
  onSelect: (entry: EquipmentEntry) => void;
}

/**
 * Square tile: the item's own art (all of its pieces, nothing else) framed by the shared
 * renderer, a rarity-colored border, and equipped / locked / quantity badges. Names and
 * stats live in the details panel, so many tiles fit on screen.
 */
export const EquipmentTile = memo(function EquipmentTile({
  entry,
  size,
  selected,
  icon,
  onSelect,
}: EquipmentTileProps) {
  const thumbnail = useMemo(
    () => (entry.definition ? itemThumbnail(entry.definition.appearance) : null),
    [entry.definition],
  );
  const state = entry.equipped ? 'equipped' : entry.owned ? 'owned' : 'locked';
  const artSize = size - 2 * (spacing.xs + borderWidths.medium);
  const quantity = entry.item?.quantity ?? 1;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[entry.name, entry.rarity?.name, state].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      onPress={() => onSelect(entry)}
      style={[
        styles.tile,
        { width: size, height: size, borderColor: entry.rarity?.color ?? colors.border },
        selected && styles.selected,
      ]}
    >
      <View style={[styles.art, !entry.owned && styles.locked]}>
        {thumbnail ? (
          <CharacterRenderer appearance={thumbnail.look} size={artSize} region={thumbnail.region} />
        ) : (
          <Ionicons name={icon} size={artSize * 0.5} color={colors.textMuted} />
        )}
      </View>
      {entry.equipped ? (
        <View style={styles.equippedBadge} testID="equipped-badge">
          <Ionicons name="checkmark" size={BADGE_ICON_SIZE} color={colors.primaryText} />
        </View>
      ) : null}
      {!entry.owned ? (
        <View style={styles.lockBadge}>
          <Ionicons name="lock-closed" size={BADGE_ICON_SIZE} color={colors.textMuted} />
        </View>
      ) : null}
      {quantity > 1 ? <Text style={styles.quantity}>×{quantity}</Text> : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: borderWidths.medium,
    borderRadius: radius.md,
    padding: spacing.xs,
    overflow: 'hidden',
  },
  selected: { borderWidth: borderWidths.thick, backgroundColor: colors.chip },
  art: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  locked: { opacity: opacity.faded },
  equippedBadge: {
    position: 'absolute',
    top: spacing.xxs,
    right: spacing.xxs,
    backgroundColor: colors.primary,
    borderRadius: radius.pill,
    padding: spacing.xxs,
  },
  lockBadge: { position: 'absolute', top: spacing.xxs, right: spacing.xxs },
  quantity: {
    position: 'absolute',
    bottom: spacing.xxs,
    right: spacing.xs,
    color: colors.text,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
  },
});
