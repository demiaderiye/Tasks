"""Character workflows: creation, appearance, attribute allocation, category → skill
mapping. Reward grants, reversals and spending live in ledger.py; inventory in
inventory.py; this module never changes XP or gold.
"""

from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.progression.catalog import (
    APPEARANCE_FEATURE_MAP,
    APPEARANCE_VERSION,
    Attribute,
    Skill,
    default_appearance,
)
from apps.progression.classes import CHARACTER_CLASSES, CharacterClass
from apps.progression.config import CURRENT_RULESET_VERSION, get_ruleset
from apps.progression.exceptions import (
    AttributeLimitExceededError,
    CharacterAlreadyExistsError,
    InsufficientAttributePointsError,
    InvalidAllocationError,
    InvalidAppearanceError,
)
from apps.progression.inventory import grant_starting_kit
from apps.progression.models import CategorySkill, Character, CharacterAttributes
from apps.tasks.selectors import owned_categories


@dataclass(frozen=True)
class CharacterCreation:
    name: str
    character_class: CharacterClass
    # Optional client-generated ID: resending the same creation returns the same character.
    character_id: UUID | None = None
    # Partial choices are fine: missing features take their defaults.
    appearance: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class CharacterCreationResult:
    character: Character
    created: bool


def validated_appearance(choices: Mapping[str, Any]) -> dict[str, str]:
    """Complete appearance from (possibly partial) choices; unknown features or options
    are rejected rather than stored, so the JSON column only ever holds catalog values."""
    errors: dict[str, str] = {}
    appearance = default_appearance()
    for feature_key, option in choices.items():
        feature = APPEARANCE_FEATURE_MAP.get(feature_key)
        if feature is None:
            errors[feature_key] = "Unknown appearance feature."
        elif option not in {choice.key for choice in feature.options}:
            errors[feature_key] = f"Unknown option for {feature.name}."
        else:
            appearance[feature_key] = option
    if errors:
        raise InvalidAppearanceError("Invalid appearance.", details=errors)
    return appearance


def create_character(user: User, creation: CharacterCreation) -> CharacterCreationResult:
    replay = _replayed_creation(user, creation.character_id)
    if replay is not None:
        return replay

    appearance = validated_appearance(creation.appearance)
    class_definition = CHARACTER_CLASSES[creation.character_class]
    try:
        with transaction.atomic():
            character = Character.objects.create(
                user=user,
                name=creation.name,
                character_class=creation.character_class,
                ruleset_version=CURRENT_RULESET_VERSION,
                appearance=appearance,
                appearance_version=APPEARANCE_VERSION,
                **({"id": creation.character_id} if creation.character_id else {}),
            )
            CharacterAttributes.objects.create(
                character=character,
                **{
                    attribute.value: value
                    for attribute, value in class_definition.starting_attributes.items()
                },
            )
            grant_starting_kit(character, class_definition)
    except IntegrityError:
        # A concurrent request got there first: either this same creation (return it) or
        # a different one (the one-active-character index rejected ours: conflict).
        replay = _replayed_creation(user, creation.character_id)
        if replay is not None:
            return replay
        raise
    return CharacterCreationResult(character, created=True)


def update_appearance(user: User, choices: Mapping[str, Any]) -> Character:
    """Cosmetic only: class, level, XP, attributes, skills and items are untouched."""
    appearance = validated_appearance(choices)
    with transaction.atomic():
        character = Character.objects.require_locked_active(user.pk)
        character.appearance = appearance
        character.appearance_version = APPEARANCE_VERSION
        character.save(update_fields=["appearance", "appearance_version", "updated_at"])
    return character


def allocate_attribute_points(user: User, allocation: Mapping[Attribute, int]) -> Character:
    """Permanently spend unspent attribute points (no respec)."""
    if not allocation or any(points < 1 for points in allocation.values()):
        raise InvalidAllocationError("Allocate at least one point to each listed attribute.")

    with transaction.atomic():
        # The character lock serializes allocations with each other and with reward
        # grants, so two requests can never spend the same points.
        character = Character.objects.require_locked_active(user.pk)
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


def _replayed_creation(user: User, character_id: UUID | None) -> CharacterCreationResult | None:
    """The stored result of a retried creation (same client ID), or None when there is
    nothing to replay. A *different* active character is a conflict."""
    replay = Character.objects.filter(user=user, pk=character_id).first() if character_id else None
    if replay is not None:
        return CharacterCreationResult(replay, created=False)
    if Character.objects.filter(user=user, is_active=True).exists():
        raise CharacterAlreadyExistsError("You already have a character.")
    return None
