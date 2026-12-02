"""Streak evaluation over virtual occurrences (rules in streak_rules.py).

Current streaks are computed from virtual occurrences and completions over a bounded
lookback, never from materialized rows, so they can never drift from completion history.
Only what must outlive that window is stored: each streak's longest run (StreakRecord).

Daily-streak policy (docs/architecture.md §3a):
- A day counts when every instance scheduled for it was completed by the end of that day
  in the user's timezone; completing an overdue instance later does not repair the day.
- Days with nothing scheduled are neutral; today never breaks the streak while open.
- A task archived on or after a day still counts for that day (archiving an unfinished
  task cannot buy a perfect day); tasks added during a day count for that day.
- Schedule revisions are prospective, so past days keep the instances they had.
"""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from apps.accounts.models import User
from apps.tasks.config import STREAK_LOOKBACK_DAYS
from apps.tasks.models import StreakKind, StreakRecord, Task
from apps.tasks.occurrences import VirtualOccurrence, occurrences_between
from apps.tasks.scheduling import user_today
from apps.tasks.selectors import owned_tasks
from apps.tasks.streak_rules import (
    DayOutcome,
    InstanceOutcome,
    current_daily_streak,
    current_task_streak,
)


@dataclass(frozen=True)
class StreakStatus:
    current: int
    longest: int


@dataclass(frozen=True)
class TaskStreakStatus:
    task_id: UUID
    task_title: str
    status: StreakStatus


@dataclass(frozen=True)
class StreakSummary:
    daily: StreakStatus
    tasks: list[TaskStreakStatus]


def record_longest_streaks(user: User, task_id: UUID) -> None:
    """After a completion: raise the task's and the daily streak's longest records if the
    current runs beat them. Runs inside the completion transaction (the caller holds the
    task lock); the user row lock serializes concurrent completions of different tasks,
    which would otherwise race to create the same daily record. Lock order: task → user.
    """
    User.objects.select_for_update().get(pk=user.pk)
    today = user_today(user)
    occurrences = _lookback_occurrences(list(owned_tasks(user)), today)
    task_run = current_task_streak(_task_outcomes(occurrences, task_id), today)
    daily_run = current_daily_streak(_day_outcomes(occurrences, user), today)
    _raise_longest(user, StreakKind.TASK, task_id, task_run, today)
    _raise_longest(user, StreakKind.DAILY, None, daily_run, today)


def streak_summary(user: User) -> StreakSummary:
    """Read-only: the daily streak and every active recurring task's streak."""
    today = user_today(user)
    tasks = list(owned_tasks(user))
    occurrences = _lookback_occurrences(tasks, today)
    records = {
        (record.kind, record.task_id): record.longest
        for record in StreakRecord.objects.filter(user=user)
    }

    daily_run = current_daily_streak(_day_outcomes(occurrences, user), today)
    per_task = [
        TaskStreakStatus(
            task.id,
            task.title,
            _status(
                current_task_streak(_task_outcomes(occurrences, task.id), today),
                records.get((StreakKind.TASK, task.id), 0),
            ),
        )
        for task in tasks
        if task.is_active and task.is_recurring
    ]
    return StreakSummary(_status(daily_run, records.get((StreakKind.DAILY, None), 0)), per_task)


def _lookback_occurrences(tasks: Sequence[Task], today: date) -> list[VirtualOccurrence]:
    first = today - timedelta(days=STREAK_LOOKBACK_DAYS)
    return [o for o in occurrences_between(tasks, first, today, today) if o.scheduled_for]


def _task_outcomes(
    occurrences: Sequence[VirtualOccurrence], task_id: UUID
) -> list[InstanceOutcome]:
    return [
        InstanceOutcome(o.scheduled_for, o.completion is not None)
        for o in occurrences
        if o.task.id == task_id and o.scheduled_for is not None
    ]


def _day_outcomes(occurrences: Sequence[VirtualOccurrence], user: User) -> list[DayOutcome]:
    zone = ZoneInfo(user.settings.timezone)
    required: dict[date, int] = defaultdict(int)
    done: dict[date, int] = defaultdict(int)
    for occurrence in occurrences:
        day = occurrence.scheduled_for
        if day is None or not _counts_on(occurrence.task, day, zone):
            continue
        required[day] += 1
        completion = occurrence.completion
        if completion is not None and completion.completed_at.astimezone(zone).date() <= day:
            done[day] += 1
    return [DayOutcome(day, count, done[day]) for day, count in required.items()]


def _counts_on(task: Task, day: date, zone: ZoneInfo) -> bool:
    if task.is_active:
        return True
    # Archived that day or later: it was still part of that day's plan.
    return task.archived_at is not None and task.archived_at.astimezone(zone).date() >= day


def _status(current: int, recorded_longest: int) -> StreakStatus:
    return StreakStatus(current, max(recorded_longest, current))


def _raise_longest(
    user: User, kind: StreakKind, task_id: UUID | None, run: int, today: date
) -> None:
    records = StreakRecord.objects.filter(user=user, kind=kind)
    # The daily record has no task (IS NULL); a task record is keyed by its task.
    scoped = (
        records.filter(task__isnull=True) if task_id is None else records.filter(task_id=task_id)
    )
    record = scoped.first() or StreakRecord(user=user, kind=kind, task_id=task_id)
    if run <= record.longest:
        return
    record.longest = run
    record.longest_reached_on = today
    record.save()
