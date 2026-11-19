import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import type { CharacterSheet } from '@/api/types';
import { ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { colors, fontSizes, spacing } from '@/constants/theme';
import { sanitizeAppearance, withEquipment } from '@/features/character/appearance';
import { CharacterGate } from '@/features/character/components/CharacterGate';
import { CharacterViewer } from '@/features/character/components/CharacterViewer';
import { EquipmentFilterBar } from '@/features/character/components/EquipmentFilterBar';
import { EquipmentGrid } from '@/features/character/components/EquipmentGrid';
import {
  EquipmentPreviewPanel,
  type BonusComparison,
} from '@/features/character/components/EquipmentPreviewPanel';
import { ItemDetailsPanel } from '@/features/character/components/ItemDetailsPanel';
import {
  NO_FILTERS,
  bonusChange,
  classContext,
  equipmentBonuses,
  equipmentEntries,
  equippedItemLooks,
  filterEquipment,
  formatBonuses,
  setItemKeys,
  wornItemKeys,
  type EquipmentEntry,
} from '@/features/character/equipment';
import { useCatalog, useEquipment, useInventory } from '@/features/character/hooks';

/** Share of the window height for the full-body preview, within these bounds (pt). */
const PREVIEW_HEIGHT_SHARE = 0.24;
const PREVIEW_MIN = 130;
const PREVIEW_MAX = 240;
/** Five tiles per row from this window width (pt), four below it. */
const WIDE_WINDOW = 420;
const GRID_GAP = spacing.sm;

export default function EquipmentScreen() {
  return <CharacterGate>{(character) => <Equipment sheet={character.sheet} />}</CharacterGate>;
}

function Equipment({ sheet }: { sheet: CharacterSheet }) {
  const inventory = useInventory();
  const catalog = useCatalog();
  const { equip, unequip } = useEquipment();
  const { width, height } = useWindowDimensions();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  // Items tried on in the preview only; equipping is always a server request.
  const [previewKeys, setPreviewKeys] = useState<string[]>([]);
  const [viewerOpen, setViewerOpen] = useState(false);

  const appearance = useMemo(() => sanitizeAppearance(sheet.appearance), [sheet.appearance]);
  const owned = inventory.data?.data;
  const view = useMemo(() => {
    if (!owned || !catalog.data) return null;
    const entries = equipmentEntries(owned, catalog.data);
    const current = wornItemKeys(owned, catalog.data);
    const tried = wornItemKeys(owned, catalog.data, previewKeys);
    const currentBonuses = equipmentBonuses(current, catalog.data);
    const triedBonuses = equipmentBonuses(tried, catalog.data);
    const comparison: BonusComparison | undefined =
      previewKeys.length > 0
        ? {
            preview: formatBonuses(triedBonuses, catalog.data.attributes),
            change: formatBonuses(
              bonusChange(currentBonuses, triedBonuses),
              catalog.data.attributes,
            ),
          }
        : undefined;
    return {
      entries,
      visible: filterEquipment(entries, filters, classContext(catalog.data, sheet.character_class)),
      look: withEquipment(appearance, equippedItemLooks(owned, catalog.data, previewKeys)),
      equipped: formatBonuses(currentBonuses, catalog.data.attributes),
      comparison,
    };
  }, [owned, catalog.data, previewKeys, filters, appearance, sheet.character_class]);

  const select = useCallback((entry: EquipmentEntry) => {
    setSelectedId(entry.id);
    // Selecting tries the item on; already-equipped items need no preview.
    setPreviewKeys(entry.equippable && !entry.equipped ? [entry.itemKey] : []);
  }, []);

  if (inventory.isLoading || catalog.isLoading) return <LoadingState />;
  if (!inventory.data || !catalog.data || !view) {
    const failed = inventory.data ? catalog : inventory;
    return <ErrorMessage error={failed.error} onRetry={() => void failed.refetch()} />;
  }

  const { fromCache, fetchedAt } = inventory.data;
  const selected = view.entries.find((entry) => entry.id === selectedId);
  const itemSet = catalog.data.item_sets.find((set) => set.key === selected?.definition?.item_set);
  const setKeys = itemSet ? setItemKeys(itemSet.key, catalog.data) : [];
  const previewingSet =
    setKeys.length > 0 &&
    setKeys.length === previewKeys.length &&
    setKeys.every((key) => previewKeys.includes(key));
  const previewName = previewingSet
    ? itemSet?.name
    : catalog.data.items.find((item) => item.key === previewKeys[0])?.name;
  const columns = width >= WIDE_WINDOW ? 5 : 4;
  const tileSize = (width - 2 * spacing.lg - (columns - 1) * GRID_GAP) / columns;
  const previewSize = Math.round(
    Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, height * PREVIEW_HEIGHT_SHARE)),
  );
  const changeEquipment = (action: typeof equip | typeof unequip, itemId: string) =>
    action.mutate(itemId, { onSuccess: () => setPreviewKeys([]) });
  const error = equip.error ?? unequip.error;

  return (
    <Screen scroll={false}>
      <EquipmentPreviewPanel
        look={view.look}
        size={previewSize}
        accessibilityLabel={previewName ? `Preview with ${previewName}` : sheet.name}
        equipped={view.equipped}
        comparison={view.comparison}
        onExpand={() => setViewerOpen(true)}
        onResetPreview={previewKeys.length > 0 ? () => setPreviewKeys([]) : undefined}
      />
      {fromCache ? (
        <Text style={styles.muted}>
          Offline · items from {new Date(fetchedAt).toLocaleString()}. Previews still work.
        </Text>
      ) : null}
      <EquipmentFilterBar catalog={catalog.data} filters={filters} onChange={setFilters} />
      <View style={styles.grid}>
        <EquipmentGrid
          entries={view.visible}
          categories={catalog.data.item_categories}
          selectedId={selectedId}
          onSelect={select}
          columns={columns}
          tileSize={tileSize}
          emptyTitle={view.entries.length === 0 ? 'No items yet' : 'No matching items'}
          emptyMessage={
            view.entries.length === 0
              ? 'Open a chest with earned gold to find gear.'
              : 'Change or reset the filters to see more.'
          }
        />
      </View>
      {selected ? (
        <ItemDetailsPanel
          entry={selected}
          slotName={catalog.data.slots.find((slot) => slot.key === selected.definition?.slot)?.name}
          bonuses={formatBonuses(
            equipmentBonuses([selected.itemKey], catalog.data),
            catalog.data.attributes,
          )}
          setName={itemSet?.name}
          previewingSet={previewingSet}
          offline={fromCache}
          busy={equip.isPending || unequip.isPending}
          error={error ? userFacingMessage(error) : undefined}
          onEquip={() => selected.item && changeEquipment(equip, selected.item.id)}
          onUnequip={() => selected.item && changeEquipment(unequip, selected.item.id)}
          onPreviewSet={() => setPreviewKeys(setKeys)}
          onClose={() => {
            setSelectedId(undefined);
            setPreviewKeys([]);
          }}
        />
      ) : null}
      <CharacterViewer
        visible={viewerOpen}
        look={view.look}
        caption={previewName ? `Previewing ${previewName}` : sheet.name}
        onClose={() => setViewerOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { flex: 1 },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
});
