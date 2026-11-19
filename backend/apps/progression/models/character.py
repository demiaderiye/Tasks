"""The character, its base attributes, skill XP and category → skill mappings."""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q

from apps.core.models import TimestampedModel
from apps.progression.appearance import APPEARANCE_VERSION, default_appearance
from apps.progression.catalog import ATTRIBUTES, SKILLS
from apps.progression.classes import CHARACTER_CLASSES
from apps.progression.config import CHARACTER_NAME_MAX_LENGTH
from apps.progression.exceptions import CharacterNotFoundError
from apps.tasks.models import TaskCategory

CHARACTER_CLASS_CHOICES = [
    (key.value, definition.name) for key, definition in CHARACTER_CLASSES.items()
]
SKILL_CHOICES = [(definition.key.value, definition.name) for definition in SKILLS]
SKILL_VALUES = [value for value, _ in SKILL_CHOICES]


class CharacterQuerySet(models.QuerySet["Character"]):
    def locked_active(self, user_id: int) -> "Character | None":
        """The user's active character, row-locked until the transaction ends.

        Every balance, inventory and allocation write takes this lock first (after the
        task lock, if any), so one character's writes are always serialized.
        """
        return (
            self.select_for_update(of=("self",))
            .select_related("attributes")
            .filter(user_id=user_id, is_active=True)
            .first()
        )

    def require_locked_active(self, user_id: int) -> "Character":
        character = self.locked_active(user_id)
        if character is None:
            raise CharacterNotFoundError("Create a character first.")
        return character


class Character(TimestampedModel):
    """A user's RPG character.

    One *active* character per user (partial unique index); the foreign key (not
    one-to-one) leaves room for multiple character slots later. Balances
    (``total_xp``/``gold``) always equal the sum of the character's ledger entries.
    """

    # Clients may supply the ID so a retried creation is recognized as the same request.
    objects = CharacterQuerySet.as_manager()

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
    # Cosmetic choices, {art layer: option, hair_color: color}, validated against the
    # bundled art by appearance.validated_appearance (never stored unvalidated).
    # Versioned so a change of the art's structure can be migrated explicitly.
    appearance = models.JSONField(default=default_appearance)
    appearance_version = models.PositiveSmallIntegerField(default=APPEARANCE_VERSION)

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
    """Base attribute values only. Equipment bonuses and derived combat stats are
    computed on read (apps/progression/stats.py) and never stored here."""

    character = models.OneToOneField(
        Character, on_delete=models.CASCADE, primary_key=True, related_name="attributes"
    )
    strength = models.PositiveSmallIntegerField()
    dexterity = models.PositiveSmallIntegerField()
    vitality = models.PositiveSmallIntegerField()
    intelligence = models.PositiveSmallIntegerField()
    wisdom = models.PositiveSmallIntegerField()
    charisma = models.PositiveSmallIntegerField()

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


class CategorySkill(models.Model):
    """Which skills a user's task category trains. Owned by progression so categories
    themselves carry no RPG fields; unmapped categories use keyword suggestions, then
    the ruleset's default skill (rewards.py)."""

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
