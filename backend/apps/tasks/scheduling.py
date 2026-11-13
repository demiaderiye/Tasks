"""Time helpers and the bridge from stored schedule versions to the pure timeline.

Nothing here writes: occurrences are virtual (apps/tasks/timeline.py). Schedule
revisions are created by ``services.update_task``.
"""

from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from django.utils import timezone

from apps.accounts.models import User
from apps.tasks.models import Task, TaskSchedule
from apps.tasks.recurrence import Frequency, RecurrencePattern
from apps.tasks.timeline import ScheduleKind, ScheduleVersion, TaskTimeline


def local_today(timezone_name: str, now: datetime | None = None) -> date:
    return (now or timezone.now()).astimezone(ZoneInfo(timezone_name)).date()


def user_today(user: User, now: datetime | None = None) -> date:
    """ "Today" for views, eligibility and schedule revisions is the user's *current*
    local date, so a user who changes timezone sees consistent Today lists and rules."""
    return local_today(user.settings.timezone, now)


def compute_due_at(day: date | None, due_time: time | None, timezone_name: str) -> datetime | None:
    if day is None or due_time is None:
        return None
    # zoneinfo resolves wall-clock times inside a DST gap with fold=0 (PEP 495): the
    # result is the equivalent instant after the transition (02:30 -> 03:30 local).
    return datetime.combine(day, due_time, tzinfo=ZoneInfo(timezone_name))


def schedule_version(schedule: TaskSchedule) -> ScheduleVersion:
    kind = ScheduleKind(schedule.kind)
    pattern = None
    if kind is ScheduleKind.RECURRING:
        if not schedule.frequency or schedule.start_date is None:
            raise ValueError(f"Recurring schedule {schedule.id} lacks frequency or start date.")
        pattern = RecurrencePattern(
            frequency=Frequency(schedule.frequency),
            start_date=schedule.start_date,
            interval=schedule.interval,
            weekdays=frozenset(schedule.weekdays),
            month_day=schedule.month_day,
            end_date=schedule.end_date,
        )
    return ScheduleVersion(
        schedule_id=schedule.id,
        version=schedule.version,
        kind=kind,
        timezone=schedule.timezone,
        due_time=schedule.due_time,
        due_date=schedule.due_date,
        pattern=pattern,
        effective_from=schedule.effective_from,
        effective_until=schedule.effective_until,
        created_at=schedule.created_at,
    )


def timeline_for(task: Task) -> TaskTimeline:
    """Uses ``prefetch_related("schedules")`` when present (see selectors.owned_tasks)."""
    return TaskTimeline([schedule_version(schedule) for schedule in task.schedules.all()])
