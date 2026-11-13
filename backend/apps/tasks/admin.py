from django.contrib import admin

from apps.tasks.models import Task, TaskCategory, TaskCompletion, TaskOccurrence, TaskRecurrenceRule


@admin.register(Task)
class TaskAdmin(admin.ModelAdmin[Task]):
    list_display = ("title", "user", "priority", "difficulty", "is_active", "updated_at")
    list_filter = ("is_active", "priority", "difficulty")
    search_fields = ("title", "user__email")
    raw_id_fields = ("user", "category")


@admin.register(TaskOccurrence)
class TaskOccurrenceAdmin(admin.ModelAdmin[TaskOccurrence]):
    list_display = ("task", "scheduled_for", "due_at", "is_cancelled")
    raw_id_fields = ("task",)


@admin.register(TaskCompletion)
class TaskCompletionAdmin(admin.ModelAdmin[TaskCompletion]):
    list_display = ("occurrence", "completed_at", "source", "reopened_at")
    raw_id_fields = ("occurrence",)


admin.site.register(TaskCategory)
admin.site.register(TaskRecurrenceRule)
