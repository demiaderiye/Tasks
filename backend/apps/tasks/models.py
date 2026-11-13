"""Task domain models.

Ownership: every row is reachable from exactly one ``User`` (category/task directly;
recurrence/occurrence/completion via task). UUID keys let the mobile client create
tasks offline with stable identities.

Deletion: tasks are archived, never deleted, so completion history survives. Cascades
only fire on account deletion, when the user's data is intentionally removed.
"""

import uuid

from django.conf import settings
from django.contrib.postgres.fields import ArrayField
from django.core.validators import RegexValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from apps.core.models import TimestampedModel
from apps.tasks import config
from apps.tasks.recurrence import Frequency

HEX_COLOR_REGEX = r"^#[0-9A-Fa-f]{6}$"


class TaskCategory(TimestampedModel):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="task_categories"
    )
    name = models.CharField(max_length=50)
    color = models.CharField(
        max_length=7,
        default="#6B7280",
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
    """Urgency/importance. Deliberately independent of difficulty (effort)."""

    LOW = 1, "Low"
    MEDIUM = 2, "Medium"
    HIGH = 3, "High"
    URGENT = 4, "Urgent"


class Task(TimestampedModel):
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
    # Effort, 1-5. Phase 2 progression reads this; no reward math lives in this app.
    difficulty = models.PositiveSmallIntegerField(default=config.TASK_DIFFICULTY_DEFAULT)
    # One-time tasks only; recurring tasks schedule through TaskRecurrenceRule.
    due_date = models.DateField(null=True, blank=True)
    due_time = models.TimeField(null=True, blank=True)
    # IANA zone captured from user settings when the schedule is set, so due_at values
    # stay deterministic if the user later changes their timezone.
    timezone = models.CharField(max_length=64)
    is_active = models.BooleanField(default=True)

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
    def is_recurring(self) -> bool:
        return hasattr(self, "recurrence_rule")


class TaskRecurrenceRule(TimestampedModel):
    task = models.OneToOneField(
        Task, on_delete=models.CASCADE, primary_key=True, related_name="recurrence_rule"
    )
    frequency = models.CharField(max_length=10, choices=[(f.value, f.name) for f in Frequency])
    interval = models.PositiveSmallIntegerField(default=1)
    weekdays = ArrayField(models.PositiveSmallIntegerField(), default=list, blank=True)
    month_day = models.PositiveSmallIntegerField(null=True, blank=True)
    start_date = models.DateField()
    end_date = models.DateField(null=True, blank=True)
    # Bookkeeping: last local date for which occurrences have been materialized.
    generated_until = models.DateField()

    class Meta:
        constraints = (
            models.CheckConstraint(
                condition=Q(interval__gte=1, interval__lte=config.MAX_RECURRENCE_INTERVAL),
                name="recurrence_interval_range",
            ),
            models.CheckConstraint(
                condition=Q(end_date__isnull=True) | Q(end_date__gte=models.F("start_date")),
                name="recurrence_end_after_start",
            ),
            models.CheckConstraint(
                condition=~Q(frequency=Frequency.WEEKLY)
                | Q(weekdays__len__gte=1, weekdays__contained_by=list(range(7))),
                name="recurrence_weekly_has_valid_weekdays",
            ),
            models.CheckConstraint(
                condition=~Q(frequency=Frequency.MONTHLY) | Q(month_day__gte=1, month_day__lte=31),
                name="recurrence_monthly_has_valid_day",
            ),
        )

    def __str__(self) -> str:
        return f"{self.frequency} rule for {self.task_id}"


class TaskOccurrence(TimestampedModel):
    """One scheduled instance of a task; the unit that gets completed.

    Completion state is derived from ``TaskCompletion`` (see selectors) rather than
    stored here, so there is a single source of truth. ``updated_at`` is still touched on
    completion/reopen so the sync change feed picks the occurrence up.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(Task, on_delete=models.CASCADE, related_name="occurrences")
    # Local calendar date. NULL only for an undated one-time task.
    scheduled_for = models.DateField(null=True, blank=True)
    due_at = models.DateTimeField(null=True, blank=True)
    # Tombstone instead of delete when a rule change drops a date, so offline clients
    # learn about the removal through the change feed.
    is_cancelled = models.BooleanField(default=False)

    class Meta:
        ordering = ("scheduled_for",)
        indexes = (
            models.Index(fields=("scheduled_for",), name="occurrence_scheduled_idx"),
            models.Index(fields=("updated_at",), name="occurrence_updated_idx"),
        )
        constraints = (
            # Guards schedule generation against duplicates, including concurrent runs
            # (bulk_create uses ON CONFLICT DO NOTHING against this index). Cancelled
            # tombstones are excluded so a re-added date gets a fresh row.
            models.UniqueConstraint(
                fields=("task", "scheduled_for"),
                condition=Q(is_cancelled=False),
                nulls_distinct=False,
                name="occurrence_unique_live_date_per_task",
            ),
        )

    def __str__(self) -> str:
        return f"{self.task_id} @ {self.scheduled_for}"


class CompletionSource(models.TextChoices):
    ONLINE = "online", "Online"
    OFFLINE_SYNC = "offline_sync", "Offline sync"


class TaskCompletion(TimestampedModel):
    """Append-only completion history. Reopening sets ``reopened_at``; rows are never
    deleted, and ``id`` is the stable key future reward grants will reference."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    occurrence = models.ForeignKey(
        TaskOccurrence, on_delete=models.CASCADE, related_name="completions"
    )
    completed_at = models.DateTimeField()
    source = models.CharField(max_length=20, choices=CompletionSource.choices)
    reopened_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-completed_at",)
        constraints = (
            # At most one active completion per occurrence: the last line of defense
            # against double-completion from client retries or concurrent requests.
            models.UniqueConstraint(
                fields=("occurrence",),
                condition=Q(reopened_at__isnull=True),
                name="completion_one_active_per_occurrence",
            ),
        )

    def __str__(self) -> str:
        return f"Completion {self.id} of {self.occurrence_id}"
