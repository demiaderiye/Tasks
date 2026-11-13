"""Character progression persistence.

Balances (``Character.total_xp``/``gold``, ``SkillProgress.total_xp``) are stored for
cheap reads but are always the sum of the character's ``RewardGrant`` ledger entries:
they only change in the same transaction that writes the matching ledger row
(apps/progression/ledger.py).
"""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q

from apps.core.models import TimestampedModel
from apps.progression.config import (
    ATTRIBUTES,
    CHARACTER_CLASSES,
    CHARACTER_NAME_MAX_LENGTH,
    SKILLS,
)
from apps.tasks.models import TaskCategory, TaskCompletion

CHARACTER_CLASS_CHOICES = [
    (key.value, definition.name) for key, definition in CHARACTER_CLASSES.items()
]
SKILL_CHOICES = [(definition.key.value, definition.name) for definition in SKILLS]
SKILL_VALUES = [value for value, _ in SKILL_CHOICES]


class Character(TimestampedModel):
    """A user's RPG character.

    Phase 2 allows one *active* character per user (partial unique index); the foreign
    key (not one-to-one) leaves room for multiple character slots later.
    """

    # Clients may supply the ID so a retried creation is recognized as the same request.
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="characters"
    )
    name = models.CharField(max_length=CHARACTER_NAME_MAX_LENGTH)
    character_class = models.CharField(max_length=20, choices=CHARACTER_CLASS_CHOICES)
    is_active = models.BooleanField(default=True)
    # Ruleset the character's level and rewards are computed under (see config.py).
    ruleset_version = models.PositiveSmallIntegerField()
    # Always equals the ruleset's level for total_xp; stored for display and queries.
    level = models.PositiveSmallIntegerField(default=1)
    # Attribute points are paid per level the first time it is reached; a reward
    # reversal can lower ``level`` but never this.
    highest_level = models.PositiveSmallIntegerField(default=1)
    total_xp = models.BigIntegerField(default=0)
    gold = models.BigIntegerField(default=0)
    unspent_attribute_points = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = (
            models.UniqueConstraint(
                fields=("user",),
                condition=Q(is_active=True),
                name="character_one_active_per_user",
            ),
            models.CheckConstraint(condition=Q(total_xp__gte=0), name="character_xp_not_negative"),
            models.CheckConstraint(condition=Q(gold__gte=0), name="character_gold_not_negative"),
            models.CheckConstraint(
                condition=Q(level__gte=1, highest_level__gte=F("level")),
                name="character_level_valid",
            ),
            models.CheckConstraint(
                condition=Q(character_class__in=[value for value, _ in CHARACTER_CLASS_CHOICES]),
                name="character_class_valid",
            ),
            models.CheckConstraint(condition=~Q(name=""), name="character_name_not_empty"),
        )

    def __str__(self) -> str:
        return f"{self.name} ({self.character_class})"


class CharacterAttributes(TimestampedModel):
    """Base attribute values only. Derived combat stats (health, damage, ...) are
    computed from these in later phases and never stored."""

    character = models.OneToOneField(
        Character, on_delete=models.CASCADE, primary_key=True, related_name="attributes"
    )
    strength = models.PositiveSmallIntegerField()
    intelligence = models.PositiveSmallIntegerField()
    dexterity = models.PositiveSmallIntegerField()
    vitality = models.PositiveSmallIntegerField()

    class Meta:
        verbose_name_plural = "character attributes"
        constraints = tuple(
            models.CheckConstraint(
                condition=Q(**{f"{definition.key.value}__gte": 1}),
                name=f"character_{definition.key.value}_positive",
            )
            for definition in ATTRIBUTES
        )

    def __str__(self) -> str:
        return f"Attributes of {self.character_id}"


class SkillProgress(TimestampedModel):
    """Skill XP per character; the skill level is derived from it (ruleset skill curve).
    Rows are created on a skill's first reward."""

    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="skills")
    skill = models.CharField(max_length=32, choices=SKILL_CHOICES)
    total_xp = models.BigIntegerField(default=0)

    class Meta:
        verbose_name_plural = "skill progress"
        constraints = (
            models.UniqueConstraint(
                fields=("character", "skill"), name="skill_progress_unique_per_character"
            ),
            models.CheckConstraint(condition=Q(total_xp__gte=0), name="skill_xp_not_negative"),
            models.CheckConstraint(
                condition=Q(skill__in=SKILL_VALUES), name="skill_progress_valid"
            ),
        )

    def __str__(self) -> str:
        return f"{self.skill} of {self.character_id}"


class RewardKind(models.TextChoices):
    GRANT = "grant"
    # Undoes one grant with negated amounts; written when its completion is reopened.
    REVERSAL = "reversal"


class RewardSource(models.TextChoices):
    TASK_COMPLETION = "task_completion"


class RewardGrant(models.Model):
    """Append-only reward ledger entry (character XP, gold and skill XP together).

    Amounts are signed: grants are positive, reversals negative, so every balance equals
    the sum of the character's entries. Entries are never updated or deleted.
    Idempotency is enforced by the database: at most one grant and one reversal per
    ``TaskCompletion``. A completion is one complete/reopen cycle (re-completing creates a
    new completion), so complete → reopen → complete yields grant, reversal, grant.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="reward_grants")
    kind = models.CharField(max_length=16, choices=RewardKind.choices)
    source_type = models.CharField(max_length=32, choices=RewardSource.choices)
    # RESTRICT: completions are never deleted on their own; on account deletion both
    # sides are removed in the same cascade, which RESTRICT permits.
    task_completion = models.ForeignKey(
        TaskCompletion,
        null=True,
        blank=True,
        on_delete=models.RESTRICT,
        related_name="reward_grants",
    )
    reverses = models.OneToOneField(
        "self", null=True, blank=True, on_delete=models.RESTRICT, related_name="reversal"
    )
    # Version that priced this entry; reversals copy the grant's amounts, never re-price.
    ruleset_version = models.PositiveSmallIntegerField()
    character_xp = models.BigIntegerField()
    gold = models.BigIntegerField()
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
                fields=("task_completion", "kind"),
                condition=Q(task_completion__isnull=False),
                name="reward_one_per_completion_and_kind",
            ),
            models.CheckConstraint(
                condition=~Q(source_type=RewardSource.TASK_COMPLETION)
                | Q(task_completion__isnull=False),
                name="reward_task_source_has_completion",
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
    """Skill XP lines of one ledger entry (signed like the entry)."""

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


class CategorySkill(models.Model):
    """Which skills a user's task category trains. Owned by progression so categories
    themselves carry no RPG fields; unmapped categories train the default skill."""

    category = models.ForeignKey(
        TaskCategory, on_delete=models.CASCADE, related_name="skill_mappings"
    )
    skill = models.CharField(max_length=32, choices=SKILL_CHOICES)

    class Meta:
        constraints = (
            models.UniqueConstraint(fields=("category", "skill"), name="category_skill_unique"),
            models.CheckConstraint(
                condition=Q(skill__in=SKILL_VALUES), name="category_skill_valid"
            ),
        )

    def __str__(self) -> str:
        return f"{self.category_id} trains {self.skill}"
