import { useCallback, useMemo } from 'react';
import { FlatList, StyleSheet, type ListRenderItem } from 'react-native';

import type { ItemCategoryDefinition } from '@/api/types';
import { EmptyState } from '@/components/StatusViews';
import { spacing } from '@/constants/theme';

import type { EquipmentEntry } from '../equipment';
import { EquipmentTile, knownIcon } from './EquipmentTile';

interface EquipmentGridProps {
  entries: readonly EquipmentEntry[];
  categories: readonly ItemCategoryDefinition[];
  selectedId: string | undefined;
  onSelect: (entry: EquipmentEntry) => void;
  columns: number;
  tileSize: number;
  emptyTitle: string;
  emptyMessage: string;
}

const GAP = spacing.sm;

/**
 * The only scrolling part of the equipment screen: a virtualized grid of tiles, so the
 * character preview above stays in view and only visible rows are mounted.
 */
export function EquipmentGrid({
  entries,
  categories,
  selectedId,
  onSelect,
  columns,
  tileSize,
  emptyTitle,
  emptyMessage,
}: EquipmentGridProps) {
  const icons = useMemo(
    () => new Map(categories.map((category) => [category.key, knownIcon(category.icon)])),
    [categories],
  );
  const renderItem = useCallback<ListRenderItem<EquipmentEntry>>(
    ({ item }) => (
      <EquipmentTile
        entry={item}
        size={tileSize}
        selected={item.id === selectedId}
        icon={icons.get(item.definition?.category ?? '') ?? knownIcon(undefined)}
        onSelect={onSelect}
      />
    ),
    [tileSize, selectedId, icons, onSelect],
  );
  const rowHeight = tileSize + GAP;

  return (
    <FlatList
      // A new column count needs a fresh list (FlatList cannot change it in place).
      key={columns}
      testID="equipment-grid"
      accessibilityLabel="Items"
      data={entries}
      keyExtractor={(entry) => entry.id}
      renderItem={renderItem}
      numColumns={columns}
      extraData={selectedId}
      columnWrapperStyle={columns > 1 ? styles.row : undefined}
      contentContainerStyle={styles.content}
      initialNumToRender={columns * 4}
      maxToRenderPerBatch={columns * 2}
      windowSize={5}
      removeClippedSubviews
      // With several columns FlatList lays out rows: `index` is a row index here.
      getItemLayout={(_, index) => ({ length: rowHeight, offset: rowHeight * index, index })}
      ListEmptyComponent={<EmptyState title={emptyTitle} message={emptyMessage} />}
    />
  );
}

const styles = StyleSheet.create({
  row: { gap: GAP },
  content: { gap: GAP, paddingBottom: spacing.md },
});
