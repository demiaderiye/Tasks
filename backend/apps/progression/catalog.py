"""Character content catalog: attributes, skills and appearance options.

Single source of truth: the API's catalog endpoint serves these definitions and the
mobile app renders from it (cached offline), so no other copy exists. Balance numbers
(rewards, curves, milestones) live in ``config.py``; items and chests in ``items.py``;
classes in ``classes.py``.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from types import MappingProxyType

from apps.progression.palette import EyeColor, HairColor, OutfitColor, SkinTone


class Attribute(StrEnum):
    STRENGTH = "strength"
    DEXTERITY = "dexterity"
    VITALITY = "vitality"
    INTELLIGENCE = "intelligence"
    WISDOM = "wisdom"
    CHARISMA = "charisma"


class Skill(StrEnum):
    ACROBATICS = "acrobatics"
    ANIMAL_HANDLING = "animal_handling"
    ARCANA = "arcana"
    DECEPTION = "deception"
    HISTORY = "history"
    INSIGHT = "insight"
    INTIMIDATION = "intimidation"
    INVESTIGATION = "investigation"
    MEDICINE = "medicine"
    PERCEPTION = "perception"
    PERFORMANCE = "performance"
    PERSUASION = "persuasion"
    SLEIGHT_OF_HAND = "sleight_of_hand"
    STEALTH = "stealth"
    SURVIVAL = "survival"


@dataclass(frozen=True)
class AttributeDefinition:
    key: Attribute
    name: str
    description: str


@dataclass(frozen=True)
class SkillDefinition:
    key: Skill
    name: str
    description: str
    # Governing attribute: half of it (effective, incl. equipment) adds to the skill value.
    attribute: Attribute
    icon: str


ATTRIBUTES: tuple[AttributeDefinition, ...] = (
    AttributeDefinition(Attribute.STRENGTH, "Strength", "Physical power."),
    AttributeDefinition(Attribute.DEXTERITY, "Dexterity", "Speed and precision."),
    AttributeDefinition(Attribute.VITALITY, "Vitality", "Physical resilience and health."),
    AttributeDefinition(Attribute.INTELLIGENCE, "Intelligence", "Scientific knowledge."),
    AttributeDefinition(Attribute.WISDOM, "Wisdom", "Magical knowledge."),
    AttributeDefinition(Attribute.CHARISMA, "Charisma", "Likeability and influence."),
)

_A = Attribute
SKILLS: tuple[SkillDefinition, ...] = (
    SkillDefinition(
        Skill.ACROBATICS,
        "Acrobatics",
        "Balance, agility and athletic feats.",
        _A.STRENGTH,
        "body-outline",
    ),
    SkillDefinition(
        Skill.ANIMAL_HANDLING,
        "Animal Handling",
        "Calming and caring for animals.",
        _A.INTELLIGENCE,
        "paw-outline",
    ),
    SkillDefinition(
        Skill.ARCANA, "Arcana", "Lore of spells and magical things.", _A.WISDOM, "sparkles-outline"
    ),
    SkillDefinition(
        Skill.DECEPTION, "Deception", "Bluffing and misdirection.", _A.CHARISMA, "eye-off-outline"
    ),
    SkillDefinition(
        Skill.HISTORY,
        "History",
        "Knowledge of past people and events.",
        _A.INTELLIGENCE,
        "library-outline",
    ),
    SkillDefinition(
        Skill.INSIGHT, "Insight", "Reading intentions and moods.", _A.WISDOM, "bulb-outline"
    ),
    SkillDefinition(
        Skill.INTIMIDATION,
        "Intimidation",
        "Influence through presence.",
        _A.CHARISMA,
        "flame-outline",
    ),
    SkillDefinition(
        Skill.INVESTIGATION,
        "Investigation",
        "Finding clues and solving problems.",
        _A.INTELLIGENCE,
        "search-outline",
    ),
    SkillDefinition(
        Skill.MEDICINE,
        "Medicine",
        "Tending wounds and staying healthy.",
        _A.WISDOM,
        "medkit-outline",
    ),
    SkillDefinition(
        Skill.PERCEPTION, "Perception", "Noticing what others miss.", _A.INTELLIGENCE, "eye-outline"
    ),
    SkillDefinition(
        Skill.PERFORMANCE,
        "Performance",
        "Music, art and entertaining.",
        _A.DEXTERITY,
        "musical-notes-outline",
    ),
    SkillDefinition(
        Skill.PERSUASION,
        "Persuasion",
        "Convincing others honestly.",
        _A.CHARISMA,
        "chatbubbles-outline",
    ),
    SkillDefinition(
        Skill.SLEIGHT_OF_HAND,
        "Sleight of Hand",
        "Nimble, precise handiwork.",
        _A.DEXTERITY,
        "hand-left-outline",
    ),
    SkillDefinition(
        Skill.STEALTH, "Stealth", "Moving unseen and unheard.", _A.DEXTERITY, "moon-outline"
    ),
    SkillDefinition(
        Skill.SURVIVAL,
        "Survival",
        "Self-reliance, chores and the outdoors.",
        _A.INTELLIGENCE,
        "leaf-outline",
    ),
)

SKILL_DEFINITIONS: Mapping[Skill, SkillDefinition] = MappingProxyType({s.key: s for s in SKILLS})

# Default category -> skill suggestions, used only while a category has no explicit
# mapping. Matched against the lower-cased category name (whole words or prefixes).
SKILL_KEYWORDS: Mapping[Skill, tuple[str, ...]] = MappingProxyType(
    {
        Skill.ACROBATICS: (
            "exercise",
            "fitness",
            "gym",
            "workout",
            "sport",
            "run",
            "yoga",
            "health",
        ),
        Skill.HISTORY: ("study", "school", "class", "course", "learn", "history"),
        # Not "work": it would also match "workout". Plain work tasks get the default skill
        # (Investigation) anyway.
        Skill.INVESTIGATION: ("research", "project", "code", "job", "office", "career"),
        Skill.PERCEPTION: ("read", "book", "news"),
        Skill.PERSUASION: ("social", "friend", "family", "network", "meeting"),
        Skill.PERFORMANCE: ("music", "art", "write", "creative", "craft", "hobby"),
        Skill.SURVIVAL: ("home", "house", "chore", "clean", "cook", "garden", "errand"),
        Skill.MEDICINE: ("medic", "doctor", "sleep", "meditat", "self-care", "selfcare"),
        Skill.ANIMAL_HANDLING: ("pet", "dog", "cat", "animal"),
        Skill.ARCANA: ("magic", "spirit", "mind"),
    }
)


# --- Appearance -------------------------------------------------------------------------


@dataclass(frozen=True)
class AppearanceOption:
    key: str
    name: str
    # Render hint for the portrait (hex color) when the option is a color.
    color: str | None = None


@dataclass(frozen=True)
class AppearanceFeature:
    key: str
    name: str
    options: tuple[AppearanceOption, ...]
    default: str


def _colors(*pairs: tuple[str, str, str | None]) -> tuple[AppearanceOption, ...]:
    return tuple(AppearanceOption(key, name, color) for key, name, color in pairs)


# Appearance format version: stored with each character. Adding options is compatible;
# removing or renaming one requires a new version and a data migration.
APPEARANCE_VERSION = 1

APPEARANCE_FEATURES: tuple[AppearanceFeature, ...] = (
    AppearanceFeature(
        "build",
        "Build",
        (AppearanceOption("slim", "Slim"), AppearanceOption("broad", "Broad")),
        default="slim",
    ),
    AppearanceFeature(
        "skin_tone",
        "Skin tone",
        _colors(
            ("porcelain", "Porcelain", SkinTone.PORCELAIN),
            ("sand", "Sand", SkinTone.SAND),
            ("honey", "Honey", SkinTone.HONEY),
            ("bronze", "Bronze", SkinTone.BRONZE),
            ("umber", "Umber", SkinTone.UMBER),
            ("ebony", "Ebony", SkinTone.EBONY),
        ),
        default="sand",
    ),
    AppearanceFeature(
        "hairstyle",
        "Hairstyle",
        (
            AppearanceOption("short", "Short"),
            AppearanceOption("long", "Long"),
            AppearanceOption("curly", "Curly"),
            AppearanceOption("ponytail", "Ponytail"),
            AppearanceOption("mohawk", "Mohawk"),
            AppearanceOption("bald", "Bald"),
        ),
        default="short",
    ),
    AppearanceFeature(
        "hair_color",
        "Hair color",
        _colors(
            ("black", "Black", HairColor.BLACK),
            ("brown", "Brown", HairColor.BROWN),
            ("auburn", "Auburn", HairColor.AUBURN),
            ("blonde", "Blonde", HairColor.BLONDE),
            ("silver", "Silver", HairColor.SILVER),
            ("azure", "Azure", HairColor.AZURE),
        ),
        default="brown",
    ),
    AppearanceFeature(
        "eye_color",
        "Eye color",
        _colors(
            ("brown", "Brown", EyeColor.BROWN),
            ("hazel", "Hazel", EyeColor.HAZEL),
            ("green", "Green", EyeColor.GREEN),
            ("blue", "Blue", EyeColor.BLUE),
            ("gray", "Gray", EyeColor.GRAY),
            ("violet", "Violet", EyeColor.VIOLET),
        ),
        default="brown",
    ),
    AppearanceFeature(
        "outfit",
        "Outfit",
        _colors(
            ("class", "Class colors", None),
            ("tunic", "Traveler's tunic", OutfitColor.TUNIC),
            ("robe", "Scholar's robe", OutfitColor.ROBE),
            ("leather", "Leather jerkin", OutfitColor.LEATHER),
            ("plate", "Plate armor", OutfitColor.PLATE),
        ),
        default="class",
    ),
    AppearanceFeature(
        "accessory",
        "Accessory",
        (
            AppearanceOption("none", "None"),
            AppearanceOption("glasses", "Glasses"),
            AppearanceOption("earring", "Earring"),
            AppearanceOption("scar", "Scar"),
            AppearanceOption("hood", "Hood"),
        ),
        default="none",
    ),
)

APPEARANCE_FEATURE_MAP: Mapping[str, AppearanceFeature] = MappingProxyType(
    {feature.key: feature for feature in APPEARANCE_FEATURES}
)


def default_appearance() -> dict[str, str]:
    return {feature.key: feature.default for feature in APPEARANCE_FEATURES}
