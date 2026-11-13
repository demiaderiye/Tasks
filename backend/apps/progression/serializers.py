from typing import Any

from rest_framework import serializers

from apps.progression.config import (
    CHARACTER_NAME_MAX_LENGTH,
    CHARACTER_NAME_MIN_LENGTH,
    SKILLS,
    Attribute,
    CharacterClass,
    Skill,
)
from apps.progression.models import RewardGrant, RewardSkillXp
from apps.progression.services import CharacterCreation

ATTRIBUTE_NAMES = tuple(attribute.value for attribute in Attribute)


# --- Catalog -------------------------------------------------------------------------


class AttributeValuesSerializer(serializers.Serializer[dict[str, int]]):
    # One field per config.Attribute; a test keeps the two in step.
    strength = serializers.IntegerField()
    intelligence = serializers.IntegerField()
    dexterity = serializers.IntegerField()
    vitality = serializers.IntegerField()


class DefinitionSerializer(serializers.Serializer[Any]):
    key = serializers.CharField()
    name = serializers.CharField()
    description = serializers.CharField()


class CharacterClassSerializer(DefinitionSerializer):
    focus = serializers.ListField(child=serializers.CharField())
    starting_attributes = AttributeValuesSerializer()


class CatalogSerializer(serializers.Serializer[dict[str, Any]]):
    classes = CharacterClassSerializer(many=True)
    attributes = DefinitionSerializer(many=True)
    skills = DefinitionSerializer(many=True)
    default_skill = serializers.CharField(
        help_text="Skill trained by tasks whose category maps to no skill."
    )


# --- Character -----------------------------------------------------------------------


class CharacterCreateSerializer(serializers.Serializer[None]):
    id = serializers.UUIDField(
        required=False, help_text="Optional client-generated ID; resending it is idempotent."
    )
    name = serializers.CharField(
        min_length=CHARACTER_NAME_MIN_LENGTH, max_length=CHARACTER_NAME_MAX_LENGTH
    )
    character_class = serializers.ChoiceField(choices=[c.value for c in CharacterClass])

    def validate_name(self, value: str) -> str:
        # CharField already trims; reject names that are only symbols or digits.
        if not any(character.isalpha() for character in value):
            raise serializers.ValidationError("Use at least one letter.")
        return value

    def to_creation(self) -> CharacterCreation:
        attrs = self.validated_data
        return CharacterCreation(
            name=attrs["name"],
            character_class=CharacterClass(attrs["character_class"]),
            character_id=attrs.get("id"),
        )


class LevelProgressSerializer(serializers.Serializer[Any]):
    level = serializers.IntegerField()
    total_xp = serializers.IntegerField()
    xp_into_level = serializers.IntegerField(help_text="XP earned since reaching this level.")
    xp_required_for_next_level = serializers.IntegerField(
        allow_null=True, help_text="XP needed to advance from this level; null at max level."
    )
    is_max_level = serializers.BooleanField()


class SkillStandingSerializer(serializers.Serializer[Any]):
    skill = serializers.CharField()
    name = serializers.CharField()
    progress = LevelProgressSerializer()


class CharacterSheetSerializer(serializers.Serializer[Any]):
    """Serializes ``selectors.CharacterSheet``; all levels are computed server-side."""

    id = serializers.UUIDField(source="character.id")
    name = serializers.CharField(source="character.name")
    character_class = serializers.CharField(source="character.character_class")
    ruleset_version = serializers.IntegerField(source="character.ruleset_version")
    progress = LevelProgressSerializer()
    gold = serializers.IntegerField(source="character.gold")
    unspent_attribute_points = serializers.IntegerField(source="character.unspent_attribute_points")
    attributes = AttributeValuesSerializer()
    max_attribute_value = serializers.IntegerField()
    skills = SkillStandingSerializer(many=True)
    created_at = serializers.DateTimeField(source="character.created_at")
    updated_at = serializers.DateTimeField()


class AttributeAllocationSerializer(serializers.Serializer[None]):
    """Points to add per attribute; omitted attributes get none."""

    strength = serializers.IntegerField(min_value=0, required=False, default=0)
    intelligence = serializers.IntegerField(min_value=0, required=False, default=0)
    dexterity = serializers.IntegerField(min_value=0, required=False, default=0)
    vitality = serializers.IntegerField(min_value=0, required=False, default=0)

    def validate(self, attrs: dict[str, int]) -> dict[str, int]:
        if sum(attrs.values()) < 1:
            raise serializers.ValidationError("Allocate at least one point.")
        return attrs

    def to_allocation(self) -> dict[Attribute, int]:
        return {
            Attribute(name): points for name, points in self.validated_data.items() if points > 0
        }


# --- Rewards -------------------------------------------------------------------------


class RewardSkillXpSerializer(serializers.ModelSerializer[RewardSkillXp]):
    class Meta:
        model = RewardSkillXp
        fields = ("skill", "skill_xp")
        read_only_fields = fields


class RewardSummarySerializer(serializers.ModelSerializer[RewardGrant]):
    """One ledger entry. Reversals carry negative amounts."""

    skill_xp = RewardSkillXpSerializer(many=True, read_only=True)
    leveled_up = serializers.BooleanField(read_only=True)

    class Meta:
        model = RewardGrant
        fields: tuple[str, ...] = (
            "id",
            "kind",
            "character_xp",
            "gold",
            "skill_xp",
            "level_before",
            "level_after",
            "leveled_up",
            "attribute_points_awarded",
            "created_at",
        )
        read_only_fields = fields


class RewardHistorySerializer(RewardSummarySerializer):
    task_id = serializers.UUIDField(
        source="task_completion.task_id", read_only=True, allow_null=True
    )
    task_title = serializers.CharField(
        source="task_completion.task.title", read_only=True, allow_null=True
    )
    completed_at = serializers.DateTimeField(
        source="task_completion.completed_at", read_only=True, allow_null=True
    )

    class Meta(RewardSummarySerializer.Meta):
        fields = (*RewardSummarySerializer.Meta.fields, "task_id", "task_title", "completed_at")
        read_only_fields = fields


# --- Category → skill mapping --------------------------------------------------------


class CategorySkillsSerializer(serializers.Serializer[Any]):
    category = serializers.UUIDField(read_only=True)
    skills = serializers.ListField(
        child=serializers.ChoiceField(choices=[definition.key.value for definition in SKILLS]),
        max_length=len(SKILLS),
        help_text="Skills this category trains. Empty: the default skill.",
    )

    def to_skills(self) -> list[Skill]:
        return [Skill(skill) for skill in self.validated_data["skills"]]
