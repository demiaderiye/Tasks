"""Chests: spend earned gold on randomized items (no real money anywhere).

Server-authoritative and idempotent: the client sends an ``opening_id`` it generated
once per purchase; a retry with the same id returns the stored opening (same items,
charged once) instead of rolling again. Gold is checked and deducted under the character
lock, so concurrent purchases cannot overspend, and the ledger's non-negative gold
constraint is the final guard. Odds are the published catalog weights.
"""

import random
import secrets
from collections import Counter
from dataclasses import dataclass
from uuid import UUID

from django.db import IntegrityError, transaction

from apps.accounts.models import User
from apps.progression.exceptions import InsufficientGoldError, UnknownChestError
from apps.progression.inventory import add_items
from apps.progression.items import CHEST_DEFINITIONS, ChestDefinition
from apps.progression.ledger import LedgerEntry, record_entry
from apps.progression.models import (
    Character,
    ChestOpening,
    ChestOpeningItem,
    ItemSource,
    RewardKind,
    RewardSource,
)

# OS-level randomness: rolls must not be predictable from earlier results.
_SECURE_RANDOM = secrets.SystemRandom()


@dataclass(frozen=True)
class ChestPurchase:
    opening_id: UUID
    chest_key: str


@dataclass(frozen=True)
class ChestOpeningResult:
    opening: ChestOpening
    created: bool


def roll_chest(chest: ChestDefinition, rng: random.Random) -> list[str]:
    """Independent weighted draws (``chest.rolls`` of them) from the reward pool."""
    keys = [reward.item for reward in chest.rewards]
    weights = [reward.weight for reward in chest.rewards]
    return rng.choices(keys, weights=weights, k=chest.rolls)


def open_chest(
    user: User, purchase: ChestPurchase, rng: random.Random = _SECURE_RANDOM
) -> ChestOpeningResult:
    chest = CHEST_DEFINITIONS.get(purchase.chest_key)
    if chest is None:
        raise UnknownChestError("No such chest.")
    try:
        with transaction.atomic():
            character = Character.objects.require_locked_active(user.pk)
            existing = character.chest_openings.filter(pk=purchase.opening_id).first()
            if existing is not None:
                return ChestOpeningResult(existing, created=False)
            if character.gold < chest.gold_cost:
                raise InsufficientGoldError(
                    "Not enough gold for this chest.",
                    details={"gold_required": chest.gold_cost, "gold_available": character.gold},
                )
            opening = ChestOpening.objects.create(
                id=purchase.opening_id,
                character=character,
                chest_key=chest.key,
                chest_version=chest.version,
                gold_cost=chest.gold_cost,
            )
            rolled = roll_chest(chest, rng)
            ChestOpeningItem.objects.bulk_create(
                ChestOpeningItem(opening=opening, item_key=key, quantity=count)
                for key, count in Counter(rolled).items()
            )
            add_items(character, rolled, ItemSource.CHEST)
            record_entry(
                character,
                LedgerEntry(
                    kind=RewardKind.SPEND,
                    source_type=RewardSource.CHEST_OPENING,
                    ruleset_version=character.ruleset_version,
                    gold=-chest.gold_cost,
                    chest_opening=opening,
                ),
            )
    except IntegrityError:
        # A concurrent request with the same opening id committed first: return it. An id
        # that belongs to someone else's opening stays an error (conflict).
        stored = ChestOpening.objects.filter(pk=purchase.opening_id, character__user=user).first()
        if stored is None:
            raise
        return ChestOpeningResult(stored, created=False)
    return ChestOpeningResult(opening, created=True)
