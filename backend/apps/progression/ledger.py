"""Reward ledger workflow: grant and reverse task-completion rewards.

Runs inside the task completion transaction (receivers.py), so a completion and its
reward commit or roll back together; a failure here aborts the completion rather than
leaving it unrewarded.

Concurrency: every balance change first locks the character row (SELECT ... FOR UPDATE).
The completion service already holds the task lock, so the order is always
task → character; attribute allocation takes only the character lock, so the two
cannot deadlock. The idempotency check runs under that lock, and the partial unique index
on ``(task_completion, kind)`` is the database-level guarantee behind it.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from uuid import UUID

from django.db import transaction

from apps.progression.config import Skill, get_ruleset
from apps.progression.exceptions import RewardAlreadySpentError
from apps.progression.leveling import CharacterXpState, apply_xp_change
from apps.progression.models import (
    CategorySkill,
    Character,
    RewardGrant,
    RewardKind,
    RewardSkillXp,
    RewardSource,
    SkillProgress,
)
from apps.progression.rewards import calculate_task_reward
from apps.tasks.events import TaskCompletedEvent, TaskCompletionReopenedEvent


@dataclass(frozen=True)
class LedgerEntry:
    kind: RewardKind
    completion_id: UUID
    ruleset_version: int
    character_xp: int
    gold: int
    skill_xp: Mapping[Skill, int]
    reverses: RewardGrant | None = None


# atomic: normally a savepoint inside the completion transaction, but the ledger must also
# be safe to call on its own (e.g. a reprocessing script).
@transaction.atomic
def grant_completion_reward(event: TaskCompletedEvent) -> RewardGrant | None:
    """Reward a completion once; returns the existing grant when called again."""
    character = (
        Character.objects.select_for_update().filter(user_id=event.user_id, is_active=True).first()
    )
    # Policy: only completions made after the character exists earn rewards. Completing
    # tasks without a character stays fully valid, and history is never backfilled.
    if character is None or event.completed_at < character.created_at:
        return None

    existing = _entry_for(event.completion_id, RewardKind.GRANT)
    if existing is not None:
        return existing

    ruleset = get_ruleset(character.ruleset_version)
    amounts = calculate_task_reward(ruleset, event.difficulty, _category_skills(event.category_id))
    return _record(
        character,
        LedgerEntry(
            kind=RewardKind.GRANT,
            completion_id=event.completion_id,
            ruleset_version=ruleset.version,
            character_xp=amounts.character_xp,
            gold=amounts.gold,
            skill_xp=amounts.skill_xp,
        ),
    )


@transaction.atomic
def reverse_completion_reward(event: TaskCompletionReopenedEvent) -> RewardGrant | None:
    """Undo a reopened completion's grant exactly; no-op if it earned nothing."""
    grant = _entry_for(event.completion_id, RewardKind.GRANT)
    if grant is None:
        return None
    # The character that received the grant, even if another one becomes active later.
    character = Character.objects.select_for_update().get(pk=grant.character_id)

    existing = _entry_for(event.completion_id, RewardKind.REVERSAL)
    if existing is not None:
        return existing
    if character.gold < grant.gold:
        raise RewardAlreadySpentError(
            "This task's gold has already been spent, so it cannot be reopened.",
            details={"gold_required": grant.gold, "gold_available": character.gold},
        )

    # Reversals copy the recorded amounts instead of re-pricing, so a later ruleset or
    # category-mapping change can never make a reversal differ from its grant.
    return _record(
        character,
        LedgerEntry(
            kind=RewardKind.REVERSAL,
            completion_id=event.completion_id,
            ruleset_version=grant.ruleset_version,
            character_xp=-grant.character_xp,
            gold=-grant.gold,
            skill_xp={Skill(line.skill): -line.skill_xp for line in grant.skill_xp.all()},
            reverses=grant,
        ),
    )


def _record(character: Character, entry: LedgerEntry) -> RewardGrant:
    """Write one ledger entry and move every balance by exactly its amounts."""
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
        source_type=RewardSource.TASK_COMPLETION,
        task_completion_id=entry.completion_id,
        reverses=entry.reverses,
        ruleset_version=entry.ruleset_version,
        character_xp=entry.character_xp,
        gold=entry.gold,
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


def _entry_for(completion_id: UUID, kind: RewardKind) -> RewardGrant | None:
    return (
        RewardGrant.objects.filter(task_completion_id=completion_id, kind=kind)
        .prefetch_related("skill_xp")
        .first()
    )


def _category_skills(category_id: UUID | None) -> list[Skill]:
    if category_id is None:
        return []
    skills = CategorySkill.objects.filter(category_id=category_id).values_list("skill", flat=True)
    return [Skill(skill) for skill in skills]
