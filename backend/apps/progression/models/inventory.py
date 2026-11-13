"""Owned items, equipment and chest openings."""

import uuid

from django.db import models
from django.db.models import Q

from apps.core.models import TimestampedModel
from apps.progression.items import CHESTS, ITEMS, SLOTS
from apps.progression.models.character import Character

ITEM_CHOICES = [(item.key, item.name) for item in ITEMS]
SLOT_CHOICES = [(slot.key.value, slot.name) for slot in SLOTS]
CHEST_CHOICES = [(chest.key, chest.name) for chest in CHESTS]


class ItemSource(models.TextChoices):
    STARTING_KIT = "starting_kit"
    CHEST = "chest"


class InventoryItem(TimestampedModel):
    """One owned item: a stack (stackable items, one row per key) or a single equipment
    piece (quantity 1, equippable into one slot). The definition is looked up by key."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    character = models.ForeignKey(Character, on_delete=models.CASCADE, related_name="inventory")
    item_key = models.CharField(max_length=64, choices=ITEM_CHOICES)
    quantity = models.PositiveIntegerField(default=1)
    # Copied from the definition so the database can enforce "one stack per key".
    stackable = models.BooleanField(default=False)
    # "" when not equipped (Django convention for an absent string).
    equipped_slot = models.CharField(max_length=16, blank=True, default="", choices=SLOT_CHOICES)
    source = models.CharField(max_length=16, choices=ItemSource.choices)

    class Meta:
        ordering = ("created_at",)
        constraints = (
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="inventory_quantity_positive"
            ),
            models.CheckConstraint(
                condition=Q(stackable=True) | Q(quantity=1),
                name="inventory_equipment_is_single",
            ),
            models.CheckConstraint(
                condition=Q(equipped_slot="") | Q(stackable=False),
                name="inventory_stacks_not_equipped",
            ),
            models.UniqueConstraint(
                fields=("character", "item_key"),
                condition=Q(stackable=True),
                name="inventory_one_stack_per_item",
            ),
            # One item per slot: the database rejects a duplicate equip from a race.
            models.UniqueConstraint(
                fields=("character", "equipped_slot"),
                condition=~Q(equipped_slot=""),
                name="inventory_one_item_per_slot",
            ),
        )

    def __str__(self) -> str:
        return f"{self.quantity}x {self.item_key} of {self.character_id}"


class ChestOpening(models.Model):
    """One chest purchase and its rolled rewards, stored so a retried request returns
    the same result instead of charging or rolling again. The client-generated ``id``
    is the idempotency key."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    character = models.ForeignKey(
        Character, on_delete=models.CASCADE, related_name="chest_openings"
    )
    chest_key = models.CharField(max_length=32, choices=CHEST_CHOICES)
    # Definition version and price at purchase time (audit; definitions may change).
    chest_version = models.PositiveSmallIntegerField()
    gold_cost = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at",)
        indexes = (models.Index(fields=("character", "-created_at"), name="chest_character_idx"),)

    def __str__(self) -> str:
        return f"{self.chest_key} opened by {self.character_id}"


class ChestOpeningItem(models.Model):
    opening = models.ForeignKey(ChestOpening, on_delete=models.CASCADE, related_name="items")
    item_key = models.CharField(max_length=64, choices=ITEM_CHOICES)
    quantity = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = (
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="chest_item_quantity_positive"
            ),
        )

    def __str__(self) -> str:
        return f"{self.quantity}x {self.item_key}"
