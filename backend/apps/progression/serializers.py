from typing import Any

from rest_framework import serializers

from apps.progression.catalog import SKILLS, Attribute, Skill
from apps.progression.classes import CHARACTER_CLASSES, CharacterClass
from apps.progression.config import (
    CHARACTER_NAME_MAX_LENGTH,
    CHARACTER_NAME_MIN_LENGTH,
    ReturnBonusRules,
)
from apps.progression.items import CHEST_DEFINITIONS, ItemSetDefinition
from apps.progression.models import (
    ChestOpening,
    ChestOpeningItem,
    InventoryItem,
    ReturnBonus,
    RewardGrant,
    RewardSkillXp,
)
from apps.progression.services import CharacterCreation

# --- Catalog -------------------------------------------------------------------------


class AttributeValuesSerializer(serializers.Serializer[dict[str, int]]):
    # One field per catalog.Attribute; a test keeps the two in step.
    strength = serializers.IntegerField()
    dexterity = serializers.IntegerField()
    vitality = serializers.IntegerField()
    intelligence = serializers.IntegerField()
    wisdom = serializers.IntegerField()
    charisma = serializers.IntegerField()


class DefinitionSerializer(serializers.Serializer[Any]):
    key = serializers.CharField()
    name = serializers.CharField()
    description = serializers.CharField()


class AttributeDefinitionSerializer(DefinitionSerializer):
    abbreviation = serializers.CharField(help_text='Short label, e.g. "STR".')


class ItemCategorySerializer(serializers.Serializer[Any]):
    key = serializers.CharField()
    name = serializers.CharField()
    icon = serializers.CharField(help_text="Ionicons name, for items without art.")


class SkillDefinitionSerializer(DefinitionSerializer):
    attribute = serializers.CharField(help_text="Governing attribute.")
    icon = serializers.CharField()


class CharacterClassSerializer(DefinitionSerializer):
    primary_attributes = serializers.ListField(child=serializers.CharField())
    starting_attributes = AttributeValuesSerializer()
    proficient_skills = serializers.ListField(child=serializers.CharField())
    preferred_weapons = serializers.ListField(child=serializers.CharField())
    starting_items = serializers.ListField(
        child=serializers.CharField(),
        help_text="Granted and equipped on creation, including the class's outfit set.",
    )
    combat_role = serializers.CharField()
    theme_color = serializers.CharField()


class ItemDefinitionSerializer(DefinitionSerializer):
    category = serializers.CharField()
    rarity = serializers.CharField()
    slot = serializers.CharField(allow_null=True)
    weapon_category = serializers.CharField(allow_null=True)
    stackable = serializers.BooleanField()
    max_stack = serializers.IntegerField()
    gold_value = serializers.IntegerField()
    modifiers = serializers.DictField(child=serializers.IntegerField())
    appearance = serializers.DictField(
        child=serializers.CharField(allow_null=True),
        help_text=(
            "Art while equipped: layer position -> outfit piece or base option, or null to "
            "hide that base clothing layer."
        ),
    )
    item_set = serializers.CharField(allow_null=True, help_text="Outfit set (catalog item_sets).")


class ItemSetSerializer(DefinitionSerializer):
    character_class = serializers.SerializerMethodField(
        help_text="The class that starts with this set; null for sets found in chests."
    )

    def get_character_class(self, item_set: ItemSetDefinition) -> str | None:
        return next(
            (
                definition.key.value
                for definition in CHARACTER_CLASSES.values()
                if definition.outfit_set == item_set.key
            ),
            None,
        )


class RarityDefinitionSerializer(serializers.Serializer[Any]):
    key = serializers.CharField()
    name = serializers.CharField()
    color = serializers.CharField()
    rank = serializers.IntegerField()


class SlotDefinitionSerializer(serializers.Serializer[Any]):
    key = serializers.CharField()
    name = serializers.CharField()


class ChestOddsSerializer(serializers.Serializer[Any]):
    item = serializers.CharField()
    weight = serializers.IntegerField()
    chance_percent = serializers.FloatField(help_text="Chance per roll, rounded to 0.1%.")


class ChestDefinitionSerializer(DefinitionSerializer):
    gold_cost = serializers.IntegerField()
    rolls = serializers.IntegerField()
    version = serializers.IntegerField()
    odds = serializers.SerializerMethodField()

    def get_odds(self, chest: Any) -> list[dict[str, Any]]:
        total = chest.total_weight
        return [
            {
                "item": reward.item,
                "weight": reward.weight,
                "chance_percent": round(100 * reward.weight / total, 1),
            }
            for reward in chest.rewards
        ]


class MilestoneSerializer(serializers.Serializer[Any]):
    length = serializers.IntegerField()
    gold = serializers.IntegerField()


class StreakMilestonesSerializer(serializers.Serializer[Any]):
    task = MilestoneSerializer(many=True)
    daily = MilestoneSerializer(many=True)


class ReturnBonusRulesSerializer(serializers.Serializer[Any]):
    """Serializes ``config.ReturnBonusRules`` in whole days and hours."""

    inactivity_days = serializers.IntegerField(source="inactivity.days")
    multiplier = serializers.SerializerMethodField()
    completions = serializers.IntegerField()
    duration_hours = serializers.SerializerMethodField()
    cooldown_days = serializers.IntegerField(source="cooldown.days")
    max_bonus_gold = serializers.IntegerField()

    def get_multiplier(self, rules: ReturnBonusRules) -> float:
        return float(rules.multiplier)

    def get_duration_hours(self, rules: ReturnBonusRules) -> int:
        return int(rules.duration.total_seconds() // 3600)


class CatalogSerializer(serializers.Serializer[dict[str, Any]]):
    classes = CharacterClassSerializer(many=True)
    attributes = AttributeDefinitionSerializer(many=True)
    skills = SkillDefinitionSerializer(many=True)
    default_skill = serializers.CharField(
        help_text="Skill trained by tasks whose category maps to no skill."
    )
    proficiency_bonus = serializers.IntegerField()
    appearance_version = serializers.IntegerField()
    rarities = RarityDefinitionSerializer(many=True)
    slots = SlotDefinitionSerializer(many=True)
    items = ItemDefinitionSerializer(many=True)
    item_categories = ItemCategorySerializer(many=True)
    item_sets = ItemSetSerializer(many=True)
    chests = ChestDefinitionSerializer(many=True)
    streak_milestones = StreakMilestonesSerializer()
    return_bonus = ReturnBonusRulesSerializer()


# --- Character -----------------------------------------------------------------------


class AppearanceField(serializers.DictField):
    """{art layer: option or null, hair_color: color}; appearance.validated_appearance
    checks it against the bundled art."""

    child = serializers.CharField(allow_null=True)


class CharacterCreateSerializer(serializers.Serializer[None]):
    id = serializers.UUIDField(
        required=False, help_text="Optional client-generated ID; resending it is idempotent."
    )
    name = serializers.CharField(
        min_length=CHARACTER_NAME_MIN_LENGTH, max_length=CHARACTER_NAME_MAX_LENGTH
    )
    character_class = serializers.ChoiceField(choices=[c.value for c in CharacterClass])
    appearance = AppearanceField(
        required=False, help_text="Missing layers use the class's starting look."
    )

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
            appearance=attrs.get("appearance", {}),
        )


class AppearanceUpdateSerializer(serializers.Serializer[None]):
    appearance = AppearanceField()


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
    name = serializers.CharField(source="definition.name")
    attribute = serializers.CharField(source="definition.attribute")
    proficient = serializers.BooleanField()
    effective_value = serializers.IntegerField(help_text="Attribute // 2 + level + proficiency.")
    progress = LevelProgressSerializer()


class ReturnBonusSerializer(serializers.ModelSerializer[ReturnBonus]):
    multiplier = serializers.SerializerMethodField()
    completions_remaining = serializers.SerializerMethodField()

    class Meta:
        model = ReturnBonus
        fields = (
            "id",
            "granted_at",
            "expires_at",
            "multiplier",
            "completions_total",
            "completions_used",
            "completions_remaining",
            "max_bonus_gold",
            "bonus_gold_awarded",
        )
        read_only_fields = fields

    def get_multiplier(self, bonus: ReturnBonus) -> float:
        return float(bonus.multiplier)

    def get_completions_remaining(self, bonus: ReturnBonus) -> int:
        return bonus.completions_total - bonus.completions_used


class CharacterSheetSerializer(serializers.Serializer[Any]):
    """Serializes ``selectors.CharacterSheet``; everything is computed server-side."""

    id = serializers.UUIDField(source="character.id")
    name = serializers.CharField(source="character.name")
    character_class = serializers.CharField(source="character.character_class")
    ruleset_version = serializers.IntegerField(source="character.ruleset_version")
    appearance = serializers.DictField(
        source="character.appearance", child=serializers.CharField(allow_null=True)
    )
    appearance_version = serializers.IntegerField(source="character.appearance_version")
    progress = LevelProgressSerializer()
    gold = serializers.IntegerField(source="character.gold")
    unspent_attribute_points = serializers.IntegerField(source="character.unspent_attribute_points")
    attributes = AttributeValuesSerializer(source="base_attributes", help_text="Base values.")
    equipment_bonuses = AttributeValuesSerializer()
    effective_attributes = AttributeValuesSerializer(help_text="Base + equipment.")
    max_attribute_value = serializers.IntegerField()
    skills = SkillStandingSerializer(many=True)
    return_bonus = ReturnBonusSerializer(allow_null=True)
    created_at = serializers.DateTimeField(source="character.created_at")
    updated_at = serializers.DateTimeField()


class AttributeAllocationSerializer(serializers.Serializer[None]):
    """Points to add per attribute; omitted attributes get none."""

    strength = serializers.IntegerField(min_value=0, required=False, default=0)
    dexterity = serializers.IntegerField(min_value=0, required=False, default=0)
    vitality = serializers.IntegerField(min_value=0, required=False, default=0)
    intelligence = serializers.IntegerField(min_value=0, required=False, default=0)
    wisdom = serializers.IntegerField(min_value=0, required=False, default=0)
    charisma = serializers.IntegerField(min_value=0, required=False, default=0)

    def validate(self, attrs: dict[str, int]) -> dict[str, int]:
        if sum(attrs.values()) < 1:
            raise serializers.ValidationError("Allocate at least one point.")
        return attrs

    def to_allocation(self) -> dict[Attribute, int]:
        return {
            Attribute(name): points for name, points in self.validated_data.items() if points > 0
        }


# --- Inventory and chests ------------------------------------------------------------


class InventoryItemSerializer(serializers.ModelSerializer[InventoryItem]):
    """Item details (name, rarity, modifiers, slot) come from the catalog by ``item_key``."""

    class Meta:
        model = InventoryItem
        fields = ("id", "item_key", "quantity", "equipped_slot", "source", "created_at")
        read_only_fields = fields


class ChestOpeningItemSerializer(serializers.ModelSerializer[ChestOpeningItem]):
    class Meta:
        model = ChestOpeningItem
        fields = ("item_key", "quantity")
        read_only_fields = fields


class ChestOpeningSerializer(serializers.ModelSerializer[ChestOpening]):
    items = ChestOpeningItemSerializer(many=True, read_only=True)

    class Meta:
        model = ChestOpening
        fields = ("id", "chest_key", "chest_version", "gold_cost", "items", "created_at")
        read_only_fields = fields


class ChestPurchaseSerializer(serializers.Serializer[None]):
    opening_id = serializers.UUIDField(
        help_text="Client-generated once per purchase; a retry with it is idempotent."
    )
    chest = serializers.ChoiceField(choices=list(CHEST_DEFINITIONS))


class ChestPurchaseResultSerializer(serializers.Serializer[Any]):
    opening = ChestOpeningSerializer()
    gold = serializers.IntegerField(help_text="Gold balance after the purchase.")


# --- Streaks -------------------------------------------------------------------------


class StreakStatusSerializer(serializers.Serializer[Any]):
    current = serializers.IntegerField()
    longest = serializers.IntegerField()
    next_milestone = MilestoneSerializer(allow_null=True)


class TaskStreakSerializer(serializers.Serializer[Any]):
    task_id = serializers.UUIDField()
    task_title = serializers.CharField()
    current = serializers.IntegerField(source="status.current")
    longest = serializers.IntegerField(source="status.longest")
    next_milestone = MilestoneSerializer(source="status.next_milestone", allow_null=True)


class StreakSummarySerializer(serializers.Serializer[Any]):
    daily = StreakStatusSerializer()
    tasks = TaskStreakSerializer(many=True)


# --- Rewards -------------------------------------------------------------------------


class RewardSkillXpSerializer(serializers.ModelSerializer[RewardSkillXp]):
    class Meta:
        model = RewardSkillXp
        fields = ("skill", "skill_xp")
        read_only_fields = fields


class RewardSummarySerializer(serializers.ModelSerializer[RewardGrant]):
    """One ledger entry. Reversals and spending carry negative amounts."""

    skill_xp = RewardSkillXpSerializer(many=True, read_only=True)
    leveled_up = serializers.BooleanField(read_only=True)

    class Meta:
        model = RewardGrant
        fields: tuple[str, ...] = (
            "id",
            "kind",
            "source_type",
            "character_xp",
            "gold",
            "bonus_gold",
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
    chest_key = serializers.CharField(
        source="chest_opening.chest_key", read_only=True, allow_null=True
    )

    class Meta(RewardSummarySerializer.Meta):
        fields = (
            *RewardSummarySerializer.Meta.fields,
            "source_key",
            "task_id",
            "task_title",
            "completed_at",
            "chest_key",
        )
        read_only_fields = fields


# --- Category → skill mapping --------------------------------------------------------


class CategorySkillsSerializer(serializers.Serializer[Any]):
    category = serializers.UUIDField(read_only=True)
    skills = serializers.ListField(
        child=serializers.ChoiceField(choices=[d.key.value for d in SKILLS]),
        max_length=len(SKILLS),
        help_text="Skills this category trains. Empty: keyword suggestions, then the default.",
    )

    def to_skills(self) -> list[Skill]:
        return [Skill(skill) for skill in self.validated_data["skills"]]
