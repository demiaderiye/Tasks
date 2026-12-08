"""Task domain models.

Ownership: every row is reachable from exactly one ``User`` (category/task/streak record
directly; schedules/reminders/completions via task). UUID keys let the mobile client create tasks
offline with stable identities.

Scheduled occurrences are *virtual*: computed from ``TaskSchedule`` versions by
``apps.tasks.timeline``. Only meaningful state is stored: the task, each schedule
revision, completions, and each streak's longest run (docs/architecture.md §3).

Deletion: tasks are archived, never deleted, so completion history survives. Cascades
only fire on account deletion, when the user's data is intentionally removed.
"""

import uuid
from datetime import date, time

from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import (
    ArrayField,
    DateRangeField,
    RangeBoundary,
    RangeOperators,
)
from django.core.validators import RegexValidator
from django.db import models
from django.db.models import F, Func, Q
from django.db.models.functions import Lower

from apps.core.models import TimestampedModel
from apps.tasks import config
from apps.tasks.recurrence import Frequency
from apps.tasks.timeline import ScheduleKind

HEX_COLOR_REGEX = r"^#[0-9A-Fa-f]{6}$"


class TaskCategory(TimestampedModel):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="task_categories"
    )
    name = models.CharField(max_length=50)
    color = models.CharField(
        max_length=7,
        default=config.DEFAULT_CATEGORY_COLOR,
        validators=[RegexValidator(HEX_COLOR_REGEX, "Use a hex color like #22C55E.")],
    )

    class Meta:
        ordering = ("name",)
        verbose_name_plural = "task categories"
        constraints = (
            models.UniqueConstraint(
                Lower("name"), "user", name="task_category_unique_name_per_user"
            ),
            models.CheckConstraint(
                condition=Q(color__regex=HEX_COLOR_REGEX), name="task_category_color_hex"
            ),
        )

    def __str__(self) -> str:
        return self.name


class TaskPriority(models.IntegerChoices):
    """Urgency/importance. Deliberately independent of difficulty (effort).

    A higher value is more important: every list shows higher priorities first.
    """

    LOW = 1, "Low"
    MEDIUM = 2, "Medium"
    HIGH = 3, "High"
    URGENT = 4, "Urgent"


class Task(TimestampedModel):
    """The persistent activity. Its identity never changes when its schedule does."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="tasks"
    )
    category = models.ForeignKey(
        TaskCategory, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks"
    )
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    priority = models.PositiveSmallIntegerField(
        choices=TaskPriority.choices, default=TaskPriority.MEDIUM
    )
    # Effort, 1-5: a planning aid shown with the task and used to filter lists.
    difficulty = models.PositiveSmallIntegerField(default=config.TASK_DIFFICULTY_DEFAULT)
    is_active = models.BooleanField(default=True)
    # When the task was (last) archived. Lets day-based rules (daily streaks) keep
    # counting a task that was archived only after the day it was due.
    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = (
            models.Index(fields=("user", "is_active"), name="task_user_active_idx"),
            models.Index(fields=("user", "updated_at"), name="task_user_updated_idx"),
        )
        constraints = (
            models.CheckConstraint(
                condition=Q(
                    difficulty__gte=config.TASK_DIFFICULTY_MIN,
                    difficulty__lte=config.TASK_DIFFICULTY_MAX,
                ),
                name="task_difficulty_range",
            ),
            models.CheckConstraint(
                condition=Q(priority__in=TaskPriority.values), name="task_priority_valid"
            ),
            models.CheckConstraint(condition=~Q(title=""), name="task_title_not_empty"),
        )

    def __str__(self) -> str:
        return self.title

    @property
    def current_schedule(self) -> "TaskSchedule":
        """The governing version. Uses ``prefetch_related("schedules")`` when present."""
        current = [s for s in self.schedules.all() if s.effective_until is None]
        if len(current) != 1:
            raise TaskSchedule.DoesNotExist(f"Task {self.id} has no single current schedule.")
        return current[0]

    @property
    def is_recurring(self) -> bool:
        return self.current_schedule.kind == ScheduleKind.RECURRING

    # Read-only views of the current schedule, so the task API keeps its Phase 1 shape
    # (due_date / due_time / timezone / recurrence). Writes go through update_task,
    # which appends a schedule version; these are not ORM fields and cannot be filtered.
    @property
    def due_date(self) -> date | None:
        return self.current_schedule.due_date

    @property
    def due_time(self) -> time | None:
        return self.current_schedule.due_time

    @property
    def timezone(self) -> str:
        return self.current_schedule.timezone

    @property
    def recurrence_schedule(self) -> "TaskSchedule | None":
        return self.current_schedule if self.is_recurring else None


class DateRangeFunc(Func):
    """``daterange(from, until, '[)')`` for the schedule overlap exclusion constraint."""

    function = "DATERANGE"
    output_field = DateRangeField()


class TaskSchedule(models.Model):
    """One immutable revision of when a task occurs.

    A schedule change appends a version effective from the user's local today and closes
    the previous one (``effective_until``); that is the only write a version ever gets
    after creation. Versions of a task never overlap (exclusion constraint) and exactly
    one is open-ended (the current one). A same-day revision leaves an empty range.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="schedules")
    version = models.PositiveIntegerField()
    kind = models.CharField(max_length=10, choices=[(k.value, k.name) for k in ScheduleKind])
    # IANA zone captured from user settings when the version is created, so due times
    # stay deterministic if the user later changes their timezone.
    timezone = models.CharField(max_length=64)
    due_time = models.TimeField(null=True, blank=True)
    # One-time only (NULL = undated).
    due_date = models.DateField(null=True, blank=True)
    # Recurring only ("" for one-time, the Django convention for an absent string).
    frequency = models.CharField(
        max_length=10, blank=True, default="", choices=[(f.value, f.name) for f in Frequency]
    )
    interval = models.PositiveSmallIntegerField(default=1)
    weekdays = ArrayField(models.PositiveSmallIntegerField(), default=list, blank=True)
    month_day = models.PositiveSmallIntegerField(null=True, blank=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    # Half-open local-date range this version governs: [effective_from, effective_until).
    effective_from = models.DateField()
    effective_until = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("task", "version")
        constraints = (
            models.UniqueConstraint(fields=("task", "version"), name="schedule_unique_version"),
            models.UniqueConstraint(
                fields=("task",),
                condition=Q(effective_until__isnull=True),
                name="schedule_one_current_per_task",
            ),
            ExclusionConstraint(
                name="schedule_ranges_do_not_overlap",
                expressions=(
                    ("task", RangeOperators.EQUAL),
                    (
                        DateRangeFunc("effective_from", "effective_until", RangeBoundary()),
                        RangeOperators.OVERLAPS,
                    ),
                ),
            ),
            models.CheckConstraint(
                condition=Q(effective_until__isnull=True)
                | Q(effective_until__gte=models.F("effective_from")),
                name="schedule_range_ordered",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        kind=ScheduleKind.ONE_TIME,
                        frequency="",
                        start_date__isnull=True,
                        end_date__isnull=True,
                        month_day__isnull=True,
                        weekdays__len=0,
                    )
                    | (
                        Q(kind=ScheduleKind.RECURRING, start_date__isnull=False)
                        & Q(due_date__isnull=True)
                        & ~Q(frequency="")
                    )
                ),
                name="schedule_fields_match_kind",
            ),
            models.CheckConstraint(
                condition=Q(interval__gte=1, interval__lte=config.MAX_RECURRENCE_INTERVAL),
                name="schedule_interval_range",
            ),
            models.CheckConstraint(
                condition=Q(end_date__isnull=True) | Q(end_date__gte=models.F("start_date")),
                name="schedule_end_after_start",
            ),
            models.CheckConstraint(
                condition=~Q(frequency=Frequency.WEEKLY)
                | Q(weekdays__len__gte=1, weekdays__contained_by=list(range(7))),
                name="schedule_weekly_has_valid_weekdays",
            ),
            models.CheckConstraint(
                condition=~Q(frequency=Frequency.MONTHLY) | Q(month_day__gte=1, month_day__lte=31),
                name="schedule_monthly_has_valid_day",
            ),
        )

    def __str__(self) -> str:
        return f"v{self.version} {self.kind} schedule of {self.task_id}"


class TaskReminder(models.Model):
    """One reminder rule of a task, applied to each of its dated occurrences.

    Exactly one anchor: ``minutes_before`` the occurrence's due time (0 = at the due time;
    needs a due time), or ``time_of_day`` on the occurrence's local date (for tasks
    without one). Rules belong to the task, not to a schedule version: they are a current
    preference with no history, and relative offsets stay right when the schedule is
    revised. Devices schedule the notifications; no delivery state is stored here.
    The ID is client-generated so a rule keeps its identity across offline edits.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="reminders")
    minutes_before = models.PositiveIntegerField(null=True, blank=True)
    time_of_day = models.TimeField(null=True, blank=True)

    class Meta:
        # Offsets first (nearest the due time last), then times of day; NULLs sort last.
        ordering = (F("minutes_before").desc(nulls_last=True), "time_of_day", "id")
        constraints = (
            models.CheckConstraint(
                condition=Q(minutes_before__isnull=False, time_of_day__isnull=True)
                | Q(minutes_before__isnull=True, time_of_day__isnull=False),
                name="task_reminder_one_anchor",
            ),
            models.CheckConstraint(
                condition=Q(minutes_before__isnull=True)
                | Q(minutes_before__lte=config.REMINDER_MAX_MINUTES_BEFORE),
                name="task_reminder_offset_range",
            ),
            # NULLs are distinct, so each constraint only compares rules of its own kind.
            models.UniqueConstraint(
                fields=("task", "minutes_before"), name="task_reminder_unique_offset"
            ),
            models.UniqueConstraint(
                fields=("task", "time_of_day"), name="task_reminder_unique_time"
            ),
        )

    def __str__(self) -> str:
        anchor = (
            f"{self.minutes_before} min before"
            if self.minutes_before is not None
            else f"at {self.time_of_day}"
        )
        return f"Reminder {anchor} for {self.task_id}"


class CompletionSource(models.TextChoices):
    ONLINE = "online", "Online"
    OFFLINE_SYNC = "offline_sync", "Offline sync"


class TaskCompletion(TimestampedModel):
    """Append-only completion history: one row per complete → (reopen) cycle.

    Reopening sets ``reopened_at``; rows are never deleted. Each row records the logical
    instance it completed (``occurrence_key``, ``scheduled_for``) and the schedule version
    that generated it, so history never depends on recomputing a current rule.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="completions")
    # RESTRICT: versions are only deleted with their task (account deletion cascades both).
    schedule = models.ForeignKey(
        TaskSchedule, on_delete=models.RESTRICT, related_name="completions"
    )
    # Local part of the occurrence key (see apps.tasks.timeline), unique per task.
    occurrence_key = models.CharField(max_length=40)
    scheduled_for = models.DateField(null=True, blank=True)
    completed_at = models.DateTimeField()
    source = models.CharField(max_length=20, choices=CompletionSource.choices)
    reopened_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-completed_at",)
        indexes = (
            models.Index(fields=("task", "scheduled_for"), name="completion_task_date_idx"),
            models.Index(fields=("updated_at",), name="completion_updated_idx"),
        )
        constraints = (
            # One active completion per logical instance: the last line of defense against
            # double completion from retries, concurrent requests, other devices, or
            # overlapping schedule versions.
            models.UniqueConstraint(
                fields=("task", "occurrence_key"),
                condition=Q(reopened_at__isnull=True),
                name="completion_one_active_per_instance",
            ),
        )

    def __str__(self) -> str:
        return f"Completion {self.id} of {self.task_id}:{self.occurrence_key}"


class StreakKind(models.TextChoices):
    # Consecutive completed scheduled instances of one recurring task.
    TASK = "task"
    # Consecutive days on which every scheduled task was completed.
    DAILY = "daily"


class StreakRecord(models.Model):
    """The longest run a streak ever reached.

    Current streaks are computed from virtual occurrences and completions on demand
    (``apps.tasks.streaks``); only what must outlive that bounded lookback is stored. The
    record is a historical achievement: reopening a completion never lowers it.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="streak_records"
    )
    kind = models.CharField(max_length=8, choices=StreakKind.choices)
    task = models.ForeignKey(
        Task, null=True, blank=True, on_delete=models.CASCADE, related_name="streak_records"
    )
    longest = models.PositiveIntegerField(default=0)
    longest_reached_on = models.DateField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = (
            models.UniqueConstraint(
                fields=("user", "kind", "task"),
                nulls_distinct=False,
                name="user_streak_record_unique",
            ),
            models.CheckConstraint(
                condition=(Q(kind=StreakKind.TASK) & Q(task__isnull=False))
                | (Q(kind=StreakKind.DAILY) & Q(task__isnull=True)),
                name="user_streak_record_task_matches_kind",
            ),
        )

    def __str__(self) -> str:
        return f"{self.kind} streak record {self.longest} of user {self.user_id}"
