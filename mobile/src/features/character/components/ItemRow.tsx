import { StyleSheet, Text, View } from 'react-native';

import type { CatalogEntry } from '@/api/types';
import { Button } from '@/components/Button';
import { colors, radius, spacing } from '@/constants/theme';

import { describeModifiers, type OwnedItemView } from '../items';

interface ItemRowProps {
  view: OwnedItemView;
  attributes: readonly CatalogEntry[];
  slotNames: ReadonlyMap<string, string>;
  /** Omitted when equipment changes are unavailable (offline or unequippable). */
  onToggleEquip?: () => void;
  busy?: boolean;
  /** Another equipment change is in flight. */
  disabled?: boolean;
}

export function ItemRow({
  view,
  attributes,
  slotNames,
  onToggleEquip,
  busy = false,
  disabled = false,
}: ItemRowProps) {
  const { definition, rarity, item } = view;
  const modifiers = definition ? describeModifiers(definition.modifiers, attributes) : '';
  const slot = definition?.slot ? (slotNames.get(definition.slot) ?? definition.slot) : null;
  return (
    <View style={[styles.row, { borderLeftColor: rarity?.color ?? colors.border }]}>
      <View style={styles.header}>
        <Text style={styles.name}>
          {view.name}
          {item.quantity > 1 ? ` ×${item.quantity}` : ''}
        </Text>
        {rarity ? (
          <Text style={[styles.rarity, { color: rarity.color }]}>{rarity.name}</Text>
        ) : null}
      </View>
      {definition?.description ? <Text style={styles.muted}>{definition.description}</Text> : null}
      <Text style={styles.muted}>
        {[slot, modifiers || null, view.equipped ? 'Equipped' : null].filter(Boolean).join(' · ')}
      </Text>
      {view.equippable && onToggleEquip ? (
        <Button
          label={view.equipped ? 'Unequip' : 'Equip'}
          variant="secondary"
          loading={busy}
          disabled={disabled}
          onPress={onToggleEquip}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  name: { color: colors.text, fontWeight: '600', fontSize: 16, flexShrink: 1 },
  rarity: { fontWeight: '700', fontSize: 13 },
  muted: { color: colors.textMuted, fontSize: 13 },
});
