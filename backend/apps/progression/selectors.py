"""Read-side queries and the derived character sheet (no writes).

All queries are scoped through the owning user (or an already user-scoped object).
"""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from django.db.models import Prefetch, QuerySet

from apps.accounts.models import User
from apps.progression.catalog import SKILLS, Attribute, Skill, SkillDefinition
from apps.progression.classes import CHARACTER_CLASSES, CharacterClass
from apps.progression.config import get_ruleset
from apps.progression.exceptions import CharacterNotFoundError
from apps.progression.leveling import LevelProgress
from apps.progression.models import (
    CategorySkill,
    Character,
    ChestOpening,
    InventoryItem,
    ReturnBonus,
    RewardGrant,
    RewardKind,
    RewardSkillXp,
    RewardSource,
)
from apps.progression.return_bonus import active_return_bonus
from apps.progression.stats import effective_attributes, effective_skill_value, equipment_modifiers


@dataclass(frozen=True)
class SkillStanding:
    definition: SkillDefinition
    progress: LevelProgress
    proficient: bool
    effective_value: int

    @property
    def skill(self) -> Skill:
        return self.definition.key


@dataclass(frozen=True)
class CharacterSheet:
    """Everything a client shows for a character, derived server-side."""

    character: Character
    progress: LevelProgress
    base_attributes: dict[str, int]
    equipment_bonuses: dict[str, int]
    effective_attributes: dict[str, int]
    max_attribute_value: int
    skills: list[SkillStanding]
    return_bonus: ReturnBonus | None
    updated_at: datetime


def active_character(user: User) -> Character:
    character = (
        Character.objects.filter(user=user, is_active=True)
        .select_related("attributes", "user__settings")
        .prefetch_related("skills")
        .first()
    )
    if character is None:
        raise CharacterNotFoundError("Create a character first.")
    return character


def character_sheet(character: Character) -> CharacterSheet:
    ruleset = get_ruleset(character.ruleset_version)
    base = {a: getattr(character.attributes, a.value) for a in Attribute}
    equipped = character.inventory.exclude(equipped_slot="").values_list("item_key", flat=True)
    bonuses = equipment_modifiers(equipped)
    effective = effective_attributes(base, bonuses)
    proficient = set(CHARACTER_CLASSES[CharacterClass(character.character_class)].proficient_skills)
    # Uses the prefetch from active_character when present.
    skill_xp = {row.skill: row.total_xp for row in character.skills.all()}

    def standing(definition: SkillDefinition) -> SkillStanding:
        progress = ruleset.skill_curve.progress(skill_xp.get(definition.key, 0))
        is_proficient = definition.key in proficient
        value = effective_skill_value(
            ruleset, effective[definition.attribute], progress.level, proficient=is_proficient
        )
        return SkillStanding(definition, progress, is_proficient, value)

    return CharacterSheet(
        character=character,
        progress=ruleset.character_curve.progress(character.total_xp),
        base_attributes={a.value: v for a, v in base.items()},
        equipment_bonuses={a.value: v for a, v in bonuses.items()},
        effective_attributes={a.value: v for a, v in effective.items()},
        max_attribute_value=ruleset.max_attribute_value,
        skills=[standing(definition) for definition in SKILLS],
        return_bonus=active_return_bonus(character),
        updated_at=max(character.updated_at, character.attributes.updated_at),
    )


def owned_inventory(character: Character) -> QuerySet[InventoryItem]:
    # Equipped items first (non-empty slot sorts after ""), then by item.
    return character.inventory.order_by("-equipped_slot", "item_key", "created_at")


def chest_history(character: Character) -> QuerySet[ChestOpening]:
    return character.chest_openings.prefetch_related("items").order_by("-created_at")


def reward_history(character: Character) -> QuerySet[RewardGrant]:
    return (
        RewardGrant.objects.filter(character=character)
        .select_related("task_completion__task", "chest_opening")
        .prefetch_related(_ordered_skill_lines())
        .order_by("-created_at", "-id")
    )


def completion_reward(completion_id: UUID, kind: RewardKind) -> RewardGrant | None:
    """The task reward (or its reversal) recorded for one completion. Completion IDs
    come from user-scoped completion queries, so no extra ownership filter is needed."""
    return (
        RewardGrant.objects.filter(
            task_completion_id=completion_id,
            kind=kind,
            source_type=RewardSource.TASK_COMPLETION,
        )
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
