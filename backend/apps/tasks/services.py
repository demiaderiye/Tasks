"""Task commands: create, update, archive. Occurrence placement is delegated to
``apps.tasks.scheduling``; completion lives in ``apps.tasks.completion``."""

from dataclasses import dataclass, replace
from datetime import date, time
from uuid import UUID

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.tasks.exceptions import ScheduleTypeChangeError
from apps.tasks.models import Task, TaskCategory, TaskRecurrenceRule
from apps.tasks.recurrence import Frequency
from apps.tasks.scheduling import apply_schedule_change, create_initial_occurrences, user_today


@dataclass(frozen=True)
class RecurrenceInput:
    frequency: Frequency
    start_date: date
    interval: int = 1
    weekdays: tuple[int, ...] = ()
    month_day: int | None = None
    end_date: date | None = None


@dataclass(frozen=True)
class TaskInput:
    """Complete desired state of a task's editable fields (already validated)."""

    title: str
    description: str
    category: TaskCategory | None
    priority: int
    difficulty: int
    due_date: date | None
    due_time: time | None
    recurrence: RecurrenceInput | None


@dataclass(frozen=True)
class ClientIdentifiers:
    """IDs generated on the device so offline-created rows keep their identity."""

    task_id: UUID | None = None
    # One-time tasks only: lets an offline client complete the task before first sync.
    occurrence_id: UUID | None = None


def recurrence_input_from_rule(rule: TaskRecurrenceRule) -> RecurrenceInput:
    return RecurrenceInput(
        frequency=Frequency(rule.frequency),
        start_date=rule.start_date,
        interval=rule.interval,
        weekdays=tuple(sorted(rule.weekdays)),
        month_day=rule.month_day,
        end_date=rule.end_date,
    )


@transaction.atomic
def create_task(
    user: User, task_input: TaskInput, client_ids: ClientIdentifiers | None = None
) -> Task:
    ids = client_ids or ClientIdentifiers()
    task = Task(user=user, timezone=user.settings.timezone)
    if ids.task_id is not None:
        task.id = ids.task_id
    _assign_fields(task, task_input)
    # force_insert: a client-supplied ID that already exists must fail loudly (409),
    # never silently update someone's existing row.
    task.save(force_insert=True)
    if task_input.recurrence is not None:
        _save_recurrence_rule(task, task_input.recurrence)
    create_initial_occurrences(task, user_today(user), ids.occurrence_id)
    return task


@transaction.atomic
def update_task(task: Task, task_input: TaskInput) -> Task:
    if task.is_recurring != (task_input.recurrence is not None):
        # Switching schedule type would leave the old occurrences with ambiguous meaning
        # (are past one-time rows "missed"?). Users create a new task instead.
        raise ScheduleTypeChangeError(
            "A task cannot switch between one-time and recurring. Create a new task instead."
        )
    schedule_changed = _schedule_differs(task, task_input)
    _assign_fields(task, task_input)
    if schedule_changed:
        task.timezone = task.user.settings.timezone
    task.save()

    if schedule_changed:
        if task_input.recurrence is not None:
            _save_recurrence_rule(task, task_input.recurrence)
        apply_schedule_change(task, user_today(task.user))
    return task


@transaction.atomic
def set_task_archived(task: Task, *, archived: bool) -> Task:
    if task.is_active != archived:
        return task  # Already in the requested state; archiving is idempotent.
    task.is_active = not archived
    task.save(update_fields=["is_active", "updated_at"])
    if not archived and task.is_recurring:
        # Restart generation from today so the archived period is not backfilled as a
        # wall of missed occurrences.
        apply_schedule_change(task, user_today(task.user))
    return task


@transaction.atomic
def delete_category(category: TaskCategory) -> None:
    # Detach tasks explicitly (instead of relying on SET_NULL alone) so their updated_at
    # changes and offline clients receive the cleared category in the change feed.
    category.tasks.update(category=None, updated_at=timezone.now())
    category.delete()


def _assign_fields(task: Task, task_input: TaskInput) -> None:
    task.title = task_input.title
    task.description = task_input.description
    task.category = task_input.category
    task.priority = task_input.priority
    task.difficulty = task_input.difficulty
    task.due_date = task_input.due_date
    task.due_time = task_input.due_time


def _save_recurrence_rule(task: Task, recurrence: RecurrenceInput) -> None:
    rule = getattr(task, "recurrence_rule", None) or TaskRecurrenceRule(task=task)
    rule.frequency = recurrence.frequency
    rule.interval = recurrence.interval
    rule.weekdays = sorted(recurrence.weekdays)
    rule.month_day = recurrence.month_day
    rule.start_date = recurrence.start_date
    rule.end_date = recurrence.end_date
    # Real value is set when the window is (re)started by the scheduler.
    rule.generated_until = recurrence.start_date
    rule.save()
    task.recurrence_rule = rule


def _schedule_differs(task: Task, task_input: TaskInput) -> bool:
    if (task.due_date, task.due_time) != (task_input.due_date, task_input.due_time):
        return True
    if task_input.recurrence is None:
        return False
    current = recurrence_input_from_rule(task.recurrence_rule)
    desired = replace(task_input.recurrence, weekdays=tuple(sorted(task_input.recurrence.weekdays)))
    return current != desired
