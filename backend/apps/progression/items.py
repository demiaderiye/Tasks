"""Item and chest catalog (content, not code).

Items are referenced everywhere by their stable ``key``; inventory rows store the key,
never a copy of the definition, so a balance tweak to a modifier applies to everyone's
copy. Removing or renaming a key requires a data migration (inventory rows and chest
history reference it). Chest weights are published to players through the catalog API.

Outfit items are ordinary equipment whose ``appearance`` draws pieces of the bundled
outfit art (mobile/scripts/character-art.config.mjs; validated by test against the
generated ``appearance_assets`` manifest). One item may draw several pieces (a cuirass
is undershirt + breastplate + gorget + pauldrons). Each class starts with its outfit set;
the guard sets are found only in chests. Outfit pieces carry no stats unless they take
over a starting-kit item's bonus: the art alone never adds gameplay power.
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
    HANDS = "hands"
    WAIST = "waist"
    LEGS = "legs"
    FEET = "feet"
    BACK = "back"
    ACCESSORY = "accessory"


class WeaponCategory(StrEnum):
    SWORD = "sword"
    AXE = "axe"
    DAGGER = "dagger"
    BOW = "bow"
    STAFF = "staff"
    UNARMED = "unarmed"


@dataclass(frozen=True)
class ItemCategoryDefinition:
    key: ItemCategory
    name: str
    # Ionicons name; clients show it when an item has no art of its own.
    icon: str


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
    # Art while equipped: layer position -> outfit piece or base option in the bundled art,
    # or None to hide that base clothing layer. Only set where matching art exists; other
    # items change stats but not the look. Never changes the saved appearance.
    appearance: Mapping[str, str | None] = field(default_factory=lambda: MappingProxyType({}))
    # ITEM_SETS key of the outfit set the item belongs to.
    item_set: str | None = None


@dataclass(frozen=True)
class ItemSetDefinition:
    """A named group of outfit items, shown together in the collection."""

    key: str
    name: str
    description: str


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


ITEM_CATEGORIES: tuple[ItemCategoryDefinition, ...] = (
    ItemCategoryDefinition(ItemCategory.WEAPON, "Weapons", "hammer-outline"),
    ItemCategoryDefinition(ItemCategory.ARMOR, "Armor", "shirt-outline"),
    ItemCategoryDefinition(ItemCategory.ACCESSORY, "Accessories", "diamond-outline"),
    ItemCategoryDefinition(ItemCategory.CONSUMABLE, "Consumables", "flask-outline"),
    ItemCategoryDefinition(ItemCategory.MATERIAL, "Materials", "cube-outline"),
    ItemCategoryDefinition(ItemCategory.COSMETIC, "Cosmetics", "sparkles-outline"),
)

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
    SlotDefinition(EquipmentSlot.HANDS, "Hands"),
    SlotDefinition(EquipmentSlot.WAIST, "Waist"),
    SlotDefinition(EquipmentSlot.LEGS, "Legs"),
    SlotDefinition(EquipmentSlot.FEET, "Feet"),
    SlotDefinition(EquipmentSlot.BACK, "Back"),
    SlotDefinition(EquipmentSlot.ACCESSORY, "Accessory"),
)

ITEM_SETS: tuple[ItemSetDefinition, ...] = (
    ItemSetDefinition("knight", "Knight's Outfit", "The Fighter's starting plate and leathers."),
    ItemSetDefinition("ranger", "Ranger's Outfit", "The Ranger's starting travel gear."),
    ItemSetDefinition("rogue", "Rogue's Outfit", "The Rogue's starting coat and cape."),
    ItemSetDefinition("mage", "Mage's Outfit", "The Mage's starting coat and cape."),
    ItemSetDefinition("summoner", "Summoner's Outfit", "The Summoner's starting robes."),
    ItemSetDefinition("monk", "Monk's Outfit", "The Monk's starting wraps."),
    ItemSetDefinition("elven_guard", "Elven Guard", "Leaf-trimmed regalia of the forest wardens."),
    ItemSetDefinition(
        "mountain_guard", "Mountain Guard", "Silk and bronze of the high-pass sentinels."
    ),
    ItemSetDefinition("high_knight", "High Knight", "Gilded plate worn by the realm's champions."),
)

ITEM_SET_DEFINITIONS: Mapping[str, ItemSetDefinition] = MappingProxyType(
    {item_set.key: item_set for item_set in ITEM_SETS}
)


def _mods(**values: int) -> Mapping[Attribute, int]:
    return MappingProxyType({Attribute(name): value for name, value in values.items()})


def _weapon(
    key: str,
    name: str,
    description: str,
    rarity: Rarity,
    kind: WeaponCategory,
    *,
    appearance: Mapping[str, str | None] | None = None,
    item_set: str | None = None,
    **mods: int,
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
        appearance=MappingProxyType(dict(appearance or {})),
        item_set=item_set,
    )


def _gear(
    key: str,
    name: str,
    description: str,
    rarity: Rarity,
    slot: EquipmentSlot,
    *,
    category: ItemCategory = ItemCategory.ARMOR,
    appearance: Mapping[str, str | None] | None = None,
    item_set: str | None = None,
    **mods: int,
) -> ItemDefinition:
    return ItemDefinition(
        key,
        name,
        description,
        category,
        rarity,
        slot=slot,
        modifiers=_mods(**mods),
        appearance=MappingProxyType(dict(appearance or {})),
        item_set=item_set,
    )


@dataclass(frozen=True)
class _OutfitPiece:
    key: str
    name: str
    description: str
    slot: EquipmentSlot
    look: Mapping[str, str | None]


def _outfit(item_set: str, rarity: Rarity, *pieces: _OutfitPiece) -> tuple[ItemDefinition, ...]:
    """Cosmetic outfit items of one set (no stats)."""
    return tuple(
        _gear(
            piece.key,
            piece.name,
            piece.description,
            rarity,
            piece.slot,
            category=(
                ItemCategory.ACCESSORY
                if piece.slot == EquipmentSlot.ACCESSORY
                else ItemCategory.ARMOR
            ),
            appearance=piece.look,
            item_set=item_set,
        )
        for piece in pieces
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
    _gear(
        "leather_boots",
        "Leather Boots",
        "Well worn in.",
        _R.COMMON,
        _S.FEET,
        appearance={"shoes": "3"},  # the laced brown boots in the art
        dexterity=1,
    ),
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
    # Class starting outfits (granted on creation, see classes.py).
    *_outfit(
        "knight",
        _R.COMMON,
        # The armor art includes its gauntlets, so base gloves are hidden under it.
        _OutfitPiece(
            "knight_armor",
            "Knight's Armor",
            "Steel plates over a linen shirt.",
            _S.CHEST,
            {"top": "knight.armor", "gloves": None},
        ),
        _OutfitPiece(
            "knight_breeches",
            "Knight's Breeches",
            "Leather breeches with wrapped shins.",
            _S.LEGS,
            {"bottom": "knight.breeches"},
        ),
        _OutfitPiece(
            "knight_tasset_belt",
            "Knight's Tasset Belt",
            "Crossed straps holding hip plates.",
            _S.WAIST,
            {"belt": "knight.tasset_belt"},
        ),
        _OutfitPiece(
            "knight_sabatons",
            "Knight's Sabatons",
            "Armored boots.",
            _S.FEET,
            {"shoes": "knight.sabatons"},
        ),
    ),
    *_outfit(
        "ranger",
        _R.COMMON,
        _OutfitPiece(
            "ranger_jerkin",
            "Ranger's Jerkin",
            "Leather with wrapped sleeves.",
            _S.CHEST,
            {"top": "ranger.jerkin"},
        ),
        _OutfitPiece(
            "ranger_trousers",
            "Ranger's Trousers",
            "Belted for long marches.",
            _S.LEGS,
            {"bottom": "ranger.trousers"},
        ),
        _OutfitPiece(
            "ranger_scarf",
            "Ranger's Scarf",
            "Keeps the wind out.",
            _S.ACCESSORY,
            {"neck": "ranger.scarf"},
        ),
    ),
    # Takes over the +1 Dexterity of the Leather Boots it replaced in the Ranger's kit.
    _gear(
        "ranger_boots",
        "Ranger's Boots",
        "Laced for quiet steps.",
        _R.COMMON,
        _S.FEET,
        appearance={"shoes": "ranger.boots"},
        item_set="ranger",
        dexterity=1,
    ),
    *_outfit(
        "rogue",
        _R.COMMON,
        _OutfitPiece(
            "rogue_coat",
            "Rogue's Coat",
            "Dark velvet with gilded trim.",
            _S.CHEST,
            {"top": "rogue.coat"},
        ),
        _OutfitPiece(
            "rogue_boots",
            "Rogue's Boots",
            "Soft soles, steel toes.",
            _S.FEET,
            {"shoes": "rogue.boots"},
        ),
        _OutfitPiece(
            "rogue_cape",
            "Rogue's Cape",
            "A high collar and a crimson lining.",
            _S.BACK,
            {"back": "rogue.cape", "mantle": "rogue.cape_collar"},
        ),
    ),
    # Takes over the +1 Dexterity of the Leather Leggings it replaced in the Rogue's kit.
    _gear(
        "rogue_trousers",
        "Rogue's Trousers",
        "Trimmed in gold thread.",
        _R.COMMON,
        _S.LEGS,
        appearance={"bottom": "rogue.trousers"},
        item_set="rogue",
        dexterity=1,
    ),
    *_outfit(
        "mage",
        _R.COMMON,
        _OutfitPiece(
            "mage_coat",
            "Mage's Coat",
            "A crimson jacket over a runed vest.",
            _S.CHEST,
            {"top": "mage.vest", "torso": "mage.jacket"},
        ),
        _OutfitPiece(
            "mage_sash",
            "Mage's Sash",
            "A belted sash with long coat tails.",
            _S.WAIST,
            {"belt": "mage.sash"},
        ),
        _OutfitPiece(
            "mage_trousers",
            "Mage's Trousers",
            "Plain and practical.",
            _S.LEGS,
            {"bottom": "mage.trousers"},
        ),
        _OutfitPiece(
            "mage_boots",
            "Mage's Boots",
            "Black leather boots.",
            _S.FEET,
            {"shoes": "mage.boots"},
        ),
        _OutfitPiece(
            "mage_cape",
            "Mage's Cape",
            "A deep red cape with a shoulder clasp.",
            _S.BACK,
            {"back": "mage.cape", "mantle": "mage.cape_mantle"},
        ),
    ),
    *_outfit(
        "summoner",
        _R.COMMON,
        _OutfitPiece(
            "summoner_tunic",
            "Summoner's Tunic",
            "White silk with a dark collar.",
            _S.CHEST,
            {"top": "summoner.tunic"},
        ),
        _OutfitPiece(
            "summoner_trousers",
            "Summoner's Trousers",
            "Loose and gold-cuffed.",
            _S.LEGS,
            {"bottom": "summoner.trousers"},
        ),
        _OutfitPiece(
            "summoner_boots",
            "Summoner's Boots",
            "Gold-trimmed boots.",
            _S.FEET,
            {"shoes": "summoner.boots"},
        ),
        _OutfitPiece(
            "summoner_gloves",
            "Summoner's Gloves",
            "For tracing binding sigils.",
            _S.HANDS,
            {"gloves": "summoner.gloves"},
        ),
        _OutfitPiece(
            "summoner_mantle",
            "Summoner's Mantle",
            "A white cape under a jeweled mantle.",
            _S.BACK,
            {"back": "summoner.cape", "mantle": "summoner.mantle"},
        ),
    ),
    *_outfit(
        "monk",
        _R.COMMON,
        _OutfitPiece(
            "monk_wrap_top",
            "Monk's Wrap Top",
            "Crossed cloth, tied at the front.",
            _S.CHEST,
            {"top": "monk.wrap_top"},
        ),
        _OutfitPiece(
            "monk_trousers",
            "Monk's Trousers",
            "Loose for kicks.",
            _S.LEGS,
            {"bottom": "monk.trousers"},
        ),
    ),
    # Guard sets: found only in chests (no class starts with them).
    *_outfit(
        "elven_guard",
        _R.RARE,
        _OutfitPiece(
            "elven_guard_coat",
            "Elven Guard Coat",
            "Green wool over a striped vest.",
            _S.CHEST,
            {"top": "elven_guard.undershirt", "torso": "elven_guard.coat"},
        ),
        _OutfitPiece(
            "elven_guard_trousers",
            "Elven Guard Trousers",
            "White and spotless.",
            _S.LEGS,
            {"bottom": "elven_guard.trousers"},
        ),
        _OutfitPiece(
            "elven_guard_boots",
            "Elven Guard Boots",
            "Soft leather, leaf-stitched.",
            _S.FEET,
            {"shoes": "elven_guard.boots"},
        ),
        _OutfitPiece(
            "elven_guard_belt",
            "Elven Guard Belt",
            "Braided green and gold.",
            _S.WAIST,
            {"belt": "elven_guard.belt"},
        ),
        _OutfitPiece(
            "elven_guard_gloves",
            "Elven Guard Gloves",
            "Gold-banded leather.",
            _S.HANDS,
            {"gloves": "elven_guard.gloves"},
        ),
        _OutfitPiece(
            "elven_guard_cape",
            "Elven Guard Cape",
            "Embroidered green with a leaf collar.",
            _S.BACK,
            {"back": "elven_guard.cape", "mantle": "elven_guard.cape_mantle"},
        ),
    ),
    *_outfit(
        "mountain_guard",
        _R.RARE,
        _OutfitPiece(
            "mountain_guard_top",
            "Mountain Guard Top",
            "White silk with wide sleeves.",
            _S.CHEST,
            {"top": "mountain_guard.top", "sleeves": "mountain_guard.sleeves"},
        ),
        _OutfitPiece(
            "mountain_guard_kilt",
            "Mountain Guard Kilt",
            "A jade panel between bronze hip guards.",
            _S.LEGS,
            {
                "underwear": "mountain_guard.underwear",
                "bottom": "mountain_guard.loincloth",
                "hips": "mountain_guard.tassets",
            },
        ),
        _OutfitPiece(
            "mountain_guard_greaves",
            "Mountain Guard Greaves",
            "Sandals and shin wraps.",
            _S.FEET,
            {"shoes": "mountain_guard.sandals", "shins": "mountain_guard.greaves"},
        ),
        _OutfitPiece(
            "mountain_guard_belt",
            "Mountain Guard Belt",
            "A jade sash with a bronze seal.",
            _S.WAIST,
            {"belt": "mountain_guard.belt"},
        ),
        _OutfitPiece(
            "mountain_guard_necklace",
            "Mountain Guard Necklace",
            "A jade drop on a bronze band.",
            _S.ACCESSORY,
            {"neck": "mountain_guard.necklace"},
        ),
    ),
    *_outfit(
        "high_knight",
        _R.EPIC,
        _OutfitPiece(
            "high_knight_cuirass",
            "High Knight Cuirass",
            "Gilded plate with pauldrons.",
            _S.CHEST,
            {
                "top": "high_knight.undershirt",
                "torso": "high_knight.breastplate",
                "collar": "high_knight.gorget",
                "pauldrons": "high_knight.pauldrons",
            },
        ),
        _OutfitPiece(
            "high_knight_gauntlets",
            "High Knight Gauntlets",
            "Steel fingers and gilded vambraces.",
            _S.HANDS,
            {"gloves": "high_knight.gauntlets", "bracers": "high_knight.vambraces"},
        ),
        # A black under-suit with tassets; it replaces the base bottom outright.
        _OutfitPiece(
            "high_knight_legguards",
            "High Knight Legguards",
            "A black under-suit with gilded tassets.",
            _S.LEGS,
            {"underwear": "high_knight.bodysuit", "bottom": None, "hips": "high_knight.tassets"},
        ),
        _OutfitPiece(
            "high_knight_sabatons",
            "High Knight Sabatons",
            "Boots with gilded knee guards.",
            _S.FEET,
            {"shoes": "high_knight.sabatons", "shins": "high_knight.greaves"},
        ),
    ),
    _weapon(
        "high_knight_sword",
        "High Knight Sword",
        "A champion's gilded blade.",
        _R.EPIC,
        _W.SWORD,
        appearance={"weapon": "high_knight.sword"},
        item_set="high_knight",
    ),
)

ITEM_DEFINITIONS: Mapping[str, ItemDefinition] = MappingProxyType(
    {item.key: item for item in ITEMS}
)


def _set_rewards(item_set: str, weight: int) -> tuple[ChestReward, ...]:
    """Every piece of an outfit set at the same weight, so players can collect it gradually."""
    return tuple(ChestReward(item.key, weight) for item in ITEMS if item.item_set == item_set)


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
            # Rare guard sets: about 1.6% per piece, 18% for any of the 11 pieces.
            *_set_rewards("elven_guard", 2),
            *_set_rewards("mountain_guard", 2),
        ),
        version=2,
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
            # Rare guard sets about 2.1% per piece; High Knight (epic) 1.4% per piece.
            *_set_rewards("elven_guard", 3),
            *_set_rewards("mountain_guard", 3),
            *_set_rewards("high_knight", 2),
        ),
        version=2,
    ),
)

CHEST_DEFINITIONS: Mapping[str, ChestDefinition] = MappingProxyType({c.key: c for c in CHESTS})
