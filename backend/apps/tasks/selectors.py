"""Read-side queries shared by views, services and the sync change feed.

Every function takes the owning user (or an already user-scoped object), so cross-user
access cannot happen by forgetting a filter at the call site.
"""

from datetime import date

from django.db.models import Exists, OuterRef, Q, QuerySet, Subquery

from apps.accounts.models import User
from apps.tasks.models import Task, TaskCategory, TaskCompletion, TaskOccurrence
from apps.tasks.occurrence_state import OccurrenceFacts


def active_completion_exists() -> QuerySet[TaskCompletion]:
    """Correlated subquery: active completions of the outer occurrence."""
    return TaskCompletion.objects.filter(occurrence=OuterRef("pk"), reopened_at__isnull=True)


def owned_categories(user: User) -> QuerySet[TaskCategory]:
    return TaskCategory.objects.filter(user=user)


def owned_tasks(user: User) -> QuerySet[Task]:
    return Task.objects.filter(user=user).select_related("category", "recurrence_rule")


def tasks_with_completion_flag(user: User) -> QuerySet[Task]:
    """Tasks annotated with ``is_completed`` (meaningful for one-time tasks only)."""
    completed_occurrence = TaskCompletion.objects.filter(
        occurrence__task=OuterRef("pk"), reopened_at__isnull=True
    )
    return owned_tasks(user).annotate(is_completed=Exists(completed_occurrence))


def occurrences_with_state(user: User) -> QuerySet[TaskOccurrence]:
    """Occurrences annotated with everything ``occurrence_facts`` needs, in one query."""
    active = active_completion_exists().order_by()
    next_live_sibling = TaskOccurrence.objects.filter(
        task=OuterRef("task"),
        is_cancelled=False,
        scheduled_for__gt=OuterRef("scheduled_for"),
    ).order_by("scheduled_for")
    return (
        TaskOccurrence.objects.filter(task__user=user)
        .select_related("task__recurrence_rule")
        .annotate(
            active_completion_id=Subquery(active.values("id")[:1]),
            completed_at=Subquery(active.values("completed_at")[:1]),
            next_scheduled_for=Subquery(next_live_sibling.values("scheduled_for")[:1]),
        )
    )


def occurrence_facts(occurrence: TaskOccurrence) -> OccurrenceFacts:
    """Build facts from an occurrence loaded via ``occurrences_with_state``."""
    return OccurrenceFacts(
        is_cancelled=occurrence.is_cancelled,
        is_completed=occurrence.active_completion_id is not None,  # type: ignore[attr-defined]
        is_recurring=occurrence.task.is_recurring,
        scheduled_for=occurrence.scheduled_for,
        next_scheduled_for=occurrence.next_scheduled_for,  # type: ignore[attr-defined]
    )


def today_occurrences(user: User, today: date) -> tuple[list[TaskOccurrence], list[TaskOccurrence]]:
    """Return ``(due_today, overdue)`` occurrences of the user's active tasks."""
    live = (
        occurrences_with_state(user)
        .filter(task__is_active=True, is_cancelled=False)
        .select_related("task__category")
        .order_by("due_at", "task__priority", "task__title")
    )
    due_today = list(live.filter(scheduled_for=today))
    overdue = list(
        live.filter(~Exists(active_completion_exists()), scheduled_for__lt=today)
        # Recurring occurrences whose successor already came due are "missed", not
        # overdue; one-time tasks have no successors so they always pass this filter.
        .filter(Q(next_scheduled_for__isnull=True) | Q(next_scheduled_for__gt=today))
        .order_by("scheduled_for", "task__priority")
    )
    return due_today, overdue


def task_completion_history(task: Task) -> QuerySet[TaskCompletion]:
    return TaskCompletion.objects.filter(occurrence__task=task).select_related("occurrence")
