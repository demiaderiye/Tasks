"""Reward ledger workflow: the only code that moves XP, gold and skill XP balances.

Task rewards are granted inside the task completion transaction (receivers.py), so a
completion and its reward commit or roll back together. Streak milestones (streaks.py),
the welcome-back bonus (return_bonus.py) and gold spending (chests.py) all write through
``record_entry``: one ledger, one set of balance rules.

Concurrency: every balance change first locks the character row (SELECT ... FOR UPDATE).
The completion service already holds the task lock, so the order is always
task → character; other writers take only the character lock, so they cannot deadlock.
Idempotency checks run under that lock, and the ledger's unique constraints are the
database-level guarantee behind them.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from uuid import UUID

from django.db import transaction

from apps.progression.catalog import Skill
from apps.progression.config import get_ruleset
from apps.progression.exceptions import RewardAlreadySpentError
from apps.progression.leveling import CharacterXpState, apply_xp_change
from apps.progression.models import (
    CategorySkill,
    Character,
    ChestOpening,
    ReturnBonus,
    RewardGrant,
    RewardKind,
    RewardSkillXp,
    RewardSource,
    SkillProgress,
)
from apps.progression.return_bonus import claim_bonus_gold
from apps.progression.rewards import calculate_task_reward, suggested_skills
from apps.tasks.events import TaskCompletedEvent, TaskCompletionReopenedEvent
from apps.tasks.models import TaskCategory


@dataclass(frozen=True)
class LedgerEntry:
    kind: RewardKind
    source_type: RewardSource
    ruleset_version: int
    character_xp: int = 0
    gold: int = 0
    skill_xp: Mapping[Skill, int] = field(default_factory=dict)
    completion_id: UUID | None = None
    source_key: str = ""
    chest_opening: ChestOpening | None = None
    reverses: RewardGrant | None = None
    bonus_gold: int = 0
    return_bonus: ReturnBonus | None = None


# atomic: normally a savepoint inside the completion transaction, but the ledger must also
# be safe to call on its own (e.g. a reprocessing script).
@transaction.atomic
def grant_completion_reward(event: TaskCompletedEvent) -> RewardGrant | None:
    """Reward a completion once; returns the existing grant when called again."""
    character = Character.objects.locked_active(event.user_id)
    # Policy: only completions made after the character exists earn rewards. Completing
    # tasks without a character stays fully valid, and history is never backfilled.
    if character is None or event.completed_at < character.created_at:
        return None

    existing = _task_grant(event.completion_id)
    if existing is not None:
        return existing

    ruleset = get_ruleset(character.ruleset_version)
    amounts = calculate_task_reward(ruleset, event.difficulty, _category_skills(event.category_id))
    bonus, return_bonus = claim_bonus_gold(character, event, amounts.gold, ruleset)
    return record_entry(
        character,
        LedgerEntry(
            kind=RewardKind.GRANT,
            source_type=RewardSource.TASK_COMPLETION,
            completion_id=event.completion_id,
            ruleset_version=ruleset.version,
            character_xp=amounts.character_xp,
            gold=amounts.gold + bonus,
            bonus_gold=bonus,
            return_bonus=return_bonus,
            skill_xp=amounts.skill_xp,
        ),
    )


@transaction.atomic
def reverse_completion_reward(event: TaskCompletionReopenedEvent) -> RewardGrant | None:
    """Undo everything a reopened completion earned (task reward and any streak
    milestones it reached), exactly. Returns the task reward's reversal, if any."""
    grants = list(
        RewardGrant.objects.filter(task_completion_id=event.completion_id, kind=RewardKind.GRANT)
        .prefetch_related("skill_xp")
        .order_by("created_at")
    )
    if not grants:
        return None
    # The character that received the grants, even if another one becomes active later.
    character = Character.objects.select_for_update().get(pk=grants[0].character_id)

    pending = [grant for grant in grants if not _has_reversal(grant)]
    gold_needed = sum(grant.gold for grant in pending)
    if character.gold < gold_needed:
        # Never let a reopen push gold negative (it was spent, e.g. on a chest): the
        # completion stays done instead, so complete → spend → reopen cannot mint gold.
        raise RewardAlreadySpentError(
            "This task's gold has already been spent, so it cannot be reopened.",
            details={"gold_required": gold_needed, "gold_available": character.gold},
        )
    for grant in pending:
        # Reversals copy the recorded amounts instead of re-pricing, so a later ruleset or
        # category-mapping change can never make a reversal differ from its grant.
        record_entry(
            character,
            LedgerEntry(
                kind=RewardKind.REVERSAL,
                source_type=RewardSource(grant.source_type),
                source_key=grant.source_key,
                completion_id=event.completion_id,
                ruleset_version=grant.ruleset_version,
                character_xp=-grant.character_xp,
                gold=-grant.gold,
                bonus_gold=-grant.bonus_gold,
                return_bonus=grant.return_bonus,
                skill_xp={Skill(line.skill): -line.skill_xp for line in grant.skill_xp.all()},
                reverses=grant,
            ),
        )
    return RewardGrant.objects.filter(
        task_completion_id=event.completion_id,
        kind=RewardKind.REVERSAL,
        source_type=RewardSource.TASK_COMPLETION,
    ).first()


def record_entry(character: Character, entry: LedgerEntry) -> RewardGrant:
    """Write one ledger entry and move every balance by exactly its amounts.

    The caller holds the character row lock (``Character.objects.locked_active``).
    """
    ruleset = get_ruleset(character.ruleset_version)
    xp_change = apply_xp_change(
        ruleset.character_curve,
        ruleset.attribute_points_per_level,
        CharacterXpState(character.total_xp, character.highest_level),
        entry.character_xp,
    )
    grant = RewardGrant.objects.create(
        character=character,
        kind=entry.kind,
        source_type=entry.source_type,
        source_key=entry.source_key,
        task_completion_id=entry.completion_id,
        chest_opening=entry.chest_opening,
        reverses=entry.reverses,
        ruleset_version=entry.ruleset_version,
        character_xp=entry.character_xp,
        gold=entry.gold,
        bonus_gold=entry.bonus_gold,
        return_bonus=entry.return_bonus,
        level_before=xp_change.level_before,
        level_after=xp_change.level_after,
        attribute_points_awarded=xp_change.attribute_points_awarded,
    )
    RewardSkillXp.objects.bulk_create(
        RewardSkillXp(grant=grant, skill=skill, skill_xp=amount)
        for skill, amount in entry.skill_xp.items()
    )
    _apply_skill_xp(character, entry.skill_xp)

    character.total_xp = xp_change.total_xp
    character.level = xp_change.level_after
    character.highest_level = xp_change.highest_level
    character.unspent_attribute_points += xp_change.attribute_points_awarded
    character.gold += entry.gold
    character.save(
        update_fields=[
            "total_xp",
            "level",
            "highest_level",
            "unspent_attribute_points",
            "gold",
            "updated_at",
        ]
    )
    return grant


def _apply_skill_xp(character: Character, skill_xp: Mapping[Skill, int]) -> None:
    # Safe without row locks on SkillProgress: every writer holds the character lock.
    for skill, amount in skill_xp.items():
        progress, _ = SkillProgress.objects.get_or_create(character=character, skill=skill)
        progress.total_xp += amount
        progress.save(update_fields=["total_xp", "updated_at"])


def _task_grant(completion_id: UUID) -> RewardGrant | None:
    return (
        RewardGrant.objects.filter(
            task_completion_id=completion_id,
            kind=RewardKind.GRANT,
            source_type=RewardSource.TASK_COMPLETION,
        )
        .prefetch_related("skill_xp")
        .first()
    )


def _has_reversal(grant: RewardGrant) -> bool:
    return RewardGrant.objects.filter(reverses=grant).exists()


def _category_skills(category_id: UUID | None) -> list[Skill]:
    """Explicit category mapping, else keyword suggestions from the category name; the
    ruleset's default skill covers the rest (calculate_task_reward)."""
    if category_id is None:
        return []
    explicit = CategorySkill.objects.filter(category_id=category_id).values_list("skill", flat=True)
    if explicit:
        return [Skill(skill) for skill in explicit]
    name = TaskCategory.objects.filter(pk=category_id).values_list("name", flat=True).first()
    return suggested_skills(name or "")
