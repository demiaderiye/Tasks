from django.contrib import admin

from apps.tasks.models import (
    LegacyTaskOccurrence,
    StreakRecord,
    Task,
    TaskCategory,
    TaskCompletion,
    TaskSchedule,
)


class TaskScheduleInline(admin.TabularInline[TaskSchedule, Task]):
    """Read-only: versions are history; edits go through the API (new version)."""

    model = TaskSchedule
    extra = 0
    can_delete = False
    fields = ("version", "kind", "due_date", "frequency", "effective_from", "effective_until")
    readonly_fields = fields

    def has_add_permission(self, request: object, obj: object = None) -> bool:
        return False


@admin.register(Task)
class TaskAdmin(admin.ModelAdmin[Task]):
    list_display = ("title", "user", "priority", "difficulty", "is_active", "updated_at")
    list_filter = ("is_active", "priority", "difficulty")
    search_fields = ("title", "user__email")
    raw_id_fields = ("user", "category")
    inlines = (TaskScheduleInline,)


@admin.register(TaskCompletion)
class TaskCompletionAdmin(admin.ModelAdmin[TaskCompletion]):
    list_display = ("task", "occurrence_key", "completed_at", "source", "reopened_at")
    raw_id_fields = ("task", "schedule", "legacy_occurrence")


@admin.register(LegacyTaskOccurrence)
class LegacyTaskOccurrenceAdmin(admin.ModelAdmin[LegacyTaskOccurrence]):
    list_display = ("task", "scheduled_for", "is_cancelled")
    raw_id_fields = ("task",)


@admin.register(StreakRecord)
class StreakRecordAdmin(admin.ModelAdmin[StreakRecord]):
    list_display = ("user", "kind", "task", "longest", "longest_reached_on")
    raw_id_fields = ("user", "task")


admin.site.register(TaskCategory)
