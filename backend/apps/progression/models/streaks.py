"""Streak records and welcome-back bonuses.

Current streaks are computed from virtual occurrences on demand (streaks.py); only what
must survive beyond the lookback window is stored: each streak's longest run.
"""

import uuid
from fractions import Fraction

from django.db import models
from django.db.models import F, Q

from apps.progression.models.character import Character
from apps.tasks.models import Task, TaskCompletion


class StreakKind(models.TextChoices):
    # Consecutive completed scheduled instances of one recurring task.
    TASK = "task"
    # Consecutive days on which every scheduled task was completed.
    DAILY = "daily"


class StreakRecord(models.Model):
    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="streaks")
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
                fields=("character", "kind", "task"),
                nulls_distinct=False,
                name="streak_record_unique",
            ),
            models.CheckConstraint(
                condition=(Q(kind=StreakKind.TASK) & Q(task__isnull=False))
                | (Q(kind=StreakKind.DAILY) & Q(task__isnull=True)),
                name="streak_record_task_matches_kind",
            ),
        )

    def __str__(self) -> str:
        return f"{self.kind} streak record {self.longest} of {self.character_id}"


class ReturnBonus(models.Model):
    """A welcome-back gold multiplier, granted once per qualifying return.

    Unique per triggering completion, so a retried or replayed completion can never
    grant a second bonus; uses and bonus gold are bounded by the database too.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    character = models.ForeignKey(
        Character, on_delete=models.CASCADE, related_name="return_bonuses"
    )
    triggered_by = models.OneToOneField(
        TaskCompletion, on_delete=models.RESTRICT, related_name="return_bonus"
    )
    granted_at = models.DateTimeField()
    expires_at = models.DateTimeField()
    multiplier_numerator = models.PositiveSmallIntegerField()
    multiplier_denominator = models.PositiveSmallIntegerField()
    completions_total = models.PositiveSmallIntegerField()
    completions_used = models.PositiveSmallIntegerField(default=0)
    max_bonus_gold = models.PositiveIntegerField()
    bonus_gold_awarded = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ("-granted_at",)
        constraints = (
            models.CheckConstraint(
                condition=Q(completions_used__lte=F("completions_total")),
                name="return_bonus_uses_bounded",
            ),
            models.CheckConstraint(
                condition=Q(bonus_gold_awarded__lte=F("max_bonus_gold")),
                name="return_bonus_gold_capped",
            ),
            models.CheckConstraint(
                condition=Q(expires_at__gt=F("granted_at")), name="return_bonus_expires_later"
            ),
        )

    def __str__(self) -> str:
        return f"Return bonus {self.id} of {self.character_id}"

    @property
    def multiplier(self) -> Fraction:
        return Fraction(self.multiplier_numerator, self.multiplier_denominator)
