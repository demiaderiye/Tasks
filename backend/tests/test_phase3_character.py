"""Phase 3: classes, appearance, inventory/equipment, chests and the welcome-back bonus."""

import uuid
from datetime import timedelta

import pytest
from django.db import IntegrityError, transaction
from django.urls import reverse

from apps.progression.catalog import default_appearance
from apps.progression.classes import CHARACTER_CLASSES, CharacterClass
from apps.progression.config import RULESET_V2
from apps.progression.exceptions import RewardAlreadySpentError
from apps.progression.inventory import add_items
from apps.progression.items import CHEST_DEFINITIONS, ITEM_DEFINITIONS
from apps.progression.models import (
    Character,
    ChestOpening,
    InventoryItem,
    ItemSource,
    ReturnBonus,
    RewardGrant,
    RewardKind,
    RewardSource,
)
from apps.tasks.completion import CompletionRequest, complete_occurrence, reopen_occurrence
from tests.conftest import NOW, TODAY
from tests.factories import make_character, make_task, occurrence_key

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

CREATE_URL = reverse("character-create")
ME_URL = reverse("character-me")
APPEARANCE_URL = reverse("character-appearance")
INVENTORY_URL = reverse("character-inventory")
CHESTS_URL = reverse("character-chests")
MEDIUM = RULESET_V2.task_rewards_by_difficulty[3]


def equip_url(item: InventoryItem) -> str:
    return reverse("character-equip", args=[item.id])


def unequip_url(item: InventoryItem) -> str:
    return reverse("character-unequip", args=[item.id])


def give_gold(character: Character, gold: int) -> None:
    Character.objects.filter(pk=character.pk).update(gold=gold)


def complete_one_time(user, difficulty=3):
    task = make_task(user, difficulty=difficulty, due_date=TODAY)
    return complete_occurrence(user, CompletionRequest(occurrence_key(task, TODAY)))


class TestCharacterCreation:
    @pytest.mark.parametrize(
        "character_class", ["fighter", "ranger", "rogue", "mage", "summoner", "monk"]
    )
    def test_every_class_starts_with_its_kit_equipped(self, auth_client, character_class):
        response = auth_client.post(
            CREATE_URL, {"name": "Lyra", "character_class": character_class}
        )

        assert response.status_code == 201
        character = Character.objects.get()
        equipped = set(
            character.inventory.exclude(equipped_slot="").values_list("item_key", flat=True)
        )
        assert equipped == set(CHARACTER_CLASSES[CharacterClass(character_class)].starting_items)

    def test_appearance_is_validated_and_defaults_fill_the_rest(self, auth_client):
        response = auth_client.post(
            CREATE_URL,
            {"name": "Lyra", "character_class": "mage", "appearance": {"hairstyle": "curly"}},
            format="json",
        )

        assert response.status_code == 201
        assert response.json()["appearance"] == {**default_appearance(), "hairstyle": "curly"}

    @pytest.mark.parametrize(
        "appearance", [{"hairstyle": "spiky"}, {"tattoo": "dragon"}, {"skin_tone": ""}]
    )
    def test_invalid_appearance_is_rejected(self, auth_client, appearance):
        response = auth_client.post(
            CREATE_URL,
            {"name": "Lyra", "character_class": "mage", "appearance": appearance},
            format="json",
        )

        assert response.status_code == 400
        assert response.json()["error"]["code"] in {"invalid_appearance", "validation_error"}
        assert not Character.objects.exists()

    def test_sheet_reports_base_bonus_and_effective_attributes(self, auth_client, user):
        make_character(user)  # fighter: iron sword (STR+2), wooden shield (VIT+2)

        body = auth_client.get(ME_URL).json()

        assert body["attributes"]["strength"] == 8
        assert body["equipment_bonuses"]["strength"] == 2
        assert body["effective_attributes"]["strength"] == 10
        assert body["effective_attributes"]["vitality"] == 9
        acrobatics = next(s for s in body["skills"] if s["skill"] == "acrobatics")
        # effective STR 10 // 2 + skill level 1 + fighter proficiency 2
        assert (acrobatics["attribute"], acrobatics["proficient"]) == ("strength", True)
        assert acrobatics["effective_value"] == 5 + 1 + 2


class TestAppearanceEditing:
    def test_update_changes_only_appearance(self, auth_client, user):
        character = make_character(user)
        Character.objects.filter(pk=character.pk).update(
            total_xp=150, level=2, highest_level=2, gold=40
        )
        before = auth_client.get(ME_URL).json()

        response = auth_client.patch(
            APPEARANCE_URL, {"appearance": {"hair_color": "silver"}}, format="json"
        )

        after = response.json()
        assert response.status_code == 200
        assert after["appearance"]["hair_color"] == "silver"
        for field in ("character_class", "progress", "gold", "attributes", "skills"):
            assert after[field] == before[field]
        assert InventoryItem.objects.filter(character=character).count() == 2

    def test_invalid_option_is_rejected(self, auth_client, user):
        make_character(user)

        response = auth_client.patch(
            APPEARANCE_URL, {"appearance": {"eye_color": "red"}}, format="json"
        )

        assert response.status_code == 400
        assert response.json()["error"]["details"] == {"eye_color": "Unknown option for Eye color."}

    def test_requires_a_character(self, auth_client):
        response = auth_client.patch(APPEARANCE_URL, {"appearance": {}}, format="json")

        assert response.status_code == 404


class TestEquipment:
    @pytest.fixture
    def character(self, user):
        return make_character(user)

    def owned(self, character, key):
        return character.inventory.get(item_key=key)

    def test_unequip_and_equip_change_effective_but_not_base(self, auth_client, character):
        sword = self.owned(character, "iron_sword")

        unequipped = auth_client.post(unequip_url(sword)).json()
        equipped = auth_client.post(equip_url(sword)).json()

        assert unequipped["effective_attributes"]["strength"] == 8
        assert equipped["effective_attributes"]["strength"] == 10
        assert equipped["attributes"]["strength"] == 8  # base untouched

    def test_equipping_into_an_occupied_slot_swaps(self, auth_client, character):
        (axe,) = add_items(character, ["steel_axe"], ItemSource.CHEST)

        body = auth_client.post(equip_url(axe)).json()

        sword = self.owned(character, "iron_sword")
        assert sword.equipped_slot == ""
        assert InventoryItem.objects.get(pk=axe.pk).equipped_slot == "main_hand"
        assert body["equipment_bonuses"]["strength"] == 3

    def test_stackable_items_cannot_be_equipped(self, auth_client, character):
        (potions,) = add_items(character, ["minor_potion", "minor_potion"], ItemSource.CHEST)

        response = auth_client.post(equip_url(potions))

        assert potions.quantity == 2
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "item_not_equippable"

    def test_other_users_items_are_not_found(self, other_client, other_user, character):
        make_character(other_user, name="Other")

        response = other_client.post(equip_url(self.owned(character, "iron_sword")))

        assert response.status_code == 404

    def test_database_allows_one_item_per_slot(self, character):
        with pytest.raises(IntegrityError), transaction.atomic():
            InventoryItem.objects.create(
                character=character, item_key="steel_axe", equipped_slot="main_hand", source="chest"
            )

    def test_inventory_lists_owned_items_equipped_first(self, auth_client, character, other_user):
        make_character(other_user, name="Other")

        results = auth_client.get(INVENTORY_URL).json()["results"]

        assert {row["item_key"] for row in results} == {"iron_sword", "wooden_shield"}
        assert all(row["equipped_slot"] for row in results)


class TestChests:
    @pytest.fixture
    def character(self, user):
        character = make_character(user)
        give_gold(character, 250)
        return character

    def buy(self, client, chest="wooden_chest", opening_id=None):
        return client.post(
            CHESTS_URL, {"opening_id": str(opening_id or uuid.uuid4()), "chest": chest}
        )

    def test_purchase_charges_gold_grants_items_and_records_the_spend(self, auth_client, character):
        response = self.buy(auth_client)

        body = response.json()
        assert response.status_code == 201
        assert body["gold"] == 150
        opening = ChestOpening.objects.get()
        assert [i["item_key"] for i in body["opening"]["items"]] == list(
            opening.items.values_list("item_key", flat=True)
        )
        rolled = body["opening"]["items"][0]["item_key"]
        assert character.inventory.filter(item_key=rolled, source="chest").exists()
        spend = RewardGrant.objects.get(kind=RewardKind.SPEND)
        assert (spend.gold, spend.source_type, spend.chest_opening) == (
            -100,
            RewardSource.CHEST_OPENING,
            opening,
        )

    def test_retry_returns_the_same_result_without_charging_again(self, auth_client, character):
        opening_id = uuid.uuid4()

        first = self.buy(auth_client, opening_id=opening_id).json()
        retry = self.buy(auth_client, opening_id=opening_id)

        assert retry.status_code == 200
        assert retry.json()["opening"] == first["opening"]
        assert retry.json()["gold"] == 150
        assert ChestOpening.objects.count() == 1
        assert RewardGrant.objects.filter(kind=RewardKind.SPEND).count() == 1

    def test_insufficient_gold_is_refused_without_side_effects(self, auth_client, character):
        response = self.buy(auth_client, chest="iron_chest")

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "insufficient_gold"
        assert not ChestOpening.objects.exists()
        character.refresh_from_db()
        assert character.gold == 250

    def test_unknown_chest_is_rejected(self, auth_client, character):
        assert self.buy(auth_client, chest="diamond_chest").status_code == 400

    def test_someone_elses_opening_id_is_a_conflict(
        self, auth_client, other_client, other_user, character
    ):
        opening_id = uuid.uuid4()
        self.buy(auth_client, opening_id=opening_id)
        give_gold(make_character(other_user, name="Other"), 500)

        response = self.buy(other_client, opening_id=opening_id)

        assert response.status_code == 409
        assert ChestOpening.objects.count() == 1

    def test_history_is_paginated(self, auth_client, character):
        give_gold(character, 1000)
        for _ in range(3):
            self.buy(auth_client)

        body = auth_client.get(CHESTS_URL, {"page_size": 2}).json()

        assert body["count"] == 3
        assert len(body["results"]) == 2

    def test_catalog_publishes_odds(self, auth_client, character):
        chests = auth_client.get(reverse("character-catalog")).json()["chests"]

        for chest in chests:
            total = sum(odd["chance_percent"] for odd in chest["odds"])
            assert abs(total - 100) < 0.6  # rounding to 0.1% per entry
        assert {c["key"] for c in chests} == set(CHEST_DEFINITIONS)

    def test_spent_task_gold_blocks_reopening_that_task(self, user, character):
        give_gold(character, 0)
        task = make_task(user, difficulty=3, due_date=TODAY)
        key = occurrence_key(task, TODAY)
        complete_occurrence(user, CompletionRequest(key))  # +20 gold
        Character.objects.filter(pk=character.pk).update(gold=5)  # spent most of it

        with pytest.raises(RewardAlreadySpentError):
            reopen_occurrence(user, key)

    def test_items_in_the_catalog_exist(self):
        for chest in CHEST_DEFINITIONS.values():
            assert all(reward.item in ITEM_DEFINITIONS for reward in chest.rewards)


class TestReturnBonus:
    @pytest.fixture
    def character(self, user, frozen_time):
        frozen_time.move_to(NOW - timedelta(days=20))
        character = make_character(user)
        complete_one_time(user)  # last activity, 20 days ago
        frozen_time.move_to(NOW)
        return character

    def test_returning_after_inactivity_multiplies_gold_but_not_xp(self, user, character):
        before_xp = Character.objects.get(pk=character.pk).total_xp

        grant = RewardGrant.objects.get(task_completion=complete_one_time(user).completion)

        assert grant.gold == MEDIUM.gold + MEDIUM.gold // 2  # 1.5x
        assert grant.bonus_gold == MEDIUM.gold // 2
        assert grant.character_xp == MEDIUM.character_xp
        character.refresh_from_db()
        assert character.total_xp == before_xp + MEDIUM.character_xp
        bonus = ReturnBonus.objects.get()
        assert (bonus.completions_used, bonus.bonus_gold_awarded) == (1, 10)

    def test_bonus_covers_a_limited_number_of_completions(self, user, character):
        grants = [
            RewardGrant.objects.get(task_completion=complete_one_time(user).completion)
            for _ in range(4)
        ]

        assert [g.bonus_gold for g in grants] == [10, 10, 10, 0]
        assert ReturnBonus.objects.count() == 1

    def test_bonus_expires(self, user, character, frozen_time):
        complete_one_time(user)
        frozen_time.move_to(NOW + timedelta(hours=49))

        late = RewardGrant.objects.get(task_completion=complete_one_time(user).completion)

        assert late.bonus_gold == 0

    def test_bonus_gold_is_capped(self, user, character):
        grants = [
            RewardGrant.objects.get(
                task_completion=complete_one_time(user, difficulty=5).completion
            )
            for _ in range(3)
        ]

        # 1.5x of 50 would add 25 each (75), exactly the cap; never above it.
        assert sum(g.bonus_gold for g in grants) == RULESET_V2.return_bonus.max_bonus_gold

    def test_cooldown_prevents_farming_inactivity(self, user, character, frozen_time):
        complete_one_time(user)  # bonus 1
        frozen_time.move_to(NOW + timedelta(days=10))  # idle again, but within the cooldown

        grant = RewardGrant.objects.get(task_completion=complete_one_time(user).completion)

        assert grant.bonus_gold == 0
        assert ReturnBonus.objects.count() == 1

    def test_regular_activity_earns_no_bonus(self, user, character, frozen_time):
        complete_one_time(user)
        frozen_time.move_to(NOW + timedelta(days=50))
        complete_one_time(user)  # bonus 2 (after cooldown)
        frozen_time.move_to(NOW + timedelta(days=51))

        grant = RewardGrant.objects.get(task_completion=complete_one_time(user).completion)

        assert ReturnBonus.objects.count() == 2
        assert grant.return_bonus == ReturnBonus.objects.order_by("-granted_at").first()

    def test_offline_completions_are_judged_by_when_they_happened(
        self, user, character, frozen_time
    ):
        # Completed offline 2 days ago, synced now: not 20 days of inactivity any more.
        task = make_task(user, difficulty=3, due_date=TODAY - timedelta(days=2))
        complete_occurrence(
            user,
            CompletionRequest(
                occurrence_key(task, TODAY - timedelta(days=2)),
                completed_at=NOW - timedelta(days=2),
            ),
        )

        assert ReturnBonus.objects.get().triggered_by.completed_at == NOW - timedelta(days=2)

    def test_reopening_takes_the_bonus_gold_back(self, user, character):
        completion = complete_one_time(user).completion
        task_key = f"{completion.task_id}:{completion.occurrence_key}"

        reopen_occurrence(user, task_key)

        reversal = RewardGrant.objects.get(kind=RewardKind.REVERSAL)
        assert reversal.bonus_gold == -10
        assert ReturnBonus.objects.get().completions_used == 1  # the use is not refunded

    def test_sheet_shows_the_active_bonus(self, auth_client, user, character):
        complete_one_time(user)

        bonus = auth_client.get(ME_URL).json()["return_bonus"]

        assert bonus["multiplier"] == 1.5
        assert bonus["completions_remaining"] == 2
