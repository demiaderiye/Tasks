import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Catalog } from '@/api/types';
import { Button } from '@/components/Button';
import { ChoiceChips, type ChoiceOption } from '@/components/ChoiceChips';
import { colors, radius, spacing } from '@/constants/theme';

import {
  NO_FILTERS,
  activeFilterCount,
  type EquipmentFilters,
  type EquippedFilter,
  type OwnershipFilter,
} from '../equipment';

interface EquipmentFilterBarProps {
  catalog: Pick<Catalog, 'item_categories' | 'slots' | 'rarities' | 'item_sets'>;
  filters: EquipmentFilters;
  onChange: (filters: EquipmentFilters) => void;
}

const OWNERSHIP_OPTIONS: ChoiceOption<OwnershipFilter>[] = [
  { value: 'all', label: 'Owned + locked' },
  { value: 'owned', label: 'Owned' },
  { value: 'locked', label: 'Locked' },
];

const EQUIPPED_OPTIONS: ChoiceOption<EquippedFilter>[] = [
  { value: 'all', label: 'Any state' },
  { value: 'equipped', label: 'Equipped' },
  { value: 'unequipped', label: 'Not equipped' },
];

type ClassOption = 'any' | 'mine';
const CLASS_OPTIONS: ChoiceOption<ClassOption>[] = [
  { value: 'any', label: 'Any class' },
  { value: 'mine', label: 'Suits my class' },
];

/** "Any" plus one chip per catalog entry. */
function catalogOptions(
  entries: readonly { key: string; name: string }[],
  any: string,
): ChoiceOption<string | null>[] {
  return [
    { value: null, label: any },
    ...entries.map(({ key, name }) => ({ value: key, label: name })),
  ];
}

/**
 * Category chips always visible; the other filters fold away. Every option comes from the
 * catalog (or a fixed state list), so filters never offer a slot or rarity the server
 * does not have. Filters combine; Reset clears them all.
 */
export function EquipmentFilterBar({ catalog, filters, onChange }: EquipmentFilterBarProps) {
  const [open, setOpen] = useState(false);
  const active = activeFilterCount(filters);
  const set = <Key extends keyof EquipmentFilters>(key: Key, value: EquipmentFilters[Key]) =>
    onChange({ ...filters, [key]: value });

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <View style={styles.categories}>
          <ChoiceChips
            scrollable
            options={catalogOptions(catalog.item_categories, 'All')}
            isSelected={(value) => value === filters.category}
            onPress={(value) => set('category', value)}
          />
        </View>
        <ChoiceChips
          options={[{ value: 'filters', label: active > 0 ? `Filters (${active})` : 'Filters' }]}
          isSelected={() => open || active > 0}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open ? (
        <View style={styles.panel} testID="equipment-filters">
          <ChoiceChips
            scrollable
            options={OWNERSHIP_OPTIONS}
            isSelected={(value) => value === filters.ownership}
            onPress={(value) => set('ownership', value)}
          />
          <ChoiceChips
            scrollable
            options={EQUIPPED_OPTIONS}
            isSelected={(value) => value === filters.equipped}
            onPress={(value) => set('equipped', value)}
          />
          <ChoiceChips
            scrollable
            options={catalogOptions(catalog.slots, 'Any slot')}
            isSelected={(value) => value === filters.slot}
            onPress={(value) => set('slot', value)}
          />
          <ChoiceChips
            scrollable
            options={catalogOptions(catalog.rarities, 'Any rarity')}
            isSelected={(value) => value === filters.rarity}
            onPress={(value) => set('rarity', value)}
          />
          <ChoiceChips
            scrollable
            options={catalogOptions(catalog.item_sets, 'Any set')}
            isSelected={(value) => value === filters.itemSet}
            onPress={(value) => set('itemSet', value)}
          />
          <ChoiceChips
            scrollable
            options={CLASS_OPTIONS}
            isSelected={(value) => (value === 'mine') === filters.suitsClass}
            onPress={(value) => set('suitsClass', value === 'mine')}
          />
          {active > 0 ? (
            <Button
              label="Reset filters"
              variant="secondary"
              onPress={() => onChange(NO_FILTERS)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  categories: { flex: 1 },
  panel: {
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
});
