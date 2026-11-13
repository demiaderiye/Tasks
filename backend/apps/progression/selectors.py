"""Read-side queries and the derived character sheet.

All queries are scoped through the owning user (or an already user-scoped object).
"""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from django.db.models import Prefetch, QuerySet

from apps.accounts.models import User
from apps.progression.config import ATTRIBUTES, SKILLS, Skill, get_ruleset
from apps.progression.exceptions import CharacterNotFoundError
from apps.progression.leveling import LevelProgress
from apps.progression.models import (
    CategorySkill,
    Character,
    RewardGrant,
    RewardKind,
    RewardSkillXp,
)


@dataclass(frozen=True)
class SkillStanding:
    skill: Skill
    name: str
    progress: LevelProgress


@dataclass(frozen=True)
class CharacterSheet:
    """Everything a client shows for a character, with levels derived server-side."""

    character: Character
    progress: LevelProgress
    attributes: dict[str, int]
    max_attribute_value: int
    skills: list[SkillStanding]
    updated_at: datetime


def active_character(user: User) -> Character:
    character = (
        Character.objects.filter(user=user, is_active=True)
        .select_related("attributes")
        .prefetch_related("skills")
        .first()
    )
    if character is None:
        raise CharacterNotFoundError("Create a character first.")
    return character


def character_sheet(character: Character) -> CharacterSheet:
    ruleset = get_ruleset(character.ruleset_version)
    # Uses the prefetch from active_character when present.
    skill_xp = {progress.skill: progress.total_xp for progress in character.skills.all()}
    # Every catalog skill is listed, including ones not trained yet (0 XP).
    skills = [
        SkillStanding(
            skill=definition.key,
            name=definition.name,
            progress=ruleset.skill_curve.progress(skill_xp.get(definition.key, 0)),
        )
        for definition in SKILLS
    ]
    return CharacterSheet(
        character=character,
        progress=ruleset.character_curve.progress(character.total_xp),
        attributes={
            definition.key.value: getattr(character.attributes, definition.key.value)
            for definition in ATTRIBUTES
        },
        max_attribute_value=ruleset.max_attribute_value,
        skills=skills,
        updated_at=max(character.updated_at, character.attributes.updated_at),
    )


def reward_history(character: Character) -> QuerySet[RewardGrant]:
    return (
        RewardGrant.objects.filter(character=character)
        .select_related("task_completion__task")
        .prefetch_related(_ordered_skill_lines())
        .order_by("-created_at", "-id")
    )


def completion_reward(completion_id: UUID, kind: RewardKind) -> RewardGrant | None:
    """The grant (or reversal) recorded for one completion. Completion IDs come from
    user-scoped completion queries, so no extra ownership filter is needed."""
    return (
        RewardGrant.objects.filter(task_completion_id=completion_id, kind=kind)
        .prefetch_related(_ordered_skill_lines())
        .first()
    )


def category_skill_mappings(user: User) -> dict[UUID, list[str]]:
    rows = CategorySkill.objects.filter(category__user=user).order_by("skill")
    mappings: dict[UUID, list[str]] = {}
    for row in rows:
        mappings.setdefault(row.category_id, []).append(row.skill)
    return mappings


def _ordered_skill_lines() -> Prefetch[str, QuerySet[RewardSkillXp], str]:
    return Prefetch("skill_xp", queryset=RewardSkillXp.objects.order_by("skill"))
