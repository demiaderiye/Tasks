import { describe, expect, it } from '@jest/globals';

import type { InventoryItem } from '@/api/types';

import {
  NO_FILTERS,
  activeFilterCount,
  bonusChange,
  classContext,
  equipmentBonuses,
  equipmentEntries,
  equippedItemLooks,
  filterEquipment,
  formatBonuses,
  setItemKeys,
  suitsClass,
  wornItemKeys,
} from './equipment';
import { CATALOG } from './testFixtures';

function owned(id: string, itemKey: string, overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id,
    item_key: itemKey,
    quantity: 1,
    equipped_slot: '',
    source: 'chest',
    created_at: '2026-11-12T15:00:00Z',
    ...overrides,
  };
}

const INVENTORY = [
  owned('1', 'iron_sword', { equipped_slot: 'main_hand' }),
  owned('2', 'herb', { quantity: 3 }),
  owned('3', 'knight_armor', { equipped_slot: 'chest' }),
];
const ENTRIES = equipmentEntries(INVENTORY, CATALOG);
const FIGHTER = classContext(CATALOG, 'fighter');
const names = (entries: readonly { name: string }[]) => entries.map((entry) => entry.name);

describe('equipmentEntries', () => {
  it('lists owned rows and locked chest items: equipped, owned, then rarest first', () => {
    expect(names(ENTRIES)).toEqual([
      'Iron sword',
      "Knight's Armor",
      'Herb',
      'High Knight Gauntlets', // epic, locked
      'High Knight Sword',
      'Elven Guard Cape', // rare, locked
      'Oak shield', // rare, locked
    ]);
    expect(ENTRIES.find((entry) => entry.itemKey === 'high_knight_sword')).toMatchObject({
      id: 'locked:high_knight_sword',
      owned: false,
      item: undefined,
      foundIn: ['Golden chest'],
    });
  });

  it('keeps unknown items and never lists unobtainable ones as locked', () => {
    const entries = equipmentEntries([owned('9', 'future_item')], CATALOG);

    expect(entries[0]).toMatchObject({ name: 'future_item', owned: true, equippable: false });
    // Knight's Armor is a class outfit, in no chest: not offered as locked.
    expect(entries.some((entry) => entry.itemKey === 'knight_armor')).toBe(false);
  });
});

describe('filterEquipment', () => {
  it('combines filters', () => {
    const lockedRareArmor = {
      ...NO_FILTERS,
      category: 'armor',
      rarity: 'rare',
      ownership: 'locked' as const,
    };

    expect(names(filterEquipment(ENTRIES, lockedRareArmor, FIGHTER))).toEqual([
      'Elven Guard Cape',
      'Oak shield',
    ]);
    expect(activeFilterCount(lockedRareArmor)).toBe(3);
  });

  it('filters by slot, set and equipped state', () => {
    const equipped = filterEquipment(ENTRIES, { ...NO_FILTERS, equipped: 'equipped' }, FIGHTER);
    const mainHand = filterEquipment(ENTRIES, { ...NO_FILTERS, slot: 'main_hand' }, FIGHTER);
    const highKnight = filterEquipment(ENTRIES, { ...NO_FILTERS, itemSet: 'high_knight' }, FIGHTER);

    expect(names(equipped)).toEqual(['Iron sword', "Knight's Armor"]);
    expect(names(mainHand)).toEqual(['Iron sword', 'High Knight Sword']);
    expect(names(highKnight)).toEqual(['High Knight Gauntlets', 'High Knight Sword']);
  });

  it('shows everything without filters and nothing when they exclude all', () => {
    expect(filterEquipment(ENTRIES, NO_FILTERS, FIGHTER)).toHaveLength(ENTRIES.length);
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    expect(
      filterEquipment(ENTRIES, { ...NO_FILTERS, category: 'weapon', rarity: 'rare' }, FIGHTER),
    ).toEqual([]);
  });

  it('narrows to items suited to the class without forbidding anything server-side', () => {
    const mage = classContext(CATALOG, 'mage');
    const suited = (context: typeof mage) =>
      names(ENTRIES.filter((entry) => suitsClass(entry, context)));

    // A mage prefers staffs and does not start with the knight outfit.
    expect(suited(mage)).toEqual([
      'Herb',
      'High Knight Gauntlets',
      'Elven Guard Cape',
      'Oak shield',
    ]);
    expect(suited(FIGHTER)).toEqual(names(ENTRIES));
  });
});

describe('what is worn', () => {
  it('tries items on in place of what their slot holds', () => {
    expect(wornItemKeys(INVENTORY, CATALOG)).toEqual(['iron_sword', 'knight_armor']);
    expect(wornItemKeys(INVENTORY, CATALOG, ['high_knight_sword'])).toEqual([
      'knight_armor',
      'high_knight_sword',
    ]);
    expect(equippedItemLooks(INVENTORY, CATALOG, ['elven_guard_cape'])).toEqual([
      { top: 'knight.armor', gloves: null },
      { back: 'elven_guard.cape', mantle: 'elven_guard.cape_mantle' },
    ]);
  });

  it('ignores preview keys this release does not know', () => {
    expect(wornItemKeys(INVENTORY, CATALOG, ['future_item'])).toEqual(
      wornItemKeys(INVENTORY, CATALOG),
    );
  });

  it('collects a whole set to preview together', () => {
    expect(setItemKeys('high_knight', CATALOG)).toEqual([
      'high_knight_sword',
      'high_knight_gauntlets',
    ]);
    expect(setItemKeys('knight', CATALOG)).toEqual(['knight_armor']);
  });
});

describe('bonuses', () => {
  it('sums catalog modifiers and labels them like "+1 STR"', () => {
    const bonuses = equipmentBonuses(['iron_sword', 'oak_shield'], CATALOG);

    expect(bonuses).toEqual({ strength: 1, dexterity: -1, vitality: 2 });
    expect(formatBonuses(bonuses, CATALOG.attributes)).toEqual(['+1 STR', '-1 DEX', '+2 VIT']);
  });

  it('shows only what changes', () => {
    expect(bonusChange({ strength: 1, vitality: 2 }, { strength: 3, vitality: 2 })).toEqual({
      strength: 2,
    });
    expect(bonusChange({ strength: 1 }, {})).toEqual({ strength: -1 });
    expect(formatBonuses(bonusChange({}, {}), CATALOG.attributes)).toEqual([]);
  });

  it('still labels bonuses with a catalog cached before abbreviations existed', () => {
    expect(formatBonuses({ wisdom: 1 }, [])).toEqual(['+1 WIS']);
  });
});
