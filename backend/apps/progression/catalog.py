"""Character content catalog: attributes and skills.

Single source of truth: the API's catalog endpoint serves these definitions and the
mobile app renders from it (cached offline), so no other copy exists. Appearance options
come from the bundled art (appearance.py, appearance_assets.py). Balance numbers
(rewards, curves, milestones) live in ``config.py``; items and chests in ``items.py``;
classes in ``classes.py``.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from types import MappingProxyType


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
    # Short label for compact displays such as "+1 STR".
    abbreviation: str


@dataclass(frozen=True)
class SkillDefinition:
    key: Skill
    name: str
    description: str
    # Governing attribute: half of it (effective, incl. equipment) adds to the skill value.
    attribute: Attribute
    icon: str


ATTRIBUTES: tuple[AttributeDefinition, ...] = (
    AttributeDefinition(Attribute.STRENGTH, "Strength", "Physical power.", "STR"),
    AttributeDefinition(Attribute.DEXTERITY, "Dexterity", "Speed and precision.", "DEX"),
    AttributeDefinition(Attribute.VITALITY, "Vitality", "Physical resilience and health.", "VIT"),
    AttributeDefinition(Attribute.INTELLIGENCE, "Intelligence", "Scientific knowledge.", "INT"),
    AttributeDefinition(Attribute.WISDOM, "Wisdom", "Magical knowledge.", "WIS"),
    AttributeDefinition(Attribute.CHARISMA, "Charisma", "Likeability and influence.", "CHA"),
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
