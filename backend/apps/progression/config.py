"""Game-balance configuration for character progression.

This is product configuration (balance values and catalogs), not environment settings;
see config/settings.py for those. The mobile app mirrors nothing from here: every reward
and level is computed on the server.

Versioning: a character records the ruleset version it progresses under and every reward
grant records the version that produced it. A published ruleset must never be edited in
place, because stored levels and grants were derived from it. To rebalance, add a new
version, point ``CURRENT_RULESET_VERSION`` at it for new characters, and migrate existing
characters explicitly (re-deriving ``level`` from ``total_xp`` under the new curve).
"""

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from fractions import Fraction
from types import MappingProxyType

from apps.progression.leveling import LevelCurve


class Attribute(StrEnum):
    STRENGTH = "strength"
    INTELLIGENCE = "intelligence"
    DEXTERITY = "dexterity"
    VITALITY = "vitality"


class CharacterClass(StrEnum):
    WARRIOR = "warrior"
    MAGE = "mage"
    ROGUE = "rogue"


class Skill(StrEnum):
    STRENGTH_TRAINING = "strength_training"
    KNOWLEDGE = "knowledge"
    DISCIPLINE = "discipline"
    CREATIVITY = "creativity"
    PRODUCTIVITY = "productivity"


@dataclass(frozen=True)
class AttributeDefinition:
    key: Attribute
    name: str
    description: str


@dataclass(frozen=True)
class CharacterClassDefinition:
    key: CharacterClass
    name: str
    description: str
    focus: tuple[Attribute, ...]
    starting_attributes: Mapping[Attribute, int]


@dataclass(frozen=True)
class SkillDefinition:
    key: Skill
    name: str
    description: str


@dataclass(frozen=True)
class TaskRewardRates:
    character_xp: int
    gold: int
    # Split across the skills the task's category maps to (see rewards.py).
    skill_xp: int


@dataclass(frozen=True)
class ProgressionRuleset:
    version: int
    character_curve: LevelCurve
    skill_curve: LevelCurve
    attribute_points_per_level: int
    max_attribute_value: int
    task_rewards_by_difficulty: Mapping[int, TaskRewardRates]
    # Receives a task's skill XP when its category maps to no skill (or it has none).
    default_skill: Skill


ATTRIBUTES: tuple[AttributeDefinition, ...] = (
    AttributeDefinition(Attribute.STRENGTH, "Strength", "Physical power."),
    AttributeDefinition(Attribute.INTELLIGENCE, "Intelligence", "Magical and mental power."),
    AttributeDefinition(Attribute.DEXTERITY, "Dexterity", "Speed and precision."),
    AttributeDefinition(Attribute.VITALITY, "Vitality", "Physical resilience."),
)

# Every class starts with the same total (20) so the choice shapes a build without making
# any class strictly stronger; players remain free to invest anywhere afterwards.
CHARACTER_CLASSES: Mapping[CharacterClass, CharacterClassDefinition] = MappingProxyType(
    {
        CharacterClass.WARRIOR: CharacterClassDefinition(
            key=CharacterClass.WARRIOR,
            name="Warrior",
            description="Masters physical attacks and defense.",
            focus=(Attribute.STRENGTH, Attribute.VITALITY),
            starting_attributes=MappingProxyType(
                {
                    Attribute.STRENGTH: 7,
                    Attribute.INTELLIGENCE: 3,
                    Attribute.DEXTERITY: 4,
                    Attribute.VITALITY: 6,
                }
            ),
        ),
        CharacterClass.MAGE: CharacterClassDefinition(
            key=CharacterClass.MAGE,
            name="Mage",
            description="Wields magical damage and abilities.",
            focus=(Attribute.INTELLIGENCE,),
            starting_attributes=MappingProxyType(
                {
                    Attribute.STRENGTH: 3,
                    Attribute.INTELLIGENCE: 8,
                    Attribute.DEXTERITY: 4,
                    Attribute.VITALITY: 5,
                }
            ),
        ),
        CharacterClass.ROGUE: CharacterClassDefinition(
            key=CharacterClass.ROGUE,
            name="Rogue",
            description="Relies on speed, critical attacks and evasion.",
            focus=(Attribute.DEXTERITY,),
            starting_attributes=MappingProxyType(
                {
                    Attribute.STRENGTH: 4,
                    Attribute.INTELLIGENCE: 4,
                    Attribute.DEXTERITY: 8,
                    Attribute.VITALITY: 4,
                }
            ),
        ),
    }
)

SKILLS: tuple[SkillDefinition, ...] = (
    SkillDefinition(Skill.STRENGTH_TRAINING, "Strength Training", "Exercise and physical work."),
    SkillDefinition(Skill.KNOWLEDGE, "Knowledge", "Study, reading and learning."),
    SkillDefinition(Skill.DISCIPLINE, "Discipline", "Routines and showing up."),
    SkillDefinition(Skill.CREATIVITY, "Creativity", "Making, writing and designing."),
    SkillDefinition(Skill.PRODUCTIVITY, "Productivity", "Getting work and chores done."),
)

CHARACTER_NAME_MIN_LENGTH = 2
CHARACTER_NAME_MAX_LENGTH = 30

RULESET_V1 = ProgressionRuleset(
    version=1,
    # 100 * L^1.5: 100 XP for level 2, 282 more for level 3, 519 for 4, 800 for 5, ...
    character_curve=LevelCurve(base_xp=100, exponent=Fraction(3, 2), max_level=50),
    skill_curve=LevelCurve(base_xp=50, exponent=Fraction(3, 2), max_level=25),
    attribute_points_per_level=3,
    max_attribute_value=100,
    task_rewards_by_difficulty=MappingProxyType(
        {
            1: TaskRewardRates(character_xp=10, gold=5, skill_xp=5),
            2: TaskRewardRates(character_xp=25, gold=10, skill_xp=12),
            3: TaskRewardRates(character_xp=50, gold=20, skill_xp=25),
            4: TaskRewardRates(character_xp=75, gold=35, skill_xp=37),
            5: TaskRewardRates(character_xp=100, gold=50, skill_xp=50),
        }
    ),
    default_skill=Skill.DISCIPLINE,
)

RULESETS: Mapping[int, ProgressionRuleset] = MappingProxyType({RULESET_V1.version: RULESET_V1})
CURRENT_RULESET_VERSION = RULESET_V1.version


def get_ruleset(version: int) -> ProgressionRuleset:
    try:
        return RULESETS[version]
    except KeyError:
        # A stored version with no ruleset means config was removed while data still
        # depends on it; fail loudly rather than guess at the player's progression.
        raise LookupError(f"Progression ruleset version {version} is not defined.") from None
