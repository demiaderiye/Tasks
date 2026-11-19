"""Phase 3: classes, appearance, inventory/equipment, chests and the welcome-back bonus."""

import uuid
from datetime import timedelta

import pytest
from django.db import IntegrityError, transaction
from django.urls import reverse

from apps.progression.appearance import default_appearance
from apps.progression.chests import ChestPurchase, open_chest
from apps.progression.classes import CHARACTER_CLASSES, CharacterClass
from apps.progression.config import RULESET_V2
from apps.progression.exceptions import RewardAlreadySpentError
from apps.progression.inventory import add_items
from apps.progression.items import CHEST_DEFINITIONS, ITEM_DEFINITIONS, ITEMS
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


FIGHTER_KIT = {
    "iron_sword",
    "wooden_shield",
    "knight_armor",
    "knight_breeches",
    "knight_tasset_belt",
    "knight_sabatons",
}
GUARD_SETS = {"elven_guard", "mountain_guard", "high_knight"}


class FixedRoll:
    """Stands in for the chest RNG: every roll returns the given item."""

    def __init__(self, item_key: str) -> None:
        self.item_key = item_key

    def choices(self, keys, weights, k):
        assert self.item_key in keys  # only items the chest can really give
        return [self.item_key] * k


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

    @pytest.mark.parametrize(
        ("character_class", "outfit"),
        [
            (
                "fighter",
                {"knight_armor", "knight_breeches", "knight_tasset_belt", "knight_sabatons"},
            ),
            ("ranger", {"ranger_jerkin", "ranger_trousers", "ranger_boots", "ranger_scarf"}),
            ("rogue", {"rogue_coat", "rogue_trousers", "rogue_boots", "rogue_cape"}),
            ("mage", {"mage_coat", "mage_sash", "mage_trousers", "mage_boots", "mage_cape"}),
            (
                "summoner",
                {
                    "summoner_tunic",
                    "summoner_trousers",
                    "summoner_boots",
                    "summoner_gloves",
                    "summoner_mantle",
                },
            ),
            ("monk", {"monk_wrap_top", "monk_trousers"}),
        ],
    )
    def test_every_class_wears_its_own_starting_outfit_and_no_other(
        self, auth_client, character_class, outfit
    ):
        auth_client.post(CREATE_URL, {"name": "Lyra", "character_class": character_class})

        owned = list(Character.objects.get().inventory.values_list("item_key", "equipped_slot"))
        sets = {ITEM_DEFINITIONS[key].item_set for key, _ in owned} - {None}
        assert outfit <= {key for key, slot in owned if slot}
        assert len(sets) == 1  # its own outfit set only: no other class's, no guard set

    def test_a_retried_creation_grants_the_outfit_only_once(self, auth_client):
        payload = {"id": str(uuid.uuid4()), "name": "Lyra", "character_class": "fighter"}

        first = auth_client.post(CREATE_URL, payload)
        retry = auth_client.post(CREATE_URL, payload)

        assert (first.status_code, retry.status_code) == (201, 200)
        keys = list(InventoryItem.objects.values_list("item_key", flat=True))
        assert sorted(keys) == sorted(FIGHTER_KIT)

    def test_appearance_choices_override_the_default_look(self, auth_client):
        response = auth_client.post(
            CREATE_URL,
            {
                "name": "Lyra",
                "character_class": "mage",
                "appearance": {"hair": "7", "hair_color": "blonde", "bangs": "9"},
            },
            format="json",
        )

        assert response.status_code == 201
        assert response.json()["appearance"] == {
            **default_appearance(),
            "hair": "7",
            "hair_color": "blonde",
            "bangs": "9",
        }
        assert response.json()["appearance_version"] == 2

    def test_the_class_outfit_is_equipment_not_part_of_the_saved_look(self, auth_client):
        auth_client.post(CREATE_URL, {"name": "Lyra", "character_class": "mage"}, format="json")

        assert Character.objects.get().appearance == default_appearance()

    @pytest.mark.parametrize(
        ("appearance", "error_field"),
        [
            ({"hair": "99"}, "hair"),  # unknown option
            ({"tattoo": "1"}, "tattoo"),  # unknown layer
            ({"hair_color": "blue"}, "hair_color"),
            ({"body": None}, "body"),  # required layer
            ({"dress": "5", "top": "1"}, "top"),  # a gown replaces the top...
            ({"dress": "5", "bottom": "1", "top": None}, "bottom"),  # ...and the bottom
        ],
    )
    def test_invalid_appearance_is_rejected(self, auth_client, appearance, error_field):
        response = auth_client.post(
            CREATE_URL,
            {"name": "Lyra", "character_class": "fighter", "appearance": appearance},
            format="json",
        )

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "invalid_appearance"
        assert error_field in response.json()["error"]["details"]
        assert not Character.objects.exists()

    def test_a_bodysuit_can_be_worn_with_a_bottom(self, auth_client):
        response = auth_client.post(
            CREATE_URL,
            {
                "name": "Lyra",
                "character_class": "fighter",
                "appearance": {"dress": "3", "top": None, "bottom": "7"},
            },
            format="json",
        )

        assert response.status_code == 201

    def test_non_string_appearance_values_are_rejected(self, auth_client):
        response = auth_client.post(
            CREATE_URL,
            {"name": "Lyra", "character_class": "mage", "appearance": {"hair": ["7"]}},
            format="json",
        )

        assert response.status_code == 400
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
            APPEARANCE_URL, {"appearance": {"hair_color": "gray", "beard": "2"}}, format="json"
        )

        after = response.json()
        assert response.status_code == 200
        assert after["appearance"] == {**before["appearance"], "hair_color": "gray", "beard": "2"}
        for field in ("character_class", "progress", "gold", "attributes", "skills"):
            assert after[field] == before[field]
        assert InventoryItem.objects.filter(character=character).count() == len(FIGHTER_KIT)

    def test_invalid_option_is_rejected(self, auth_client, user):
        make_character(user)

        response = auth_client.patch(
            APPEARANCE_URL, {"appearance": {"pupils": "99"}}, format="json"
        )

        assert response.status_code == 400
        assert response.json()["error"]["details"] == {"pupils": "Unknown pupils option."}
        assert Character.objects.get().appearance == default_appearance()

    def test_outfit_art_cannot_be_put_on_by_editing_the_look(self, auth_client, user):
        make_character(user)

        response = auth_client.patch(
            APPEARANCE_URL,
            {"appearance": {"top": "high_knight.undershirt", "weapon": "high_knight.sword"}},
            format="json",
        )

        assert response.status_code == 400
        assert set(response.json()["error"]["details"]) == {"top", "weapon"}
        assert not InventoryItem.objects.filter(item_key__startswith="high_knight").exists()

    def test_editing_the_look_keeps_equipment(self, auth_client, user):
        character = make_character(user)
        equipped = set(character.inventory.exclude(equipped_slot="").values_list("pk", flat=True))

        auth_client.patch(APPEARANCE_URL, {"appearance": {"top": None}}, format="json")

        after = set(character.inventory.exclude(equipped_slot="").values_list("pk", flat=True))
        assert after == equipped

    def test_choosing_a_dress_needs_the_top_removed_in_the_same_request(self, auth_client, user):
        make_character(user)  # default look: top + bottom

        rejected = auth_client.patch(APPEARANCE_URL, {"appearance": {"dress": "5"}}, format="json")
        accepted = auth_client.patch(
            APPEARANCE_URL,
            {"appearance": {"dress": "5", "top": None, "bottom": None}},
            format="json",
        )

        assert rejected.status_code == 400
        assert set(rejected.json()["error"]["details"]) == {"top", "bottom"}
        assert accepted.status_code == 200
        assert accepted.json()["appearance"]["dress"] == "5"

    def test_edits_only_the_requesting_users_character(self, auth_client, user, other_user):
        mine = make_character(user)
        theirs = make_character(other_user)

        auth_client.patch(APPEARANCE_URL, {"appearance": {"beard": "1"}}, format="json")

        mine.refresh_from_db()
        theirs.refresh_from_db()
        assert mine.appearance["beard"] == "1"
        assert theirs.appearance["beard"] is None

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

        assert {row["item_key"] for row in results} == FIGHTER_KIT
        assert all(row["equipped_slot"] for row in results)

    def test_guard_equipment_is_not_owned_at_the_start(self, character):
        assert not character.inventory.filter(
            item_key__in=[item.key for item in ITEMS if item.item_set in GUARD_SETS]
        ).exists()

    def test_unowned_guard_equipment_cannot_be_equipped(self, auth_client, other_user, character):
        theirs = make_character(other_user, name="Other")
        (cuirass,) = add_items(theirs, ["high_knight_cuirass"], ItemSource.CHEST)

        response = auth_client.post(equip_url(cuirass))

        assert response.status_code == 404
        assert InventoryItem.objects.get(pk=cuirass.pk).equipped_slot == ""
        assert self.owned(character, "knight_armor").equipped_slot == "chest"

    def test_equipping_an_outfit_piece_swaps_the_slot_and_unequipping_frees_it(
        self, auth_client, character
    ):
        (coat,) = add_items(character, ["elven_guard_coat"], ItemSource.CHEST)

        auth_client.post(equip_url(coat))
        assert self.owned(character, "knight_armor").equipped_slot == ""
        assert InventoryItem.objects.get(pk=coat.pk).equipped_slot == "chest"

        auth_client.post(unequip_url(coat))
        assert not character.inventory.filter(equipped_slot="chest").exists()
        # The saved look never changed: unequipping shows the base clothes again.
        character.refresh_from_db()
        assert character.appearance == default_appearance()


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

    def test_a_chest_unlocks_guard_equipment_once_per_opening(self, user, character):
        give_gold(character, 750)
        purchase = ChestPurchase(uuid.uuid4(), "golden_chest")

        first = open_chest(user, purchase, rng=FixedRoll("high_knight_sword"))
        retry = open_chest(user, purchase, rng=FixedRoll("high_knight_sword"))

        assert (first.created, retry.created) == (True, False)
        assert character.inventory.filter(item_key="high_knight_sword", source="chest").count() == 1
        character.refresh_from_db()
        assert character.gold == 0  # charged once
        assert RewardGrant.objects.filter(kind=RewardKind.SPEND).count() == 1

    def test_unlocked_guard_equipment_can_be_equipped(self, auth_client, user, character):
        give_gold(character, 300)
        open_chest(user, ChestPurchase(uuid.uuid4(), "iron_chest"), FixedRoll("elven_guard_cape"))
        cape = character.inventory.get(item_key="elven_guard_cape")

        response = auth_client.post(equip_url(cape))

        assert response.status_code == 200
        assert InventoryItem.objects.get(pk=cape.pk).equipped_slot == "back"

    def test_catalog_lists_item_sets_with_their_class(self, auth_client, character):
        item_sets = auth_client.get(reverse("character-catalog")).json()["item_sets"]

        owners = {item_set["key"]: item_set["character_class"] for item_set in item_sets}
        assert owners["knight"] == "fighter"
        assert owners["high_knight"] is None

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
