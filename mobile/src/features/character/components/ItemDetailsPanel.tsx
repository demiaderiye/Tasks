import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { borderWidths, colors, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';

import type { EquipmentEntry } from '../equipment';

interface ItemDetailsPanelProps {
  entry: EquipmentEntry;
  slotName: string | undefined;
  /** The item's own bonuses ("+1 DEX"). */
  bonuses: string[];
  /** Name of the item's outfit set, when it has one. */
  setName: string | undefined;
  previewingSet: boolean;
  /** Equipment changes need the server. */
  offline: boolean;
  busy: boolean;
  error: string | undefined;
  onEquip: () => void;
  onUnequip: () => void;
  onPreviewSet: () => void;
  onClose: () => void;
}

/**
 * Details of the selected tile, with only the actions that apply: Equip/Unequip for owned
 * equipment (the server checks ownership again), where to find a locked item, and a
 * preview of its whole outfit set.
 */
export function ItemDetailsPanel({
  entry,
  slotName,
  bonuses,
  setName,
  previewingSet,
  offline,
  busy,
  error,
  onEquip,
  onUnequip,
  onPreviewSet,
  onClose,
}: ItemDetailsPanelProps) {
  const status = entry.equipped
    ? 'Equipped'
    : entry.owned
      ? 'Owned'
      : `Locked · found in ${entry.foundIn.join(', ')}`;
  const canChange = entry.owned && entry.equippable;
  return (
    <View
      style={[styles.panel, { borderLeftColor: entry.rarity?.color ?? colors.border }]}
      testID="item-details"
    >
      <View style={styles.header}>
        <Text style={styles.name} numberOfLines={1}>
          {entry.name}
        </Text>
        {entry.rarity ? (
          <Text style={[styles.rarity, { color: entry.rarity.color }]}>{entry.rarity.name}</Text>
        ) : null}
      </View>
      <Text style={styles.muted} numberOfLines={2}>
        {[slotName, bonuses.join(' ') || null, status].filter(Boolean).join(' · ')}
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {canChange && offline ? <Text style={styles.muted}>Connect to change equipment.</Text> : null}
      <View style={styles.actions}>
        {canChange && !offline ? (
          <View style={styles.action}>
            <Button
              label={entry.equipped ? 'Unequip' : 'Equip'}
              loading={busy}
              onPress={entry.equipped ? onUnequip : onEquip}
            />
          </View>
        ) : null}
        {setName ? (
          <View style={styles.action}>
            <Button
              label={previewingSet ? 'Previewing set' : `Preview ${setName}`}
              variant="secondary"
              disabled={previewingSet}
              onPress={onPreviewSet}
            />
          </View>
        ) : null}
        <View style={styles.close}>
          <Button label="Close" variant="secondary" onPress={onClose} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderLeftWidth: borderWidths.accent,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  name: { color: colors.text, fontWeight: fontWeights.semibold, fontSize: fontSizes.lg, flex: 1 },
  rarity: { fontWeight: fontWeights.bold, fontSize: fontSizes.sm },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  error: { color: colors.danger, fontSize: fontSizes.sm },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 2 },
  close: { flex: 1 },
});
