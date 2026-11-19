"""The class outfit backfill: an idempotent operational command, not a migration."""

from io import StringIO

import pytest
from django.core.management import call_command

from apps.progression.classes import CharacterClass
from apps.progression.inventory import grant_missing_class_outfit
from apps.progression.models import Character, InventoryItem, RewardGrant
from tests.factories import make_character

pytestmark = pytest.mark.django_db

MAGE_OUTFIT = {"mage_coat", "mage_sash", "mage_trousers", "mage_boots", "mage_cape"}


@pytest.fixture
def old_mage(user):
    """A mage as created before outfits existed: staff only, plus a tunic and boots of
    their own (the tunic equipped)."""
    character = make_character(user, CharacterClass.MAGE)
    character.inventory.exclude(item_key="apprentice_staff").delete()
    InventoryItem.objects.create(
        character=character, item_key="padded_tunic", equipped_slot="chest", source="chest"
    )
    InventoryItem.objects.create(character=character, item_key="mage_boots", source="chest")
    return character


def owned(character):
    return sorted(character.inventory.values_list("item_key", "equipped_slot"))


def test_missing_pieces_are_granted_without_displacing_gear(old_mage):
    granted = grant_missing_class_outfit(old_mage)

    assert {item.item_key for item in granted} == MAGE_OUTFIT - {"mage_boots"}
    assert owned(old_mage) == [
        ("apprentice_staff", "main_hand"),
        ("mage_boots", ""),  # already owned: not granted twice, left as the player had it
        ("mage_cape", "back"),
        ("mage_coat", ""),  # the chest slot keeps the player's own tunic
        ("mage_sash", "waist"),
        ("mage_trousers", "legs"),
        ("padded_tunic", "chest"),
    ]


def test_command_is_idempotent_and_leaves_progression_alone(old_mage, other_user):
    make_character(other_user, name="New")  # created with its outfit: nothing to do
    gold_before = Character.objects.get(pk=old_mage.pk).gold

    first, second = StringIO(), StringIO()
    call_command("backfill_class_outfits", stdout=first)
    after_first = owned(old_mage)
    call_command("backfill_class_outfits", stdout=second)

    assert "Granted 4 items to 1 characters" in first.getvalue()
    assert "Granted 0 items to 0 characters" in second.getvalue()
    assert owned(old_mage) == after_first
    assert Character.objects.get(pk=old_mage.pk).gold == gold_before
    assert not RewardGrant.objects.exists()


def test_dry_run_reports_without_writing(old_mage):
    before = owned(old_mage)
    out = StringIO()

    call_command("backfill_class_outfits", "--dry-run", stdout=out)

    assert "Would grant 4 items to 1 characters" in out.getvalue()
    assert "mage_cape" in out.getvalue()
    assert owned(old_mage) == before
