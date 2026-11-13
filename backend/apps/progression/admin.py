from django.contrib import admin

from apps.progression.models import (
    CategorySkill,
    Character,
    CharacterAttributes,
    RewardGrant,
    RewardSkillXp,
    SkillProgress,
)


class CharacterAttributesInline(admin.StackedInline[CharacterAttributes, Character]):
    model = CharacterAttributes


class SkillProgressInline(admin.TabularInline[SkillProgress, Character]):
    model = SkillProgress
    extra = 0


@admin.register(Character)
class CharacterAdmin(admin.ModelAdmin[Character]):
    list_display = ("name", "character_class", "user", "level", "total_xp", "gold", "is_active")
    list_filter = ("character_class", "is_active")
    search_fields = ("name", "user__email")
    raw_id_fields = ("user",)
    inlines = (CharacterAttributesInline, SkillProgressInline)


class RewardSkillXpInline(admin.TabularInline[RewardSkillXp, RewardGrant]):
    model = RewardSkillXp
    extra = 0


@admin.register(RewardGrant)
class RewardGrantAdmin(admin.ModelAdmin[RewardGrant]):
    """Read-only: the ledger is append-only and balances are derived from it."""

    list_display = ("character", "kind", "character_xp", "gold", "level_after", "created_at")
    list_filter = ("kind", "source_type")
    raw_id_fields = ("character", "task_completion", "reverses")
    inlines = (RewardSkillXpInline,)

    def has_change_permission(self, request: object, obj: object = None) -> bool:
        return False

    def has_delete_permission(self, request: object, obj: object = None) -> bool:
        return False


@admin.register(CategorySkill)
class CategorySkillAdmin(admin.ModelAdmin[CategorySkill]):
    list_display = ("category", "skill")
    raw_id_fields = ("category",)
