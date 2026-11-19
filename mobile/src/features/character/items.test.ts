import { describe, expect, it } from '@jest/globals';

import { chestAvailability, chestOddsViews, chestOpeningItems, itemLookup } from './items';
import { CATALOG } from './testFixtures';

describe('itemLookup', () => {
  it('joins an item key with its definition and rarity, tolerating unknown items', () => {
    const lookup = itemLookup(CATALOG);

    expect(lookup('oak_shield')).toMatchObject({ name: 'Oak shield', rarity: { key: 'rare' } });
    expect(lookup('future_item')).toEqual({
      definition: undefined,
      name: 'future_item',
      rarity: undefined,
    });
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
