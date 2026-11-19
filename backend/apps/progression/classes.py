"""Playable classes (content). Classes shape a starting build and proficiencies; they
never lock attribute development or forbid equipment."""

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from types import MappingProxyType

from apps.progression.catalog import Attribute, Skill
from apps.progression.items import WeaponCategory
from apps.progression.palette import ClassTheme


class CharacterClass(StrEnum):
    FIGHTER = "fighter"
    RANGER = "ranger"
    ROGUE = "rogue"
    MAGE = "mage"
    SUMMONER = "summoner"
    MONK = "monk"


@dataclass(frozen=True)
class CharacterClassDefinition:
    key: CharacterClass
    name: str
    description: str
    primary_attributes: tuple[Attribute, Attribute]
    starting_attributes: Mapping[Attribute, int]
    # Proficient skills add the ruleset's proficiency bonus to their effective value.
    proficient_skills: tuple[Skill, ...]
    preferred_weapons: tuple[WeaponCategory, ...]
    # Granted (and equipped) when the character is created: the class's gear plus every
    # item of its outfit set. Never other classes' outfits or chest-only sets.
    starting_items: tuple[str, ...]
    combat_role: str
    # UI accent for the class (badges, preview backdrop).
    theme_color: str
    # items.ITEM_SETS key of the starting outfit (its items are in ``starting_items``).
    outfit_set: str


def _stats(
    *, strength: int, dexterity: int, vitality: int, intelligence: int, wisdom: int, charisma: int
) -> Mapping[Attribute, int]:
    return MappingProxyType(
        {
            Attribute.STRENGTH: strength,
            Attribute.DEXTERITY: dexterity,
            Attribute.VITALITY: vitality,
            Attribute.INTELLIGENCE: intelligence,
            Attribute.WISDOM: wisdom,
            Attribute.CHARISMA: charisma,
        }
    )


_A, _S, _W = Attribute, Skill, WeaponCategory
# Every class starts with the same total (30) so the choice shapes a build without making
# any class strictly stronger.
CHARACTER_CLASSES: Mapping[CharacterClass, CharacterClassDefinition] = MappingProxyType(
    {
        CharacterClass.FIGHTER: CharacterClassDefinition(
            CharacterClass.FIGHTER,
            "Fighter",
            "Melee weapon specialist with high resilience.",
            (_A.STRENGTH, _A.VITALITY),
            _stats(strength=8, dexterity=4, vitality=7, intelligence=3, wisdom=3, charisma=5),
            (_S.ACROBATICS, _S.INTIMIDATION, _S.SURVIVAL),
            (_W.SWORD, _W.AXE),
            (
                "iron_sword",
                "wooden_shield",
                "knight_armor",
                "knight_breeches",
                "knight_tasset_belt",
                "knight_sabatons",
            ),
            "Weapon attacks and defense",
            ClassTheme.FIGHTER,
            "knight",
        ),
        CharacterClass.RANGER: CharacterClassDefinition(
            CharacterClass.RANGER,
            "Ranger",
            "Ranged weapon specialist who strikes from afar.",
            (_A.STRENGTH, _A.DEXTERITY),
            _stats(strength=7, dexterity=8, vitality=5, intelligence=3, wisdom=4, charisma=3),
            (_S.PERCEPTION, _S.SURVIVAL, _S.ANIMAL_HANDLING),
            (_W.BOW,),
            # Ranger's Boots replaced Leather Boots here and kept their +1 Dexterity.
            ("short_bow", "ranger_jerkin", "ranger_trousers", "ranger_boots", "ranger_scarf"),
            "Ranged accuracy and positioning",
            ClassTheme.RANGER,
            "ranger",
        ),
        CharacterClass.ROGUE: CharacterClassDefinition(
            CharacterClass.ROGUE,
            "Rogue",
            "Knife fighter who relies on stealth and sneak attacks.",
            (_A.DEXTERITY, _A.INTELLIGENCE),
            _stats(strength=3, dexterity=8, vitality=4, intelligence=7, wisdom=3, charisma=5),
            (_S.STEALTH, _S.SLEIGHT_OF_HAND, _S.DECEPTION, _S.INVESTIGATION),
            (_W.DAGGER,),
            # Rogue's Trousers replaced Leather Leggings here and kept their +1 Dexterity.
            ("hunting_knife", "rogue_coat", "rogue_trousers", "rogue_boots", "rogue_cape"),
            "Sneak attacks and precision",
            ClassTheme.ROGUE,
            "rogue",
        ),
        CharacterClass.MAGE: CharacterClassDefinition(
            CharacterClass.MAGE,
            "Mage",
            "Offensive spellcaster.",
            (_A.WISDOM, _A.INTELLIGENCE),
            _stats(strength=3, dexterity=4, vitality=4, intelligence=7, wisdom=8, charisma=4),
            (_S.ARCANA, _S.HISTORY, _S.INVESTIGATION),
            (_W.STAFF,),
            (
                "apprentice_staff",
                "mage_coat",
                "mage_sash",
                "mage_trousers",
                "mage_boots",
                "mage_cape",
            ),
            "Spells and magical damage",
            ClassTheme.MAGE,
            "mage",
        ),
        CharacterClass.SUMMONER: CharacterClassDefinition(
            CharacterClass.SUMMONER,
            "Summoner",
            "Summons creatures to fight alongside them.",
            (_A.WISDOM, _A.CHARISMA),
            _stats(strength=3, dexterity=4, vitality=4, intelligence=4, wisdom=7, charisma=8),
            (_S.ARCANA, _S.ANIMAL_HANDLING, _S.PERSUASION),
            (_W.STAFF,),
            (
                "summoning_staff",
                "summoner_tunic",
                "summoner_trousers",
                "summoner_boots",
                "summoner_gloves",
                "summoner_mantle",
            ),
            "Summoned allies and companions",
            ClassTheme.SUMMONER,
            "summoner",
        ),
        CharacterClass.MONK: CharacterClassDefinition(
            CharacterClass.MONK,
            "Monk",
            "Unarmed fighter with fast multi-hit attacks.",
            (_A.DEXTERITY, _A.VITALITY),
            _stats(strength=5, dexterity=8, vitality=7, intelligence=3, wisdom=4, charisma=3),
            (_S.ACROBATICS, _S.INSIGHT, _S.MEDICINE),
            (_W.UNARMED,),
            ("hand_wraps", "monk_wrap_top", "monk_trousers"),
            "Rapid multi-hit attacks",
            ClassTheme.MONK,
            "monk",
        ),
    }
)
