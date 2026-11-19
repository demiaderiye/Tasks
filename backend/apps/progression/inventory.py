"""Inventory and equipment workflows.

Every write locks the character row first, so concurrent equips, chest openings and
reward grants for one character are serialized; the database's one-stack-per-item and
one-item-per-slot indexes back that up. Equipping never touches base attributes:
effective values are derived on read (stats.py).
"""

from collections import Counter
from collections.abc import Iterable
from uuid import UUID

from django.db import transaction
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.progression.classes import CHARACTER_CLASSES, CharacterClass, CharacterClassDefinition
from apps.progression.exceptions import ItemNotEquippableError
from apps.progression.items import ITEM_DEFINITIONS, ITEMS
from apps.progression.models import Character, InventoryItem, ItemSource


def add_items(
    character: Character, item_keys: Iterable[str], source: ItemSource
) -> list[InventoryItem]:
    """Grant items; stackables merge into one row (capped at ``max_stack``, extra copies
    beyond the cap are not kept), equipment gets one row per copy. Caller holds the
    character lock."""
    added: list[InventoryItem] = []
    for key, count in Counter(item_keys).items():
        definition = ITEM_DEFINITIONS[key]
        if definition.stackable:
            stack, created = InventoryItem.objects.get_or_create(
                character=character,
                item_key=key,
                stackable=True,
                defaults={"quantity": min(count, definition.max_stack), "source": source},
            )
            if not created:
                stack.quantity = min(stack.quantity + count, definition.max_stack)
                stack.save(update_fields=["quantity", "updated_at"])
            added.append(stack)
        else:
            added.extend(
                InventoryItem.objects.create(character=character, item_key=key, source=source)
                for _ in range(count)
            )
    return added


def grant_starting_kit(character: Character, class_definition: CharacterClassDefinition) -> None:
    """The class's starting items, equipped into their slots."""
    _equip_into_empty_slots(
        character, add_items(character, class_definition.starting_items, ItemSource.STARTING_KIT)
    )


def grant_missing_class_outfit(character: Character) -> list[InventoryItem]:
    """Give a character created before its class outfit existed the pieces it lacks.

    Idempotent: items it already owns are skipped. A piece goes into its slot only when
    that slot is empty, so the player's own equipment is never displaced. Progression is
    untouched. Caller holds the character lock (see the backfill_class_outfits command).
    """
    outfit_set = CHARACTER_CLASSES[CharacterClass(character.character_class)].outfit_set
    outfit = [item.key for item in ITEMS if item.item_set == outfit_set]
    owned = set(character.inventory.filter(item_key__in=outfit).values_list("item_key", flat=True))
    granted = add_items(
        character, [key for key in outfit if key not in owned], ItemSource.STARTING_KIT
    )
    _equip_into_empty_slots(character, granted)
    return granted


def _equip_into_empty_slots(character: Character, items: Iterable[InventoryItem]) -> None:
    for item in items:
        slot = ITEM_DEFINITIONS[item.item_key].slot
        if slot is not None and not character.inventory.filter(equipped_slot=slot).exists():
            item.equipped_slot = slot
            item.save(update_fields=["equipped_slot", "updated_at"])


def equip_item(user: User, item_id: UUID) -> InventoryItem:
    """Equip into the item's slot, swapping out whatever was there."""
    with transaction.atomic():
        character = Character.objects.require_locked_active(user.pk)
        item = _owned_item(character, item_id)
        slot = ITEM_DEFINITIONS[item.item_key].slot
        if slot is None:
            raise ItemNotEquippableError("This item cannot be equipped.")
        if item.equipped_slot == slot:
            return item  # already equipped: idempotent
        character.inventory.filter(equipped_slot=slot).update(equipped_slot="")
        item.equipped_slot = slot
        item.save(update_fields=["equipped_slot", "updated_at"])
    return item


def unequip_item(user: User, item_id: UUID) -> InventoryItem:
    with transaction.atomic():
        character = Character.objects.require_locked_active(user.pk)
        item = _owned_item(character, item_id)
        if item.equipped_slot:
            item.equipped_slot = ""
            item.save(update_fields=["equipped_slot", "updated_at"])
    return item


def _owned_item(character: Character, item_id: UUID) -> InventoryItem:
    item = character.inventory.filter(pk=item_id).first()
    if item is None:
        raise NotFound("Item not found.")
    return item
