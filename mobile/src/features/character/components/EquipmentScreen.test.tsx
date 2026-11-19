/**
 * The equipment screen (app/character/inventory.tsx) against fixture data. The character
 * hooks are replaced so no network or SQLite is involved; everything else is real.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and events are async.
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import type { InventoryItem } from '@/api/types';
import EquipmentScreen from '@/app/character/inventory';

const mockEquip = jest.fn();
const mockUnequip = jest.fn();
const mockState = { inventory: [] as InventoryItem[], fromCache: false };

jest.mock('@/features/character/hooks', () => {
  // Loaded lazily: jest.mock factories run before the test file's imports.
  const fixtures = jest.requireActual<typeof import('../testFixtures')>('../testFixtures');
  return {
    useCharacter: () => ({
      isLoading: false,
      data: {
        status: 'ready',
        sheet: fixtures.SHEET,
        fromCache: false,
        fetchedAt: '2026-11-12T15:00:00Z',
      },
    }),
    useCatalog: () => ({ isLoading: false, data: fixtures.CATALOG }),
    useInventory: () => ({
      isLoading: false,
      data: {
        data: mockState.inventory,
        fromCache: mockState.fromCache,
        fetchedAt: '2026-11-12T15:00:00Z',
      },
    }),
    useEquipment: () => ({
      equip: { mutate: mockEquip, isPending: false, error: null },
      unequip: { mutate: mockUnequip, isPending: false, error: null },
    }),
  };
});

function owned(id: string, itemKey: string, equippedSlot = ''): InventoryItem {
  return {
    id,
    item_key: itemKey,
    quantity: 1,
    equipped_slot: equippedSlot,
    source: 'chest',
    created_at: '2026-11-12T15:00:00Z',
  };
}

const tile = (label: string) => screen.getByRole('button', { name: label });
const heroImage = () => screen.getByRole('image', { name: /^(Aria|Preview with .*)$/ });

beforeEach(() => {
  mockEquip.mockClear();
  mockUnequip.mockClear();
  mockState.inventory = [
    owned('1', 'iron_sword', 'main_hand'),
    owned('2', 'knight_armor', 'chest'),
    owned('3', 'oak_shield'),
  ];
  mockState.fromCache = false;
});

describe('Equipment screen', () => {
  it('shows items as tiles beside a pinned character with compact bonuses', async () => {
    await render(<EquipmentScreen />);

    expect(within(screen.getByTestId('equipment-grid')).getAllByRole('button')).toHaveLength(6);
    expect(tile('Iron sword, Common, equipped')).toBeTruthy();
    expect(tile('High Knight Sword, Epic, locked')).toBeTruthy();
    expect(screen.getAllByTestId('equipped-badge')).toHaveLength(2);
    expect(screen.getByLabelText('Equipped: +1 STR')).toBeTruthy();
    expect(heroImage().props.accessibilityLabel).toBe('Aria');
  });

  it('previews a selected item with the stat change, and Reset restores the outfit', async () => {
    await render(<EquipmentScreen />);

    await fireEvent.press(tile('Oak shield, Rare, owned'));

    expect(heroImage().props.accessibilityLabel).toBe('Preview with Oak shield');
    expect(screen.getByLabelText('Change: -1 DEX, +2 VIT')).toBeTruthy();
    expect(within(screen.getByTestId('item-details')).getByText('Oak shield')).toBeTruthy();
    expect(mockEquip).not.toHaveBeenCalled(); // previewing never equips

    await fireEvent.press(screen.getByRole('button', { name: 'Reset preview' }));

    expect(heroImage().props.accessibilityLabel).toBe('Aria');
    expect(screen.queryByTestId('bonus-change')).toBeNull();
  });

  it('equips an owned item through the server and unequips an equipped one', async () => {
    await render(<EquipmentScreen />);

    await fireEvent.press(tile('Oak shield, Rare, owned'));
    await fireEvent.press(screen.getByRole('button', { name: 'Equip' }));
    await fireEvent.press(tile('Iron sword, Common, equipped'));
    await fireEvent.press(screen.getByRole('button', { name: 'Unequip' }));

    expect(mockEquip).toHaveBeenCalledWith('3', expect.anything());
    expect(mockUnequip).toHaveBeenCalledWith('1', expect.anything());
  });

  it('lets a locked item be previewed, with its whole set, but never equipped', async () => {
    await render(<EquipmentScreen />);

    await fireEvent.press(tile('High Knight Sword, Epic, locked'));

    const details = within(screen.getByTestId('item-details'));
    expect(details.getByText(/Locked · found in Golden chest/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Equip' })).toBeNull();
    expect(screen.getByLabelText('Change: -1 STR')).toBeTruthy(); // replaces the iron sword

    await fireEvent.press(screen.getByRole('button', { name: 'Preview High Knight' }));

    expect(heroImage().props.accessibilityLabel).toBe('Preview with High Knight');
    expect(screen.getByRole('button', { name: 'Previewing set' })).toBeTruthy();
  });

  it('filters the grid and resets the filters', async () => {
    await render(<EquipmentScreen />);
    const tiles = () => within(screen.getByTestId('equipment-grid')).getAllByRole('button');

    await fireEvent.press(screen.getByRole('button', { name: 'Weapons' }));
    expect(tiles().map((node) => node.props.accessibilityLabel)).toEqual([
      'Iron sword, Common, equipped',
      'High Knight Sword, Epic, locked',
    ]);

    await fireEvent.press(screen.getByRole('button', { name: 'Filters (1)' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Locked' }));
    expect(tiles()).toHaveLength(1);

    await fireEvent.press(screen.getByRole('button', { name: 'Reset filters' }));
    expect(tiles()).toHaveLength(6);
  });

  it('shows a clear empty state when no item matches', async () => {
    await render(<EquipmentScreen />);

    await fireEvent.press(screen.getByRole('button', { name: 'Materials' }));

    expect(screen.getByText('No matching items')).toBeTruthy();
  });

  it('opens and closes the full-screen viewer without changing equipment', async () => {
    await render(<EquipmentScreen />);

    await fireEvent.press(screen.getByRole('button', { name: 'Full screen' }));
    expect(screen.getByTestId('character-viewer')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('character-viewer')).toBeNull();
    expect(mockEquip).not.toHaveBeenCalled();
  });

  it('works from cached data offline but offers no equipment changes', async () => {
    mockState.fromCache = true;
    await render(<EquipmentScreen />);

    await fireEvent.press(tile('Oak shield, Rare, owned'));

    expect(screen.getByText('Connect to change equipment.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Equip' })).toBeNull();
    expect(heroImage().props.accessibilityLabel).toBe('Preview with Oak shield');
  });
});
