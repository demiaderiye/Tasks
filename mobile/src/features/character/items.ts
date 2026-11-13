/**
 * Display helpers for inventory and chests. The server owns ownership, equipment and every
 * chest roll; these only join server data with catalog definitions for rendering.
 */
import {
  ATTRIBUTES,
  type AttributeValues,
  type Catalog,
  type CatalogEntry,
  type ChestDefinition,
  type ChestOpening,
  type InventoryItem,
  type ItemDefinition,
  type RarityDefinition,
} from '@/api/types';

type ItemCatalog = Pick<Catalog, 'items' | 'rarities'>;

/** Item definition and rarity by item key (either may be unknown to an older client). */
function itemLookup(catalog: ItemCatalog) {
  const definitions = new Map(catalog.items.map((definition) => [definition.key, definition]));
  const rarities = new Map(catalog.rarities.map((rarity) => [rarity.key, rarity]));
  return (itemKey: string) => {
    const definition = definitions.get(itemKey);
    return {
      definition,
      name: definition?.name ?? itemKey,
      rarity: definition ? rarities.get(definition.rarity) : undefined,
    };
  };
}

export interface OwnedItemView {
  item: InventoryItem;
  /** Undefined when the server knows an item this client release does not. */
  definition: ItemDefinition | undefined;
  rarity: RarityDefinition | undefined;
  name: string;
  equipped: boolean;
  equippable: boolean;
}

/** Equipped first, then rarest, then by name. */
export function ownedItemViews(
  items: readonly InventoryItem[],
  catalog: ItemCatalog,
): OwnedItemView[] {
  const lookup = itemLookup(catalog);
  const views = items.map((item) => {
    const known = lookup(item.item_key);
    return {
      item,
      ...known,
      equipped: item.equipped_slot !== '',
      equippable: (known.definition?.slot ?? null) !== null,
    };
  });
  return views.sort(
    (a, b) =>
      Number(b.equipped) - Number(a.equipped) ||
      (b.rarity?.rank ?? 0) - (a.rarity?.rank ?? 0) ||
      a.name.localeCompare(b.name),
  );
}

/** e.g. "+2 Strength, +1 Vitality"; empty string when the item has no modifiers. */
export function describeModifiers(
  modifiers: Partial<AttributeValues>,
  attributes: readonly CatalogEntry[],
): string {
  const names = new Map(attributes.map((attribute) => [attribute.key, attribute.name]));
  return ATTRIBUTES.filter((attribute) => (modifiers[attribute] ?? 0) !== 0)
    .map((attribute) => {
      const amount = modifiers[attribute] ?? 0;
      return `${amount > 0 ? '+' : ''}${amount} ${names.get(attribute) ?? attribute}`;
    })
    .join(', ');
}

export interface ChestOddsView {
  itemKey: string;
  name: string;
  rarity: RarityDefinition | undefined;
  chancePercent: number;
}

/** Disclosed odds of one chest, most likely first (from the server-published weights). */
export function chestOddsViews(chest: ChestDefinition, catalog: ItemCatalog): ChestOddsView[] {
  const lookup = itemLookup(catalog);
  return chest.odds
    .map((odds) => {
      const { name, rarity } = lookup(odds.item);
      return { itemKey: odds.item, name, rarity, chancePercent: odds.chance_percent };
    })
    .sort((a, b) => b.chancePercent - a.chancePercent || a.name.localeCompare(b.name));
}

export type ChestAvailability = 'available' | 'offline' | 'not_enough_gold';

/** Why a chest can or cannot be opened right now (the server re-checks the balance). */
export function chestAvailability(
  chest: Pick<ChestDefinition, 'gold_cost'>,
  gold: number,
  offline: boolean,
): ChestAvailability {
  if (offline) return 'offline';
  if (gold < chest.gold_cost) return 'not_enough_gold';
  return 'available';
}

export interface ReceivedItemView {
  /** Unique within one opening (an item can be rolled more than once). */
  key: string;
  name: string;
  quantity: number;
  rarity: RarityDefinition | undefined;
}

/** Items the server rolled for one chest opening, in roll order. */
export function chestOpeningItems(
  opening: Pick<ChestOpening, 'items'>,
  catalog: ItemCatalog,
): ReceivedItemView[] {
  const lookup = itemLookup(catalog);
  return opening.items.map((line, index) => {
    const { name, rarity } = lookup(line.item_key);
    return { key: `${line.item_key}-${index}`, name, quantity: line.quantity, rarity };
  });
}
