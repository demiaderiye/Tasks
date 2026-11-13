import { describe, expect, it } from '@jest/globals';

import type { InventoryItem } from '@/api/types';

import {
  chestAvailability,
  chestOddsViews,
  chestOpeningItems,
  describeModifiers,
  ownedItemViews,
} from './items';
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

describe('ownedItemViews', () => {
  it('lists equipped items first, then by rarity, and keeps unknown items', () => {
    const views = ownedItemViews(
      [
        owned('1', 'herb', { quantity: 3 }),
        owned('2', 'oak_shield'),
        owned('3', 'iron_sword', { equipped_slot: 'main_hand' }),
        owned('4', 'future_item'),
      ],
      CATALOG,
    );

    expect(views.map((view) => view.name)).toEqual([
      'Iron sword',
      'Oak shield',
      'Herb',
      'future_item',
    ]);
    expect(views.map((view) => view.equippable)).toEqual([true, true, false, false]);
    expect(views[0]!.equipped).toBe(true);
  });
});

describe('describeModifiers', () => {
  it('lists non-zero modifiers in attribute order with signs', () => {
    expect(describeModifiers({ vitality: 2, dexterity: -1 }, CATALOG.attributes)).toBe(
      '-1 Dexterity, +2 Vitality',
    );
    expect(describeModifiers({}, CATALOG.attributes)).toBe('');
  });
});

describe('chests', () => {
  const chest = CATALOG.chests[0]!;

  it('shows the published odds, most likely first', () => {
    expect(chestOddsViews(chest, CATALOG).map((odds) => [odds.name, odds.chancePercent])).toEqual([
      ['Herb', 70],
      ['Oak shield', 30],
    ]);
  });

  it('explains why a chest cannot be opened', () => {
    expect(chestAvailability(chest, 100, false)).toBe('available');
    expect(chestAvailability(chest, 99, false)).toBe('not_enough_gold');
    expect(chestAvailability(chest, 500, true)).toBe('offline');
  });

  it('keeps repeated rolls of one item apart', () => {
    const items = chestOpeningItems(
      {
        items: [
          { item_key: 'herb', quantity: 1 },
          { item_key: 'herb', quantity: 1 },
        ],
      },
      CATALOG,
    );

    expect(items.map((item) => item.key)).toEqual(['herb-0', 'herb-1']);
    expect(items[0]!.rarity?.name).toBe('Common');
  });
});
