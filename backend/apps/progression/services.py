"""Character workflows: creation, attribute allocation, category → skill mapping.

Reward grants and reversals live in ledger.py; this module never changes XP or gold.
"""

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from uuid import UUID

from django.db import IntegrityError, transaction
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.progression.config import (
    CHARACTER_CLASSES,
    CURRENT_RULESET_VERSION,
    Attribute,
    CharacterClass,
    Skill,
    get_ruleset,
)
from apps.progression.exceptions import (
    AttributeLimitExceededError,
    CharacterAlreadyExistsError,
    CharacterNotFoundError,
    InsufficientAttributePointsError,
    InvalidAllocationError,
)
from apps.progression.models import CategorySkill, Character, CharacterAttributes
from apps.tasks.selectors import owned_categories


@dataclass(frozen=True)
class CharacterCreation:
    name: str
    character_class: CharacterClass
    # Optional client-generated ID: resending the same creation returns the same character.
    character_id: UUID | None = None


@dataclass(frozen=True)
class CharacterCreationResult:
    character: Character
    created: bool


def create_character(user: User, creation: CharacterCreation) -> CharacterCreationResult:
    replay = _owned_character(user, creation.character_id)
    if replay is not None:
        return CharacterCreationResult(replay, created=False)
    if Character.objects.filter(user=user, is_active=True).exists():
        raise CharacterAlreadyExistsError("You already have a character.")

    starting = CHARACTER_CLASSES[creation.character_class].starting_attributes
    try:
        with transaction.atomic():
            character = Character.objects.create(
                user=user,
                name=creation.name,
                character_class=creation.character_class,
                ruleset_version=CURRENT_RULESET_VERSION,
                **({"id": creation.character_id} if creation.character_id else {}),
            )
            CharacterAttributes.objects.create(
                character=character,
                **{attribute.value: value for attribute, value in starting.items()},
            )
    except IntegrityError:
        # A concurrent request got there first: either this same creation (return it) or
        # a different one (the one-active-character index rejected ours).
        replay = _owned_character(user, creation.character_id)
        if replay is not None:
            return CharacterCreationResult(replay, created=False)
        if Character.objects.filter(user=user, is_active=True).exists():
            raise CharacterAlreadyExistsError("You already have a character.") from None
        raise
    return CharacterCreationResult(character, created=True)


def allocate_attribute_points(user: User, allocation: Mapping[Attribute, int]) -> Character:
    """Permanently spend unspent attribute points (no respec in Phase 2)."""
    if not allocation or any(points < 1 for points in allocation.values()):
        raise InvalidAllocationError("Allocate at least one point to each listed attribute.")

    with transaction.atomic():
        # The character lock serializes allocations with each other and with reward
        # grants, so two requests can never spend the same points.
        character = (
            Character.objects.select_for_update(of=("self",))
            .select_related("attributes")
            .filter(user=user, is_active=True)
            .first()
        )
        if character is None:
            raise CharacterNotFoundError("Create a character first.")

        requested = sum(allocation.values())
        if requested > character.unspent_attribute_points:
            raise InsufficientAttributePointsError(
                "Not enough unspent attribute points.",
                details={"requested": requested, "available": character.unspent_attribute_points},
            )
        _raise_attributes(character.attributes, allocation, character.ruleset_version)
        character.unspent_attribute_points -= requested
        character.save(update_fields=["unspent_attribute_points", "updated_at"])
    return character


def set_category_skills(user: User, category_id: UUID, skills: Collection[Skill]) -> list[Skill]:
    """Replace the skills a category trains. Past grants keep their recorded skill XP."""
    category = owned_categories(user).filter(pk=category_id).first()
    if category is None:
        raise NotFound("Category not found.")
    wanted = set(skills)
    with transaction.atomic():
        CategorySkill.objects.filter(category=category).exclude(skill__in=wanted).delete()
        CategorySkill.objects.bulk_create(
            (CategorySkill(category=category, skill=skill) for skill in wanted),
            ignore_conflicts=True,
        )
    return sorted(wanted)


def _raise_attributes(
    attributes: CharacterAttributes, allocation: Mapping[Attribute, int], ruleset_version: int
) -> None:
    maximum = get_ruleset(ruleset_version).max_attribute_value
    for attribute, points in allocation.items():
        value = getattr(attributes, attribute.value) + points
        if value > maximum:
            raise AttributeLimitExceededError(
                f"{attribute.value.capitalize()} cannot exceed {maximum}.",
                details={"attribute": attribute.value, "maximum": maximum},
            )
        setattr(attributes, attribute.value, value)
    attributes.save()


def _owned_character(user: User, character_id: UUID | None) -> Character | None:
    if character_id is None:
        return None
    return Character.objects.filter(user=user, pk=character_id).first()
