"""Pure reward calculation: what a completed task is worth under a ruleset.

Deciding *whether* a completion earns anything (character exists, not already granted)
is the ledger's job; this module only prices it.
"""

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from types import MappingProxyType

from apps.progression.config import SKILLS, ProgressionRuleset, Skill

_SKILL_ORDER = {definition.key: index for index, definition in enumerate(SKILLS)}


@dataclass(frozen=True)
class RewardAmounts:
    character_xp: int
    gold: int
    skill_xp: Mapping[Skill, int]


def calculate_task_reward(
    ruleset: ProgressionRuleset, difficulty: int, skills: Collection[Skill]
) -> RewardAmounts:
    """Rates come from the difficulty table; skill XP is split across ``skills``.

    Splitting (instead of paying each mapped skill in full) keeps a category mapped to
    every skill from earning more in total than a focused one.
    """
    rates = ruleset.task_rewards_by_difficulty.get(difficulty)
    if rates is None:
        raise ValueError(f"No reward rates for task difficulty {difficulty}.")
    targets = sorted(set(skills) or {ruleset.default_skill}, key=_SKILL_ORDER.__getitem__)
    return RewardAmounts(
        character_xp=rates.character_xp,
        gold=rates.gold,
        skill_xp=MappingProxyType(_split_evenly(rates.skill_xp, targets)),
    )


def _split_evenly(amount: int, skills: list[Skill]) -> dict[Skill, int]:
    # Integer split; the remainder goes to the earliest skills in catalog order, so the
    # parts always add up to exactly ``amount`` and the result is deterministic.
    share, remainder = divmod(amount, len(skills))
    return {skill: share + (1 if index < remainder else 0) for index, skill in enumerate(skills)}
