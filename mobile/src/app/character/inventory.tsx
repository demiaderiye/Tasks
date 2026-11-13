import { RefreshControl, StyleSheet, Text } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { colors } from '@/constants/theme';
import { CharacterGate } from '@/features/character/components/CharacterGate';
import { ItemRow } from '@/features/character/components/ItemRow';
import { useCatalog, useEquipment, useInventory } from '@/features/character/hooks';
import { ownedItemViews } from '@/features/character/items';

export default function InventoryScreen() {
  return <CharacterGate>{() => <Inventory />}</CharacterGate>;
}

function Inventory() {
  const inventory = useInventory();
  const catalog = useCatalog();
  const { equip, unequip } = useEquipment();

  if (inventory.isLoading || catalog.isLoading) return <LoadingState />;
  if (!inventory.data || !catalog.data) {
    const failed = inventory.data ? catalog : inventory;
    return <ErrorMessage error={failed.error} onRetry={() => void failed.refetch()} />;
  }

  const { data: items, fromCache, fetchedAt } = inventory.data;
  const views = ownedItemViews(items, catalog.data);
  const slotNames = new Map(catalog.data.slots.map((slot) => [slot.key, slot.name]));
  const busyId = equip.isPending ? equip.variables : unequip.isPending ? unequip.variables : null;
  const error = equip.error ?? unequip.error;

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={inventory.isRefetching}
          onRefresh={() => void inventory.refetch()}
        />
      }
    >
      {fromCache ? (
        <Text style={styles.muted}>
          Offline · showing items from {new Date(fetchedAt).toLocaleString()}. Connect to change
          equipment.
        </Text>
      ) : (
        <Text style={styles.muted}>
          Equipment adds to your attributes without changing their base values.
        </Text>
      )}
      {error ? <Text style={styles.error}>{userFacingMessage(error)}</Text> : null}
      {views.length === 0 ? (
        <EmptyState title="No items yet" message="Open a chest with earned gold to find gear." />
      ) : (
        views.map((view) => (
          <ItemRow
            key={view.item.id}
            view={view}
            attributes={catalog.data.attributes}
            slotNames={slotNames}
            busy={busyId === view.item.id}
            disabled={busyId !== null}
            onToggleEquip={
              fromCache ? undefined : () => (view.equipped ? unequip : equip).mutate(view.item.id)
            }
          />
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.textMuted },
  error: { color: colors.danger },
});
