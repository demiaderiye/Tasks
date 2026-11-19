/**
 * Equipment screen logic, pure (no I/O, no React): the tiles to show, how filters combine,
 * what the character wears (with items tried on), and the attribute bonuses that implies.
 *
 * The server owns ownership, equipping and the bonuses on the character sheet. Everything
 * here only joins the cached inventory with catalog definitions for display: previews
 * and bonus comparisons never change anything until the server confirms an equip.
 */
import {
  ATTRIBUTES,
  type Attribute,
  type AttributeDefinition,
  type Catalog,
  type CharacterClassDefinition,
  type InventoryItem,
  type ItemDefinition,
  type RarityDefinition,
} from '@/api/types';

import type { ItemLook } from './appearance';
import { itemLookup } from './items';

export type EquipmentCatalog = Pick<Catalog, 'items' | 'rarities' | 'chests' | 'item_sets'>;

/** One tile: an owned inventory row, or an item not owned yet that a chest can give. */
export interface EquipmentEntry {
  /** Unique per tile: the inventory row id, or "locked:<item key>". */
  id: string;
  itemKey: string;
  name: string;
  definition: ItemDefinition | undefined;
  rarity: RarityDefinition | undefined;
  /** The owned row; undefined for a locked item. */
  item: InventoryItem | undefined;
  owned: boolean;
  equipped: boolean;
  equippable: boolean;
  /** Names of the chests that can give this item. */
  foundIn: string[];
}

/**
 * Tiles for the equipment grid: every owned row, plus every equippable item the hero does
 * not own yet but could find in a chest (shown locked). Equipped first, then owned, then
 * rarest, then by name.
 */
export function equipmentEntries(
  owned: readonly InventoryItem[],
  catalog: EquipmentCatalog,
): EquipmentEntry[] {
  const lookup = itemLookup(catalog);
  const foundIn = (itemKey: string) =>
    catalog.chests
      .filter((chest) => chest.odds.some((odds) => odds.item === itemKey))
      .map((chest) => chest.name);
  const ownedKeys = new Set(owned.map((item) => item.item_key));
  const ownedEntries = owned.map((item) => {
    const known = lookup(item.item_key);
    return {
      id: item.id,
      itemKey: item.item_key,
      ...known,
      item,
      owned: true,
      equipped: item.equipped_slot !== '',
      equippable: (known.definition?.slot ?? null) !== null,
      foundIn: foundIn(item.item_key),
    };
  });
  const lockedEntries = catalog.items
    .filter((definition) => definition.slot !== null && !ownedKeys.has(definition.key))
    .map((definition) => ({ definition, chests: foundIn(definition.key) }))
    .filter(({ chests }) => chests.length > 0)
    .map(({ definition, chests }) => ({
      id: `locked:${definition.key}`,
      itemKey: definition.key,
      ...lookup(definition.key),
      item: undefined,
      owned: false,
      equipped: false,
      equippable: true,
      foundIn: chests,
    }));
  return [...ownedEntries, ...lockedEntries].sort(
    (a, b) =>
      Number(b.equipped) - Number(a.equipped) ||
      Number(b.owned) - Number(a.owned) ||
      (b.rarity?.rank ?? 0) - (a.rarity?.rank ?? 0) ||
      a.name.localeCompare(b.name),
  );
}

// --- Filters ------------------------------------------------------------------------------

export type OwnershipFilter = 'all' | 'owned' | 'locked';
export type EquippedFilter = 'all' | 'equipped' | 'unequipped';

/** Catalog keys (null = any) and states; every filter narrows the others. */
export interface EquipmentFilters {
  category: string | null;
  slot: string | null;
  rarity: string | null;
  itemSet: string | null;
  ownership: OwnershipFilter;
  equipped: EquippedFilter;
  /** Only items suited to the hero's class (see `suitsClass`). */
  suitsClass: boolean;
}

export const NO_FILTERS: EquipmentFilters = {
  category: null,
  slot: null,
  rarity: null,
  itemSet: null,
  ownership: 'all',
  equipped: 'all',
  suitsClass: false,
};

const OWNERSHIP: Record<OwnershipFilter, (entry: EquipmentEntry) => boolean> = {
  all: () => true,
  owned: (entry) => entry.owned,
  locked: (entry) => !entry.owned,
};

const EQUIPPED: Record<EquippedFilter, (entry: EquipmentEntry) => boolean> = {
  all: () => true,
  equipped: (entry) => entry.equipped,
  unequipped: (entry) => !entry.equipped,
};

/** Filters that differ from "show everything" (for the active-filter badge). */
export function activeFilterCount(filters: EquipmentFilters): number {
  return (Object.keys(NO_FILTERS) as (keyof EquipmentFilters)[]).filter(
    (key) => filters[key] !== NO_FILTERS[key],
  ).length;
}

export interface ClassContext {
  characterClass: CharacterClassDefinition | undefined;
  /** Item set key -> the class that starts with it (null for chest-only sets). */
  setClasses: ReadonlyMap<string, string | null>;
}

export function classContext(
  catalog: Pick<Catalog, 'classes' | 'item_sets'>,
  characterClass: string,
): ClassContext {
  return {
    characterClass: catalog.classes.find((definition) => definition.key === characterClass),
    setClasses: new Map(catalog.item_sets.map((set) => [set.key, set.character_class])),
  };
}

/**
 * Suited to the class: weapons of its preferred categories, and outfits that are not
 * another class's starting set. Classes never forbid equipment (the server equips
 * anything owned); this only narrows the list.
 */
export function suitsClass(entry: EquipmentEntry, context: ClassContext): boolean {
  const { definition } = entry;
  const characterClass = context.characterClass;
  if (!definition || !characterClass) return true;
  if (definition.weapon_category !== null) {
    return characterClass.preferred_weapons.includes(definition.weapon_category);
  }
  if (definition.item_set === null) return true;
  const owner = context.setClasses.get(definition.item_set);
  return owner === undefined || owner === null || owner === characterClass.key;
}

export function filterEquipment(
  entries: readonly EquipmentEntry[],
  filters: EquipmentFilters,
  context: ClassContext,
): EquipmentEntry[] {
  const matches = (value: string | null | undefined, wanted: string | null) =>
    wanted === null || value === wanted;
  return entries.filter(
    (entry) =>
      matches(entry.definition?.category, filters.category) &&
      matches(entry.definition?.slot, filters.slot) &&
      matches(entry.definition?.rarity, filters.rarity) &&
      matches(entry.definition?.item_set, filters.itemSet) &&
      OWNERSHIP[filters.ownership](entry) &&
      EQUIPPED[filters.equipped](entry) &&
      (!filters.suitsClass || suitsClass(entry, context)),
  );
}

// --- What is worn -------------------------------------------------------------------------

/**
 * Keys of the equipped items, with `previewKeys` tried on: each replaces whatever its slot
 * holds (owned or not). Nothing is equipped; only the server does that.
 */
export function wornItemKeys(
  items: readonly InventoryItem[],
  catalog: Pick<Catalog, 'items'>,
  previewKeys: readonly string[] = [],
): string[] {
  const slots = new Map(catalog.items.map((definition) => [definition.key, definition.slot]));
  const previewBySlot = new Map<string, string>();
  for (const key of previewKeys) {
    const slot = slots.get(key);
    if (slot) previewBySlot.set(slot, key);
  }
  const worn = items
    .filter((item) => item.equipped_slot !== '' && !previewBySlot.has(item.equipped_slot))
    .map((item) => item.item_key);
  return [...worn, ...previewBySlot.values()];
}

/** Art of the given items, in order (items without art, or unknown to this release, have none). */
export function itemLooksOf(
  itemKeys: readonly string[],
  catalog: Pick<Catalog, 'items'>,
): ItemLook[] {
  const definitions = new Map(catalog.items.map((definition) => [definition.key, definition]));
  return itemKeys.flatMap((key) => {
    const look = definitions.get(key)?.appearance;
    return look && Object.keys(look).length > 0 ? [look] : [];
  });
}

/** Art of what is worn (see `wornItemKeys`). */
export function equippedItemLooks(
  items: readonly InventoryItem[],
  catalog: Pick<Catalog, 'items'>,
  previewKeys: readonly string[] = [],
): ItemLook[] {
  return itemLooksOf(wornItemKeys(items, catalog, previewKeys), catalog);
}

/** Every equippable item of an outfit set, to try on together. */
export function setItemKeys(itemSet: string, catalog: Pick<Catalog, 'items'>): string[] {
  return catalog.items
    .filter((definition) => definition.item_set === itemSet && definition.slot !== null)
    .map((definition) => definition.key);
}

// --- Bonuses ------------------------------------------------------------------------------

/** Nonzero attribute bonuses. */
export type Bonuses = Partial<Record<Attribute, number>>;

/** Sum of the items' catalog modifiers (what the server adds to the base attributes). */
export function equipmentBonuses(
  itemKeys: readonly string[],
  catalog: Pick<Catalog, 'items'>,
): Bonuses {
  const definitions = new Map(catalog.items.map((definition) => [definition.key, definition]));
  const totals: Bonuses = {};
  for (const key of itemKeys) {
    for (const attribute of ATTRIBUTES) {
      const amount = definitions.get(key)?.modifiers[attribute] ?? 0;
      if (amount !== 0) totals[attribute] = (totals[attribute] ?? 0) + amount;
    }
  }
  return withoutZeros(totals);
}

/** What changes going from one set of bonuses to another (nonzero entries only). */
export function bonusChange(from: Bonuses, to: Bonuses): Bonuses {
  return withoutZeros(
    Object.fromEntries(
      ATTRIBUTES.map((attribute) => [attribute, (to[attribute] ?? 0) - (from[attribute] ?? 0)]),
    ),
  );
}

function withoutZeros(bonuses: Bonuses): Bonuses {
  return Object.fromEntries(
    ATTRIBUTES.filter((attribute) => (bonuses[attribute] ?? 0) !== 0).map((attribute) => [
      attribute,
      bonuses[attribute],
    ]),
  );
}

/** e.g. ["+1 STR", "-1 DEX"], in attribute order; abbreviations come from the catalog. */
export function formatBonuses(
  bonuses: Bonuses,
  attributes: readonly AttributeDefinition[],
): string[] {
  const labels = new Map(attributes.map((attribute) => [attribute.key, attribute.abbreviation]));
  return ATTRIBUTES.flatMap((attribute) => {
    const amount = bonuses[attribute] ?? 0;
    if (amount === 0) return [];
    // A catalog cached by an older release has no abbreviations yet.
    const label = labels.get(attribute) ?? attribute.slice(0, 3).toUpperCase();
    return [`${amount > 0 ? '+' : ''}${amount} ${label}`];
  });
}
