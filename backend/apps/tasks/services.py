"""Task commands: create, update (including schedule revisions and reminder rules), archive.

Occurrences are virtual, so no command materializes or cancels occurrence rows. A
schedule change appends a ``TaskSchedule`` version; history (earlier versions and every
completion) is never rewritten. Completion lives in ``apps.tasks.completion``.
"""

from dataclasses import dataclass
from datetime import date, time
from uuid import UUID

from django.db import transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.tasks.models import Task, TaskCategory, TaskReminder, TaskSchedule
from apps.tasks.recurrence import Frequency
from apps.tasks.scheduling import user_today
from apps.tasks.timeline import ScheduleKind


@dataclass(frozen=True)
class RecurrenceInput:
    frequency: Frequency
    start_date: date
    interval: int = 1
    weekdays: tuple[int, ...] = ()
    month_day: int | None = None
    end_date: date | None = None


@dataclass(frozen=True)
class ReminderInput:
    """One reminder rule; exactly one of ``minutes_before`` and ``time_of_day`` is set."""

    id: UUID
    minutes_before: int | None = None
    time_of_day: time | None = None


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
    reminders: tuple[ReminderInput, ...] = ()


def reminder_inputs_of(task: Task) -> tuple[ReminderInput, ...]:
    """A task's stored rules as inputs (uses ``prefetch_related("reminders")``)."""
    return tuple(
        ReminderInput(id=r.id, minutes_before=r.minutes_before, time_of_day=r.time_of_day)
        for r in task.reminders.all()
    )


def recurrence_input_from_schedule(schedule: TaskSchedule) -> RecurrenceInput | None:
    if schedule.kind != ScheduleKind.RECURRING:
        return None
    if not schedule.frequency or schedule.start_date is None:
        raise ValueError(f"Recurring schedule {schedule.id} lacks frequency or start date.")
    return RecurrenceInput(
        frequency=Frequency(schedule.frequency),
        start_date=schedule.start_date,
        interval=schedule.interval,
        weekdays=tuple(sorted(schedule.weekdays)),
        month_day=schedule.month_day,
        end_date=schedule.end_date,
    )


@transaction.atomic
def create_task(user: User, task_input: TaskInput, *, task_id: UUID | None = None) -> Task:
    """``task_id`` is the ID a device generated offline, so the task keeps its identity."""
    task = Task(user=user)
    if task_id is not None:
        task.id = task_id
    _assign_fields(task, task_input)
    # force_insert: a client-supplied ID that already exists must fail loudly (409),
    # never silently update someone's existing row.
    task.save(force_insert=True)
    _add_schedule_version(task, task_input, version=1, effective_from=user_today(user))
    _replace_reminders(task, task_input.reminders)
    return task


@transaction.atomic
def update_task(task: Task, task_input: TaskInput) -> Task:
    # The task row lock serializes schedule revisions with completions (which take the
    # same lock), so a completion is always judged against a consistent set of versions.
    locked = Task.objects.select_for_update().get(pk=task.pk)
    current = TaskSchedule.objects.get(task=locked, effective_until__isnull=True)
    _assign_fields(locked, task_input)
    # Always saved, so updated_at moves even when only the reminder rules changed: devices
    # receive the task again and stale offline edits of it are detected as conflicts.
    locked.save()
    if _schedule_differs(current, task_input):
        _revise_schedule(locked, current, task_input)
    _replace_reminders(locked, task_input.reminders)
    return locked


@transaction.atomic
def set_task_archived(task: Task, *, archived: bool) -> Task:
    if task.is_active != archived:
        return task  # Already in the requested state; archiving is idempotent.
    task.is_active = not archived
    task.archived_at = timezone.now() if archived else None
    task.save(update_fields=["is_active", "archived_at", "updated_at"])
    return task


@transaction.atomic
def delete_category(category: TaskCategory) -> None:
    # Detach tasks explicitly (instead of relying on SET_NULL alone) so their updated_at
    # changes and offline clients receive the cleared category in the change feed.
    category.tasks.update(category=None, updated_at=timezone.now())
    category.delete()


def _revise_schedule(task: Task, current: TaskSchedule, task_input: TaskInput) -> None:
    """Close the current version and append the new one, effective from local today.

    Changes are prospective: earlier dates keep the version that governed them, so past
    and overdue instances (and every completion) keep their meaning. A same-day revision
    leaves the closed version with an empty range, which is allowed.
    """
    # max(): a user who travelled west can be "earlier" than the current version's start;
    # ranges must stay ordered and non-overlapping.
    effective_from = max(user_today(task.user), current.effective_from)
    current.effective_until = effective_from
    current.save(update_fields=["effective_until"])
    _add_schedule_version(
        task, task_input, version=current.version + 1, effective_from=effective_from
    )


def _add_schedule_version(
    task: Task, task_input: TaskInput, *, version: int, effective_from: date
) -> TaskSchedule:
    recurrence = task_input.recurrence
    schedule = TaskSchedule(
        task=task,
        version=version,
        # Captured per version: a later user timezone change does not move past dates.
        timezone=task.user.settings.timezone,
        due_time=task_input.due_time,
        effective_from=effective_from,
    )
    if recurrence is None:
        schedule.kind = ScheduleKind.ONE_TIME
        schedule.due_date = task_input.due_date
    else:
        schedule.kind = ScheduleKind.RECURRING
        schedule.frequency = recurrence.frequency
        schedule.interval = recurrence.interval
        schedule.weekdays = sorted(recurrence.weekdays)
        schedule.month_day = recurrence.month_day
        schedule.start_date = recurrence.start_date
        schedule.end_date = recurrence.end_date
    schedule.save()
    return schedule


def _assign_fields(task: Task, task_input: TaskInput) -> None:
    task.title = task_input.title
    task.description = task_input.description
    task.category = task_input.category
    task.priority = task_input.priority
    task.difficulty = task_input.difficulty


def _replace_reminders(task: Task, desired: tuple[ReminderInput, ...]) -> None:
    """Make the task's rules exactly ``desired``, keeping each rule's (client) ID.

    Rules carry no history, so a changed set is rewritten: deleting first means two rules
    can swap offsets without tripping the per-task unique constraints mid-update. An ID
    already used by another task's rule fails the insert loudly (IntegrityError -> 409 or
    a rejected sync operation) instead of moving someone else's row.
    """
    current = set(
        TaskReminder.objects.filter(task=task).values_list("id", "minutes_before", "time_of_day")
    )
    wanted = {(r.id, r.minutes_before, r.time_of_day) for r in desired}
    if current == wanted:
        return  # unrelated edits leave the rules untouched
    TaskReminder.objects.filter(task=task).delete()
    TaskReminder.objects.bulk_create(
        TaskReminder(id=r.id, task=task, minutes_before=r.minutes_before, time_of_day=r.time_of_day)
        for r in desired
    )


def _schedule_differs(current: TaskSchedule, task_input: TaskInput) -> bool:
    if current.due_time != task_input.due_time:
        return True
    desired_recurrence = task_input.recurrence
    if desired_recurrence is None:
        return current.kind != ScheduleKind.ONE_TIME or current.due_date != task_input.due_date
    normalized = RecurrenceInput(
        frequency=desired_recurrence.frequency,
        start_date=desired_recurrence.start_date,
        interval=desired_recurrence.interval,
        weekdays=tuple(sorted(desired_recurrence.weekdays)),
        month_day=desired_recurrence.month_day,
        end_date=desired_recurrence.end_date,
    )
    return recurrence_input_from_schedule(current) != normalized
