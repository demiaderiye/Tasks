"""Materialization of task occurrences within a bounded window.

Only called from write paths (task create/update/unarchive, POST /sync/, and the
``extend_occurrence_windows`` command): GET requests never create occurrences.
"""

from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import Exists, F, Q, QuerySet
from django.utils import timezone

from apps.accounts.models import User
from apps.tasks import config
from apps.tasks.models import Task, TaskOccurrence, TaskRecurrenceRule
from apps.tasks.recurrence import Frequency, RecurrencePattern
from apps.tasks.selectors import active_completion_exists


def local_today(timezone_name: str, now: datetime | None = None) -> date:
    return (now or timezone.now()).astimezone(ZoneInfo(timezone_name)).date()


def user_today(user: User, now: datetime | None = None) -> date:
    """ "Today" for views, eligibility and window extension is the user's *current* local
    date, so a user who changes timezone sees consistent Today lists and rules."""
    return local_today(user.settings.timezone, now)


def compute_due_at(day: date | None, due_time: time | None, timezone_name: str) -> datetime | None:
    if day is None or due_time is None:
        return None
    # zoneinfo resolves wall-clock times inside a DST gap with fold=0 (PEP 495): the
    # result is the equivalent instant after the transition (02:30 -> 03:30 local).
    return datetime.combine(day, due_time, tzinfo=ZoneInfo(timezone_name))


def pattern_for(rule: TaskRecurrenceRule) -> RecurrencePattern:
    return RecurrencePattern(
        frequency=Frequency(rule.frequency),
        start_date=rule.start_date,
        interval=rule.interval,
        weekdays=frozenset(rule.weekdays),
        month_day=rule.month_day,
        end_date=rule.end_date,
    )


def create_initial_occurrences(task: Task, today: date, occurrence_id: UUID | None = None) -> None:
    if task.is_recurring:
        _restart_recurring_window(task.recurrence_rule, today)
        return
    TaskOccurrence.objects.create(
        id=occurrence_id or None,
        task=task,
        scheduled_for=task.due_date,
        due_at=compute_due_at(task.due_date, task.due_time, task.timezone),
    )


def apply_schedule_change(task: Task, today: date) -> None:
    """Re-align occurrences after a task's schedule changed.

    History is immutable: past occurrences and completed ones are never touched. Pending
    occurrences from today onward that the new schedule no longer produces are cancelled
    (tombstoned); kept ones get a recomputed ``due_at``.
    """
    if not task.is_recurring:
        # A one-time task owns exactly one occurrence; move it in place so its ID stays
        # stable for clients and any completion history attached to it.
        task.occurrences.update(
            scheduled_for=task.due_date,
            due_at=compute_due_at(task.due_date, task.due_time, task.timezone),
            updated_at=timezone.now(),
        )
        return

    rule = task.recurrence_rule
    pattern = pattern_for(rule)
    pending_from_today = list(
        task.occurrences.filter(
            ~Exists(active_completion_exists()), is_cancelled=False, scheduled_for__gte=today
        )
    )
    now = timezone.now()
    for occurrence in pending_from_today:
        # scheduled_for__gte above already excludes undated rows; this narrows the type.
        if occurrence.scheduled_for is not None and pattern.includes(occurrence.scheduled_for):
            occurrence.due_at = compute_due_at(
                occurrence.scheduled_for, task.due_time, task.timezone
            )
        else:
            occurrence.is_cancelled = True
        occurrence.updated_at = now
    TaskOccurrence.objects.bulk_update(pending_from_today, ["due_at", "is_cancelled", "updated_at"])
    _restart_recurring_window(rule, today)


def _restart_recurring_window(rule: TaskRecurrenceRule, today: date) -> None:
    # Generation never starts before the day a schedule is (re)defined; otherwise a
    # start_date in the past would fabricate a backlog of missed occurrences.
    rule.generated_until = today - timedelta(days=1)
    extend_recurring_window(rule, today)


def extend_recurring_window(rule: TaskRecurrenceRule, today: date) -> int:
    """Materialize occurrences from ``generated_until + 1`` through the window end.

    Resuming from ``generated_until`` (rather than from today) backfills days the user
    was away, so those show up as missed instead of silently vanishing. Safe to run
    concurrently: duplicates are dropped by the live-date unique index.
    """
    window_end = today + timedelta(days=config.OCCURRENCE_WINDOW_DAYS)
    if rule.end_date is not None:
        window_end = min(window_end, rule.end_date)
    first_day = rule.generated_until + timedelta(days=1)
    if first_day > window_end:
        return 0

    task = rule.task
    new_occurrences = [
        TaskOccurrence(
            task=task, scheduled_for=day, due_at=compute_due_at(day, task.due_time, task.timezone)
        )
        for day in pattern_for(rule).dates_between(first_day, window_end)
    ]
    TaskOccurrence.objects.bulk_create(new_occurrences, ignore_conflicts=True)
    rule.generated_until = window_end
    rule.save(update_fields=["generated_until", "updated_at"])
    return len(new_occurrences)


def _rules_needing_extension(window_floor: date) -> QuerySet[TaskRecurrenceRule]:
    return (
        TaskRecurrenceRule.objects.filter(task__is_active=True, generated_until__lt=window_floor)
        .filter(Q(end_date__isnull=True) | Q(generated_until__lt=F("end_date")))
        .select_related("task__user__settings")
    )


def extend_windows_for_user(user: User) -> int:
    today = user_today(user)
    window_end = today + timedelta(days=config.OCCURRENCE_WINDOW_DAYS)
    rules = _rules_needing_extension(window_end).filter(task__user=user)
    return sum(extend_recurring_window(rule, today) for rule in rules)


def extend_all_windows() -> int:
    # Coarse prefilter using UTC; the exact per-user local "today" is applied per rule.
    utc_floor = timezone.now().date() + timedelta(days=config.OCCURRENCE_WINDOW_DAYS + 1)
    created = 0
    for rule in _rules_needing_extension(utc_floor).iterator(chunk_size=500):
        created += extend_recurring_window(rule, user_today(rule.task.user))
    return created
