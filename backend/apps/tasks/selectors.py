"""Read-side queries shared by views, services and the sync change feed.

Every function takes the owning user (or an already user-scoped object), so cross-user
access cannot happen by forgetting a filter at the call site. Occurrence reads live in
``apps.tasks.occurrences`` (they are computed, not queried).
"""

from dataclasses import dataclass
from datetime import date
from typing import assert_never
from uuid import UUID

from django.db.models import Exists, OuterRef, QuerySet

from apps.accounts.models import User
from apps.tasks.filters import OccurrenceStatus
from apps.tasks.models import Task, TaskCategory, TaskCompletion, TaskSchedule
from apps.tasks.occurrences import VirtualOccurrence, overdue_occurrences, scheduled_occurrences
from apps.tasks.timeline import ScheduleKind


def owned_categories(user: User) -> QuerySet[TaskCategory]:
    return TaskCategory.objects.filter(user=user)


def owned_tasks(user: User) -> QuerySet[Task]:
    # All schedule versions in one extra query: serializers read the current one and
    # occurrence expansion needs the whole timeline.
    return Task.objects.filter(user=user).select_related("category").prefetch_related("schedules")


def tasks_with_completion_flag(user: User) -> QuerySet[Task]:
    """Tasks annotated with ``is_completed``: a one-time task whose current one-time
    instance is done (a completion under a one-time version with no recurring version
    after it, i.e. in the current one-time segment)."""
    later_recurring = TaskSchedule.objects.filter(
        task=OuterRef("task"),
        kind=ScheduleKind.RECURRING,
        version__gt=OuterRef("schedule__version"),
    )
    done_in_current_segment = TaskCompletion.objects.filter(
        task=OuterRef("pk"), reopened_at__isnull=True, schedule__kind=ScheduleKind.ONE_TIME
    ).filter(~Exists(later_recurring))
    currently_one_time = TaskSchedule.objects.filter(
        task=OuterRef("pk"), effective_until__isnull=True, kind=ScheduleKind.ONE_TIME
    )
    return (
        owned_tasks(user)
        .prefetch_related("reminders")  # TaskSerializer lists each task's reminder rules
        .annotate(
            is_completed=Exists(done_in_current_segment) & Exists(currently_one_time),
            is_one_time=Exists(currently_one_time),
        )
        # The task list's order, as in the app's All tasks: higher priority first, then
        # newest; the id makes equal rows (and so pagination) stable.
        .order_by("-priority", "-created_at", "-id")
    )


def today_occurrences(
    user: User, today: date
) -> tuple[list[VirtualOccurrence], list[VirtualOccurrence]]:
    """``(due_today, overdue)`` occurrences of the user's active tasks."""
    tasks = list(owned_tasks(user).filter(is_active=True))
    due_today = scheduled_occurrences(tasks, today, today, today)
    overdue = overdue_occurrences(tasks, today)
    due_today.sort(key=_display_order)
    overdue.sort(key=_dated_display_order)
    return due_today, overdue


@dataclass(frozen=True)
class UpcomingQuery:
    """A validated Upcoming request: local dates ``[first, last]`` plus the task list's
    filters (same names and meanings as ``TaskFilter``)."""

    first: date
    last: date
    category: UUID | None = None
    priority: int | None = None
    recurring: bool | None = None
    status: OccurrenceStatus = OccurrenceStatus.OPEN


def upcoming_occurrences(user: User, query: UpcomingQuery, today: date) -> list[VirtualOccurrence]:
    """Scheduled occurrences of the user's active tasks in the query's range, by date and
    then in Today's order. Overdue ones never appear: ranges start today at the earliest
    (enforced by ``UpcomingQuerySerializer``)."""
    tasks = owned_tasks(user).filter(is_active=True)
    if query.category is not None:
        tasks = tasks.filter(category_id=query.category)
    if query.priority is not None:
        tasks = tasks.filter(priority=query.priority)
    found = [
        occurrence
        for occurrence in scheduled_occurrences(list(tasks), query.first, query.last, today)
        # Per occurrence, not per task: a future instance always comes from the current
        # schedule version, but an instance on a revision day may still be the old kind.
        if (query.recurring is None or occurrence.instance.is_recurring == query.recurring)
        and _has_status(occurrence, query.status)
    ]
    return sorted(found, key=_dated_display_order)


def _has_status(occurrence: VirtualOccurrence, status: OccurrenceStatus) -> bool:
    match status:
        case OccurrenceStatus.OPEN:
            return occurrence.completion is None
        case OccurrenceStatus.COMPLETED:
            return occurrence.completion is not None
        case OccurrenceStatus.ALL:
            return True
        case _:
            assert_never(status)


def task_completion_history(task: Task) -> QuerySet[TaskCompletion]:
    return TaskCompletion.objects.filter(task=task).select_related("schedule")


def _display_order(occurrence: VirtualOccurrence) -> tuple[int, bool, float, str, str]:
    """Order within one day: higher priority first, then due time (untimed last), title,
    and the occurrence key so equal tasks never swap places between requests.

    The app sorts its local lists the same way (``OCCURRENCE_ORDER`` in
    ``mobile/src/features/tasks/taskRepository.ts``); change both together.
    """
    due_at = occurrence.due_at
    return (
        -occurrence.task.priority,
        due_at is None,
        due_at.timestamp() if due_at is not None else 0.0,
        occurrence.task.title,
        occurrence.id,
    )


def _dated_display_order(
    occurrence: VirtualOccurrence,
) -> tuple[date, int, bool, float, str, str]:
    """Date first (lists spanning days are grouped by date), then the day's order."""
    # Callers pass dated occurrences only (Today's overdue list, Upcoming ranges).
    if occurrence.scheduled_for is None:
        raise ValueError(f"Occurrence {occurrence.id} has no date to order by.")
    return (occurrence.scheduled_for, *_display_order(occurrence))
