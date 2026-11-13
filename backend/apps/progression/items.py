"""Item and chest catalog (content, not code).

Items are referenced everywhere by their stable ``key``; inventory rows store the key,
never a copy of the definition, so a balance tweak to a modifier applies to everyone's
copy. Removing or renaming a key requires a data migration (inventory rows and chest
history reference it). Chest weights are published to players through the catalog API.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from types import MappingProxyType

from apps.progression.catalog import Attribute
from apps.progression.palette import RarityColor


class ItemCategory(StrEnum):
    WEAPON = "weapon"
    ARMOR = "armor"
    ACCESSORY = "accessory"
    CONSUMABLE = "consumable"
    MATERIAL = "material"
    COSMETIC = "cosmetic"


class Rarity(StrEnum):
    COMMON = "common"
    UNCOMMON = "uncommon"
    RARE = "rare"
    EPIC = "epic"
    LEGENDARY = "legendary"


class EquipmentSlot(StrEnum):
    MAIN_HAND = "main_hand"
    OFF_HAND = "off_hand"
    HEAD = "head"
    CHEST = "chest"
    LEGS = "legs"
    FEET = "feet"
    ACCESSORY = "accessory"


class WeaponCategory(StrEnum):
    SWORD = "sword"
    AXE = "axe"
    DAGGER = "dagger"
    BOW = "bow"
    STAFF = "staff"
    UNARMED = "unarmed"


@dataclass(frozen=True)
class RarityDefinition:
    key: Rarity
    name: str
    color: str
    rank: int


@dataclass(frozen=True)
class SlotDefinition:
    key: EquipmentSlot
    name: str


@dataclass(frozen=True)
class ItemDefinition:
    key: str
    name: str
    description: str
    category: ItemCategory
    rarity: Rarity
    # Equippable items have a slot and are never stackable (each copy is equipped alone).
    slot: EquipmentSlot | None = None
    weapon_category: WeaponCategory | None = None
    stackable: bool = False
    max_stack: int = 1
    gold_value: int = 0
    modifiers: Mapping[Attribute, int] = field(default_factory=lambda: MappingProxyType({}))


@dataclass(frozen=True)
class ChestReward:
    item: str
    weight: int


@dataclass(frozen=True)
class ChestDefinition:
    key: str
    name: str
    description: str
    gold_cost: int
    # Independent weighted draws per opening.
    rolls: int
    rewards: tuple[ChestReward, ...]
    # Bump when cost, rolls or weights change; each opening records the version it used.
    version: int = 1

    @property
    def total_weight(self) -> int:
        return sum(reward.weight for reward in self.rewards)


RARITIES: tuple[RarityDefinition, ...] = (
    RarityDefinition(Rarity.COMMON, "Common", RarityColor.COMMON, 1),
    RarityDefinition(Rarity.UNCOMMON, "Uncommon", RarityColor.UNCOMMON, 2),
    RarityDefinition(Rarity.RARE, "Rare", RarityColor.RARE, 3),
    RarityDefinition(Rarity.EPIC, "Epic", RarityColor.EPIC, 4),
    RarityDefinition(Rarity.LEGENDARY, "Legendary", RarityColor.LEGENDARY, 5),
)

SLOTS: tuple[SlotDefinition, ...] = (
    SlotDefinition(EquipmentSlot.MAIN_HAND, "Main hand"),
    SlotDefinition(EquipmentSlot.OFF_HAND, "Off hand"),
    SlotDefinition(EquipmentSlot.HEAD, "Head"),
    SlotDefinition(EquipmentSlot.CHEST, "Chest"),
    SlotDefinition(EquipmentSlot.LEGS, "Legs"),
    SlotDefinition(EquipmentSlot.FEET, "Feet"),
    SlotDefinition(EquipmentSlot.ACCESSORY, "Accessory"),
)


def _mods(**values: int) -> Mapping[Attribute, int]:
    return MappingProxyType({Attribute(name): value for name, value in values.items()})


def _weapon(
    key: str, name: str, description: str, rarity: Rarity, kind: WeaponCategory, **mods: int
) -> ItemDefinition:
    return ItemDefinition(
        key,
        name,
        description,
        ItemCategory.WEAPON,
        rarity,
        slot=EquipmentSlot.MAIN_HAND,
        weapon_category=kind,
        modifiers=_mods(**mods),
    )


def _gear(
    key: str,
    name: str,
    description: str,
    rarity: Rarity,
    slot: EquipmentSlot,
    *,
    category: ItemCategory = ItemCategory.ARMOR,
    **mods: int,
) -> ItemDefinition:
    return ItemDefinition(
        key, name, description, category, rarity, slot=slot, modifiers=_mods(**mods)
    )


_R, _W, _S = Rarity, WeaponCategory, EquipmentSlot
ITEMS: tuple[ItemDefinition, ...] = (
    # Weapons (one starter per class, then upgrades).
    _weapon("iron_sword", "Iron Sword", "A dependable blade.", _R.COMMON, _W.SWORD, strength=2),
    _weapon(
        "steel_axe", "Steel Axe", "Heavy and decisive.", _R.UNCOMMON, _W.AXE, strength=3, vitality=1
    ),
    _weapon(
        "dragon_blade",
        "Dragon Blade",
        "Forged in dragonfire.",
        _R.LEGENDARY,
        _W.SWORD,
        strength=6,
        vitality=3,
    ),
    _weapon("short_bow", "Short Bow", "Light and quick to draw.", _R.COMMON, _W.BOW, dexterity=2),
    _weapon("longbow", "Longbow", "Reaches far.", _R.RARE, _W.BOW, strength=1, dexterity=3),
    _weapon(
        "hunting_knife",
        "Hunting Knife",
        "Small, sharp, easy to hide.",
        _R.COMMON,
        _W.DAGGER,
        dexterity=1,
        intelligence=1,
    ),
    _weapon(
        "shadow_dagger",
        "Shadow Dagger",
        "Seems to drink the light.",
        _R.EPIC,
        _W.DAGGER,
        dexterity=4,
        intelligence=2,
    ),
    _weapon("apprentice_staff", "Apprentice Staff", "Hums faintly.", _R.COMMON, _W.STAFF, wisdom=2),
    _weapon(
        "summoning_staff",
        "Summoning Staff",
        "Carved with binding runes.",
        _R.COMMON,
        _W.STAFF,
        wisdom=1,
        charisma=1,
    ),
    _weapon(
        "archmage_staff",
        "Archmage Staff",
        "Crackles with power.",
        _R.EPIC,
        _W.STAFF,
        wisdom=4,
        intelligence=2,
    ),
    _weapon(
        "hand_wraps",
        "Hand Wraps",
        "Cloth wraps for fist fighting.",
        _R.COMMON,
        _W.UNARMED,
        dexterity=1,
        vitality=1,
    ),
    _weapon(
        "iron_knuckles",
        "Iron Knuckles",
        "Every blow lands harder.",
        _R.UNCOMMON,
        _W.UNARMED,
        strength=2,
        dexterity=1,
    ),
    # Armor and accessories.
    _gear(
        "wooden_shield", "Wooden Shield", "Better than nothing.", _R.COMMON, _S.OFF_HAND, vitality=2
    ),
    _gear("leather_cap", "Leather Cap", "Keeps the rain off.", _R.COMMON, _S.HEAD, vitality=1),
    _gear(
        "sage_hood",
        "Sage's Hood",
        "Worn by wandering scholars.",
        _R.RARE,
        _S.HEAD,
        wisdom=2,
        intelligence=1,
    ),
    _gear("padded_tunic", "Padded Tunic", "Simple but sturdy.", _R.COMMON, _S.CHEST, vitality=1),
    _gear("chainmail", "Chainmail", "Rings of iron.", _R.UNCOMMON, _S.CHEST, vitality=3),
    _gear(
        "mystic_robe",
        "Mystic Robe",
        "Embroidered with stars.",
        _R.RARE,
        _S.CHEST,
        wisdom=2,
        charisma=1,
    ),
    _gear(
        "leather_leggings",
        "Leather Leggings",
        "Flexible protection.",
        _R.COMMON,
        _S.LEGS,
        dexterity=1,
    ),
    _gear("leather_boots", "Leather Boots", "Well worn in.", _R.COMMON, _S.FEET, dexterity=1),
    _gear("swift_boots", "Swift Boots", "Light as a feather.", _R.RARE, _S.FEET, dexterity=3),
    _gear(
        "lucky_charm",
        "Lucky Charm",
        "A four-leaf clover in glass.",
        _R.COMMON,
        _S.ACCESSORY,
        category=ItemCategory.ACCESSORY,
        charisma=1,
    ),
    _gear(
        "silver_ring",
        "Silver Ring",
        "Cool to the touch.",
        _R.UNCOMMON,
        _S.ACCESSORY,
        category=ItemCategory.ACCESSORY,
        intelligence=2,
    ),
    _gear(
        "amulet_of_command",
        "Amulet of Command",
        "Others listen when you speak.",
        _R.EPIC,
        _S.ACCESSORY,
        category=ItemCategory.ACCESSORY,
        charisma=4,
    ),
    # Stackables (no effects until Phase 4 uses them).
    ItemDefinition(
        "minor_potion",
        "Minor Potion",
        "For future adventures.",
        ItemCategory.CONSUMABLE,
        _R.COMMON,
        stackable=True,
        max_stack=99,
    ),
    ItemDefinition(
        "iron_ore",
        "Iron Ore",
        "A crafting material.",
        ItemCategory.MATERIAL,
        _R.COMMON,
        stackable=True,
        max_stack=999,
    ),
    ItemDefinition(
        "ancient_rune",
        "Ancient Rune",
        "A rare crafting material.",
        ItemCategory.MATERIAL,
        _R.RARE,
        stackable=True,
        max_stack=999,
    ),
    ItemDefinition(
        "golden_crown", "Golden Crown", "Purely for show.", ItemCategory.COSMETIC, _R.LEGENDARY
    ),
)

ITEM_DEFINITIONS: Mapping[str, ItemDefinition] = MappingProxyType(
    {item.key: item for item in ITEMS}
)

CHESTS: tuple[ChestDefinition, ...] = (
    ChestDefinition(
        "wooden_chest",
        "Wooden Chest",
        "Everyday gear, sometimes something better.",
        gold_cost=100,
        rolls=1,
        rewards=(
            ChestReward("minor_potion", 25),
            ChestReward("iron_ore", 20),
            ChestReward("leather_cap", 10),
            ChestReward("padded_tunic", 10),
            ChestReward("leather_leggings", 10),
            ChestReward("leather_boots", 10),
            ChestReward("lucky_charm", 7),
            ChestReward("steel_axe", 3),
            ChestReward("silver_ring", 3),
            ChestReward("iron_knuckles", 2),
        ),
    ),
    ChestDefinition(
        "iron_chest",
        "Iron Chest",
        "Uncommon gear with a chance of rare finds.",
        gold_cost=300,
        rolls=1,
        rewards=(
            ChestReward("steel_axe", 15),
            ChestReward("chainmail", 15),
            ChestReward("silver_ring", 15),
            ChestReward("iron_knuckles", 15),
            ChestReward("iron_ore", 15),
            ChestReward("longbow", 6),
            ChestReward("sage_hood", 6),
            ChestReward("mystic_robe", 5),
            ChestReward("swift_boots", 5),
            ChestReward("ancient_rune", 3),
        ),
    ),
    ChestDefinition(
        "golden_chest",
        "Golden Chest",
        "Rare treasures, occasionally epic ones.",
        gold_cost=750,
        rolls=1,
        rewards=(
            ChestReward("longbow", 18),
            ChestReward("sage_hood", 18),
            ChestReward("mystic_robe", 17),
            ChestReward("swift_boots", 17),
            ChestReward("ancient_rune", 15),
            ChestReward("shadow_dagger", 5),
            ChestReward("archmage_staff", 5),
            ChestReward("amulet_of_command", 4),
            ChestReward("golden_crown", 1),
        ),
    ),
)

CHEST_DEFINITIONS: Mapping[str, ChestDefinition] = MappingProxyType({c.key: c for c in CHESTS})
