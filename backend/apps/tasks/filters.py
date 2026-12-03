from typing import assert_never

from django.db import models
from django.db.models import Q, QuerySet
from django_filters import rest_framework as filters

from apps.tasks.models import Task, TaskPriority


class TaskStatus(models.TextChoices):
    OPEN = "open", "Open"
    COMPLETED = "completed", "Completed"
    ARCHIVED = "archived", "Archived"
    ALL = "all", "All"


class OccurrenceStatus(models.TextChoices):
    """Upcoming's ``status``: the task list's vocabulary, applied per occurrence."""

    OPEN = "open", "Open"
    COMPLETED = "completed", "Completed"
    ALL = "all", "All"


class TaskFilter(filters.FilterSet):
    """Expects a queryset from ``selectors.tasks_with_completion_flag``.

    Without ``status`` only active (non-archived) tasks are listed.
    """

    search = filters.CharFilter(method="filter_search")
    category = filters.UUIDFilter(field_name="category_id")
    priority = filters.ChoiceFilter(choices=TaskPriority.choices)
    difficulty = filters.NumberFilter()
    # Against the current schedule version (annotated by tasks_with_completion_flag).
    recurring = filters.BooleanFilter(field_name="is_one_time", exclude=True)
    status = filters.ChoiceFilter(choices=TaskStatus.choices, method="filter_status")

    class Meta:
        model = Task
        fields = ("search", "category", "priority", "difficulty", "recurring", "status")

    def filter_queryset(self, queryset: QuerySet[Task]) -> QuerySet[Task]:
        filtered: QuerySet[Task] = super().filter_queryset(queryset)
        if not self.form.cleaned_data.get("status"):
            filtered = filtered.filter(is_active=True)
        return filtered

    def filter_search(self, queryset: QuerySet[Task], name: str, value: str) -> QuerySet[Task]:
        term = value.strip()
        if not term:
            return queryset
        return queryset.filter(Q(title__icontains=term) | Q(description__icontains=term))

    def filter_status(self, queryset: QuerySet[Task], name: str, value: str) -> QuerySet[Task]:
        # Only one-time tasks can be "completed" as a whole; recurring tasks stay open
        # while active, since each occurrence is completed separately.
        one_time_done = Q(is_completed=True)
        # ChoiceFilter has already validated the value, so TaskStatus() cannot fail here.
        status = TaskStatus(value)
        match status:
            case TaskStatus.ARCHIVED:
                return queryset.filter(is_active=False)
            case TaskStatus.COMPLETED:
                return queryset.filter(one_time_done, is_active=True)
            case TaskStatus.OPEN:
                return queryset.filter(is_active=True).exclude(one_time_done)
            case TaskStatus.ALL:
                return queryset
            case _:
                assert_never(status)
