from django.contrib import admin
from django.http import HttpRequest

from apps.progression.models import (
    CategorySkill,
    Character,
    CharacterAttributes,
    ChestOpening,
    ChestOpeningItem,
    InventoryItem,
    ReturnBonus,
    RewardGrant,
    RewardSkillXp,
    SkillProgress,
    StreakRecord,
)


class ReadOnlyAdminMixin:
    """Ledger-like records are history: balances and audits depend on them unchanged."""

    def has_add_permission(self, request: HttpRequest, obj: object = None) -> bool:
        return False

    def has_change_permission(self, request: HttpRequest, obj: object = None) -> bool:
        return False

    def has_delete_permission(self, request: HttpRequest, obj: object = None) -> bool:
        return False


class CharacterAttributesInline(admin.StackedInline[CharacterAttributes, Character]):
    model = CharacterAttributes


class SkillProgressInline(admin.TabularInline[SkillProgress, Character]):
    model = SkillProgress
    extra = 0


class InventoryItemInline(admin.TabularInline[InventoryItem, Character]):
    model = InventoryItem
    extra = 0


@admin.register(Character)
class CharacterAdmin(admin.ModelAdmin[Character]):
    list_display = ("name", "character_class", "user", "level", "total_xp", "gold", "is_active")
    list_filter = ("character_class", "is_active")
    search_fields = ("name", "user__email")
    raw_id_fields = ("user",)
    inlines = (CharacterAttributesInline, SkillProgressInline, InventoryItemInline)


class RewardSkillXpInline(admin.TabularInline[RewardSkillXp, RewardGrant]):
    model = RewardSkillXp
    extra = 0


@admin.register(RewardGrant)
class RewardGrantAdmin(ReadOnlyAdminMixin, admin.ModelAdmin[RewardGrant]):
    list_display = ("character", "kind", "source_type", "character_xp", "gold", "created_at")
    list_filter = ("kind", "source_type")
    raw_id_fields = ("character", "task_completion", "reverses", "chest_opening", "return_bonus")
    inlines = (RewardSkillXpInline,)


class ChestOpeningItemInline(admin.TabularInline[ChestOpeningItem, ChestOpening]):
    model = ChestOpeningItem
    extra = 0


@admin.register(ChestOpening)
class ChestOpeningAdmin(ReadOnlyAdminMixin, admin.ModelAdmin[ChestOpening]):
    list_display = ("character", "chest_key", "gold_cost", "created_at")
    inlines = (ChestOpeningItemInline,)


@admin.register(ReturnBonus)
class ReturnBonusAdmin(ReadOnlyAdminMixin, admin.ModelAdmin[ReturnBonus]):
    list_display = (
        "character",
        "granted_at",
        "expires_at",
        "completions_used",
        "bonus_gold_awarded",
    )


@admin.register(StreakRecord)
class StreakRecordAdmin(admin.ModelAdmin[StreakRecord]):
    list_display = ("character", "kind", "task", "longest", "longest_reached_on")
    raw_id_fields = ("character", "task")


@admin.register(CategorySkill)
class CategorySkillAdmin(admin.ModelAdmin[CategorySkill]):
    list_display = ("category", "skill")
    raw_id_fields = ("category",)
