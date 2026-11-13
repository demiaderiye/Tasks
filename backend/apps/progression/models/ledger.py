"""The single character ledger: XP, gold and skill XP from every source.

One append-only table records task rewards, their reversals, streak milestones and
gold spending, so every balance (``Character.total_xp``/``gold``,
``SkillProgress.total_xp``) is the sum of the character's entries. Future sources (daily
quests, events, dungeons, codes) are new ``RewardSource`` values with their own
``source_key`` identity, never a second ledger.
"""

import uuid

from django.db import models
from django.db.models import Q

from apps.progression.models.character import SKILL_CHOICES, SKILL_VALUES, Character
from apps.tasks.models import TaskCompletion


class RewardKind(models.TextChoices):
    GRANT = "grant"
    # Undoes one grant with negated amounts; written when its completion is reopened.
    REVERSAL = "reversal"
    # Gold paid for something (e.g. a chest). Final: purchases are never reversed.
    SPEND = "spend"


class RewardSource(models.TextChoices):
    TASK_COMPLETION = "task_completion"
    STREAK_MILESTONE = "streak_milestone"
    CHEST_OPENING = "chest_opening"


class RewardGrant(models.Model):
    """Append-only ledger entry. Amounts are signed: grants positive, reversals and
    spending negative. Entries are never updated or deleted.

    Identity: ``(task_completion, source_type, source_key, kind)`` is unique, so one
    completion gets at most one task reward, one reward per streak milestone it reached,
    and one reversal of each. A completion is one complete/reopen cycle (re-completing
    creates a new completion), so complete → reopen → complete yields grant, reversal,
    grant. Spending is identified by its one-to-one ``chest_opening``.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="reward_grants")
    kind = models.CharField(max_length=16, choices=RewardKind.choices)
    source_type = models.CharField(max_length=32, choices=RewardSource.choices)
    # Distinguishes several rewards of one source type for one completion, e.g.
    # "task:<task id>:<run start>:7" for a 7-instance streak milestone. "" otherwise.
    source_key = models.CharField(max_length=120, blank=True, default="")
    # RESTRICT: completions are never deleted on their own; on account deletion both
    # sides are removed in the same cascade, which RESTRICT permits.
    task_completion = models.ForeignKey(
        TaskCompletion,
        null=True,
        blank=True,
        on_delete=models.RESTRICT,
        related_name="reward_grants",
    )
    chest_opening = models.OneToOneField(
        "progression.ChestOpening",
        null=True,
        blank=True,
        on_delete=models.RESTRICT,
        related_name="ledger_entry",
    )
    reverses = models.OneToOneField(
        "self", null=True, blank=True, on_delete=models.RESTRICT, related_name="reversal"
    )
    # Version that priced this entry; reversals copy the grant's amounts, never re-price.
    ruleset_version = models.PositiveSmallIntegerField()
    character_xp = models.BigIntegerField()
    gold = models.BigIntegerField()
    # Part of ``gold`` that came from a welcome-back bonus (same sign as ``gold``), so the
    # bonus is auditable without a second entry for the same completion.
    bonus_gold = models.BigIntegerField(default=0)
    return_bonus = models.ForeignKey(
        "progression.ReturnBonus",
        null=True,
        blank=True,
        on_delete=models.RESTRICT,
        related_name="ledger_entries",
    )
    # Character level around this entry, kept for history and "level up" feedback.
    level_before = models.PositiveSmallIntegerField()
    level_after = models.PositiveSmallIntegerField()
    attribute_points_awarded = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = (models.Index(fields=("character", "-created_at"), name="reward_character_idx"),)
        constraints = (
            models.UniqueConstraint(
                fields=("task_completion", "source_type", "source_key", "kind"),
                condition=Q(task_completion__isnull=False),
                name="reward_one_per_completion_source_and_kind",
            ),
            models.CheckConstraint(
                condition=~Q(source_type=RewardSource.TASK_COMPLETION)
                | Q(task_completion__isnull=False, source_key=""),
                name="reward_task_source_has_completion",
            ),
            models.CheckConstraint(
                condition=~Q(source_type=RewardSource.STREAK_MILESTONE)
                | (Q(task_completion__isnull=False) & ~Q(source_key="")),
                name="reward_milestone_has_identity",
            ),
            models.CheckConstraint(
                condition=~Q(source_type=RewardSource.CHEST_OPENING)
                | Q(kind=RewardKind.SPEND, chest_opening__isnull=False),
                name="reward_chest_source_is_spend",
            ),
            models.CheckConstraint(
                condition=Q(bonus_gold=0) | Q(return_bonus__isnull=False),
                name="reward_bonus_gold_has_bonus",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        kind=RewardKind.GRANT,
                        reverses__isnull=True,
                        character_xp__gte=0,
                        gold__gte=0,
                    )
                    | Q(
                        kind=RewardKind.REVERSAL,
                        reverses__isnull=False,
                        character_xp__lte=0,
                        gold__lte=0,
                        attribute_points_awarded=0,
                    )
                    | Q(
                        kind=RewardKind.SPEND,
                        reverses__isnull=True,
                        character_xp=0,
                        gold__lt=0,
                        attribute_points_awarded=0,
                    )
                ),
                name="reward_amount_sign_matches_kind",
            ),
        )

    def __str__(self) -> str:
        return f"{self.kind} {self.character_xp} XP / {self.gold} gold for {self.character_id}"

    @property
    def leveled_up(self) -> bool:
        return self.level_after > self.level_before


class RewardSkillXp(models.Model):
    """Skill XP lines of one ledger entry (signed like the entry). The skill id is the
    one awarded at the time, so later category-mapping changes never alter history."""

    grant = models.ForeignKey(RewardGrant, on_delete=models.CASCADE, related_name="skill_xp")
    skill = models.CharField(max_length=32, choices=SKILL_CHOICES)
    skill_xp = models.BigIntegerField()

    class Meta:
        verbose_name = "reward skill XP"
        verbose_name_plural = "reward skill XP"
        constraints = (
            models.UniqueConstraint(
                fields=("grant", "skill"), name="reward_skill_unique_per_grant"
            ),
            models.CheckConstraint(condition=Q(skill__in=SKILL_VALUES), name="reward_skill_valid"),
        )

    def __str__(self) -> str:
        return f"{self.skill_xp} {self.skill} XP"
