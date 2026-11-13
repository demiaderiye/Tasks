"""Game-balance configuration for character progression.

Product configuration (balance values), not environment settings (config/settings.py).
Content catalogs live in ``catalog.py`` (attributes, skills, appearance), ``items.py``
(items, chests) and ``classes.py``. The mobile app mirrors nothing from here: every
reward, level and bonus is computed on the server.

Versioning: a character records the ruleset version it progresses under and every
ledger entry records the version that produced it. A published ruleset must never be
edited in place, because stored levels and grants were derived from it. To rebalance,
add a version, point ``CURRENT_RULESET_VERSION`` at it, and migrate characters explicitly
(re-deriving ``level`` from ``total_xp`` under the new curve), as 0002 did for v2.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import timedelta
from fractions import Fraction
from types import MappingProxyType

from apps.progression.catalog import Skill
from apps.progression.leveling import LevelCurve

CHARACTER_NAME_MIN_LENGTH = 2
CHARACTER_NAME_MAX_LENGTH = 30

# How far back streaks are computed from virtual occurrences (bounds read-time work).
# Streaks longer than this keep their recorded longest value; the current count caps here.
STREAK_LOOKBACK_DAYS = 366


@dataclass(frozen=True)
class TaskRewardRates:
    character_xp: int
    gold: int
    # Split across the skills the task's category maps to (see rewards.py).
    skill_xp: int


@dataclass(frozen=True)
class StreakMilestone:
    length: int
    gold: int


@dataclass(frozen=True)
class ReturnBonusRules:
    """Welcome-back gold bonus. Deliberately flat: a longer absence never earns more."""

    # Gap since the previous completion (by completion time) that makes a user "returning".
    inactivity: timedelta
    multiplier: Fraction
    # Completions the multiplier applies to, starting with the returning one.
    completions: int
    duration: timedelta
    # Minimum time between two bonuses, so going idle on purpose does not pay.
    cooldown: timedelta
    # Ceiling on all extra gold one bonus can produce.
    max_bonus_gold: int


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
    # Effective skill value = attribute // divisor + skill level + proficiency (if any).
    proficiency_bonus: int
    attribute_modifier_divisor: int
    task_streak_milestones: tuple[StreakMilestone, ...]
    daily_streak_milestones: tuple[StreakMilestone, ...]
    return_bonus: ReturnBonusRules


# Version 1 (Phase 2) was retired once every character had moved to version 2; its
# curves and task rewards were identical. Older ledger entries still record version 1.
RULESET_V2 = ProgressionRuleset(
    version=2,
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
    default_skill=Skill.INVESTIGATION,
    proficiency_bonus=2,
    attribute_modifier_divisor=2,
    task_streak_milestones=(
        StreakMilestone(3, gold=15),
        StreakMilestone(7, gold=40),
        StreakMilestone(14, gold=90),
        StreakMilestone(30, gold=200),
    ),
    daily_streak_milestones=(
        StreakMilestone(3, gold=25),
        StreakMilestone(7, gold=60),
        StreakMilestone(14, gold=130),
        StreakMilestone(30, gold=300),
    ),
    return_bonus=ReturnBonusRules(
        inactivity=timedelta(days=7),
        multiplier=Fraction(3, 2),
        completions=3,
        duration=timedelta(hours=48),
        cooldown=timedelta(days=30),
        max_bonus_gold=75,
    ),
)

RULESETS: Mapping[int, ProgressionRuleset] = MappingProxyType(
    {ruleset.version: ruleset for ruleset in (RULESET_V2,)}
)
CURRENT_RULESET_VERSION = RULESET_V2.version


def get_ruleset(version: int) -> ProgressionRuleset:
    try:
        return RULESETS[version]
    except KeyError:
        # A stored version with no ruleset means config was removed while data still
        # depends on it; fail loudly rather than guess at the player's progression.
        raise LookupError(f"Progression ruleset version {version} is not defined.") from None
