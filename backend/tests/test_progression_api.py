"""Progression HTTP API, plus rewards surfaced through task completion and sync."""

import uuid
from datetime import timedelta

import pytest
from django.urls import reverse

from apps.progression.catalog import Attribute, Skill
from apps.progression.config import RULESET_V2
from apps.progression.items import ItemCategory
from apps.progression.models import CategorySkill, Character, RewardGrant
from apps.progression.serializers import AttributeAllocationSerializer, AttributeValuesSerializer
from tests.conftest import TODAY
from tests.factories import TaskCategoryFactory, daily, make_character, make_task, occurrence_of

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

CREATE_URL = reverse("character-create")
ME_URL = reverse("character-me")
ALLOCATE_URL = reverse("character-allocate-attributes")
REWARDS_URL = reverse("character-rewards")
MEDIUM = RULESET_V2.task_rewards_by_difficulty[3]


def complete_url(occurrence) -> str:
    return reverse("occurrence-complete", args=[occurrence.id])


def reopen_url(occurrence) -> str:
    return reverse("occurrence-reopen", args=[occurrence.id])


@pytest.fixture
def character(user):
    return make_character(user)


@pytest.fixture
def occurrence(user):
    task = make_task(user, title="Read a chapter", difficulty=3, recurrence=daily(TODAY))
    return occurrence_of(task, TODAY)


def give_points(character, points):
    Character.objects.filter(pk=character.pk).update(unspent_attribute_points=points)


class TestCatalog:
    def test_lists_classes_attributes_and_skills(self, auth_client):
        body = auth_client.get(reverse("character-catalog")).json()

        fighter = next(c for c in body["classes"] if c["key"] == "fighter")
        assert fighter["starting_attributes"] == {
            "strength": 8,
            "dexterity": 4,
            "vitality": 7,
            "intelligence": 3,
            "wisdom": 3,
            "charisma": 5,
        }
        assert fighter["primary_attributes"] == ["strength", "vitality"]
        assert fighter["starting_items"][:2] == ["iron_sword", "wooden_shield"]
        assert "knight_armor" in fighter["starting_items"]  # the class outfit
        assert {a["key"] for a in body["attributes"]} == {a.value for a in Attribute}
        assert [a["abbreviation"] for a in body["attributes"]] == [
            "STR",
            "DEX",
            "VIT",
            "INT",
            "WIS",
            "CHA",
        ]
        assert {c["key"] for c in body["item_categories"]} == {c.value for c in ItemCategory}
        assert {s["key"] for s in body["skills"]} == {s.value for s in Skill}
        assert body["default_skill"] == RULESET_V2.default_skill

    def test_requires_authentication(self, api_client):
        assert api_client.get(reverse("character-catalog")).status_code == 401


class TestCreateCharacter:
    def test_creates_character_with_class_attributes(self, auth_client, user):
        response = auth_client.post(CREATE_URL, {"name": "  Lyra ", "character_class": "mage"})

        assert response.status_code == 201
        body = response.json()
        assert body["name"] == "Lyra"
        assert body["character_class"] == "mage"
        assert (body["attributes"]["wisdom"], body["attributes"]["intelligence"]) == (8, 7)
        assert body["progress"] == {
            "level": 1,
            "total_xp": 0,
            "xp_into_level": 0,
            "xp_required_for_next_level": 100,
            "is_max_level": False,
        }
        assert body["gold"] == 0
        assert body["unspent_attribute_points"] == 0
        assert body["ruleset_version"] == RULESET_V2.version
        assert len(body["skills"]) == 15
        assert "retired_skills" not in body
        assert Character.objects.get().user == user

    def test_retry_with_same_client_id_returns_the_same_character(self, auth_client):
        payload = {"id": str(uuid.uuid4()), "name": "Lyra", "character_class": "rogue"}

        first = auth_client.post(CREATE_URL, payload)
        retry = auth_client.post(CREATE_URL, payload)

        assert (first.status_code, retry.status_code) == (201, 200)
        assert retry.json()["id"] == payload["id"]
        assert Character.objects.count() == 1

    def test_second_character_is_rejected(self, auth_client, character):
        response = auth_client.post(CREATE_URL, {"name": "Other", "character_class": "mage"})

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "character_exists"

    @pytest.mark.parametrize(
        "payload",
        [
            {"name": "Lyra", "character_class": "paladin"},
            {"name": "", "character_class": "mage"},
            {"name": "L", "character_class": "mage"},
            {"name": "x" * 31, "character_class": "mage"},
            {"name": "1234", "character_class": "mage"},
            {"character_class": "mage"},
        ],
    )
    def test_invalid_input_is_rejected(self, auth_client, payload):
        response = auth_client.post(CREATE_URL, payload)

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "validation_error"
        assert not Character.objects.exists()

    def test_requires_authentication(self, api_client):
        response = api_client.post(CREATE_URL, {"name": "Lyra", "character_class": "mage"})

        assert response.status_code == 401


class TestMyCharacter:
    def test_user_without_character_gets_a_clear_not_found(self, auth_client):
        response = auth_client.get(ME_URL)

        assert response.status_code == 404
        assert response.json()["error"]["code"] == "character_not_found"

    def test_other_users_character_is_never_returned(self, other_client, character):
        assert other_client.get(ME_URL).status_code == 404

    def test_get_does_not_create_a_character(self, auth_client):
        auth_client.get(ME_URL)

        assert not Character.objects.exists()

    def test_sheet_reflects_rewards_and_skill_levels(self, user, auth_client, character):
        category = TaskCategoryFactory(user=user)
        CategorySkill.objects.create(category=category, skill=Skill.HISTORY)
        task = make_task(user, difficulty=5, category=category, due_date=TODAY)
        auth_client.post(complete_url(occurrence_of(task)))

        body = auth_client.get(ME_URL).json()

        assert body["progress"]["level"] == 2
        assert body["progress"]["total_xp"] == 100
        assert body["gold"] == 50
        assert body["unspent_attribute_points"] == RULESET_V2.attribute_points_per_level
        knowledge = next(s for s in body["skills"] if s["skill"] == "history")
        # 50 skill XP reaches skill level 2 exactly (curve base 50).
        assert knowledge["progress"]["level"] == 2


class TestAllocateAttributes:
    def test_spends_points_and_returns_the_updated_sheet(self, auth_client, character):
        give_points(character, 5)

        response = auth_client.post(ALLOCATE_URL, {"strength": 2, "dexterity": 3})

        assert response.status_code == 200
        body = response.json()
        assert body["attributes"]["strength"] == 10
        assert body["attributes"]["dexterity"] == 7
        assert body["unspent_attribute_points"] == 0

    def test_insufficient_points(self, auth_client, character):
        give_points(character, 2)

        response = auth_client.post(ALLOCATE_URL, {"vitality": 3})

        assert response.status_code == 409
        error = response.json()["error"]
        assert error["code"] == "insufficient_attribute_points"
        assert error["details"] == {"requested": 3, "available": 2}

    @pytest.mark.parametrize("payload", [{}, {"strength": 0}, {"strength": -1}, {"luck": 3}])
    def test_invalid_allocations_are_rejected(self, auth_client, character, payload):
        give_points(character, 5)

        response = auth_client.post(ALLOCATE_URL, payload)

        assert response.status_code == 400
        character.refresh_from_db()
        assert character.unspent_attribute_points == 5

    def test_attribute_cap_is_enforced(self, auth_client, character):
        give_points(character, 200)

        response = auth_client.post(ALLOCATE_URL, {"strength": RULESET_V2.max_attribute_value})

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "attribute_limit_exceeded"
        character.attributes.refresh_from_db()
        assert character.attributes.strength == 8

    def test_without_character(self, auth_client):
        response = auth_client.post(ALLOCATE_URL, {"strength": 1})

        assert response.status_code == 404
        assert response.json()["error"]["code"] == "character_not_found"

    def test_only_affects_own_character(self, other_client, character, other_user):
        give_points(character, 3)
        other = make_character(other_user, name="Other")
        give_points(other, 3)

        other_client.post(ALLOCATE_URL, {"strength": 3})

        character.refresh_from_db()
        assert character.unspent_attribute_points == 3

    def test_serializers_cover_every_attribute(self):
        names = {a.value for a in Attribute}

        assert set(AttributeValuesSerializer().fields) == names
        assert set(AttributeAllocationSerializer().fields) == names


class TestCompletionResponses:
    def test_completion_response_includes_the_reward(self, auth_client, character, occurrence):
        body = auth_client.post(complete_url(occurrence)).json()

        rewards = body["rewards"]
        assert rewards["kind"] == "grant"
        assert (rewards["character_xp"], rewards["gold"]) == (MEDIUM.character_xp, MEDIUM.gold)
        assert rewards["skill_xp"] == [{"skill": "investigation", "skill_xp": MEDIUM.skill_xp}]
        assert rewards["leveled_up"] is False

    def test_retry_reports_the_same_reward(self, auth_client, character, occurrence):
        first = auth_client.post(complete_url(occurrence)).json()
        retry = auth_client.post(complete_url(occurrence)).json()

        assert retry["rewards"]["id"] == first["rewards"]["id"]
        assert RewardGrant.objects.count() == 1

    def test_reopen_response_includes_the_reversal(self, auth_client, character, occurrence):
        auth_client.post(complete_url(occurrence))

        body = auth_client.post(reopen_url(occurrence)).json()

        assert body["rewards"]["kind"] == "reversal"
        assert body["rewards"]["character_xp"] == -MEDIUM.character_xp

    def test_phase_one_users_complete_tasks_without_rewards(self, auth_client, occurrence):
        response = auth_client.post(complete_url(occurrence))

        assert response.status_code == 201
        assert response.json()["rewards"] is None
        assert auth_client.post(reopen_url(occurrence)).json()["rewards"] is None


class TestSyncRewards:
    def sync(self, client, *operations):
        return client.post(reverse("sync"), {"operations": list(operations)}).json()

    def test_offline_completion_result_carries_the_confirmed_reward(
        self, auth_client, character, occurrence
    ):
        operation = {
            "operation_id": str(uuid.uuid4()),
            "type": "occurrence.complete",
            "payload": {"occurrence_id": str(occurrence.id)},
        }

        result = self.sync(auth_client, operation)["results"][0]
        replay = self.sync(auth_client, operation)["results"][0]

        assert result["rewards"]["character_xp"] == MEDIUM.character_xp
        assert replay["replayed"] is True
        assert replay["rewards"] == result["rewards"]
        assert RewardGrant.objects.count() == 1

    def test_offline_reopen_result_carries_the_reversal(self, auth_client, character, occurrence):
        complete = {
            "operation_id": str(uuid.uuid4()),
            "type": "occurrence.complete",
            "payload": {"occurrence_id": str(occurrence.id)},
        }
        reopen = {
            "operation_id": str(uuid.uuid4()),
            "type": "occurrence.reopen",
            "payload": {"occurrence_id": str(occurrence.id)},
        }

        results = self.sync(auth_client, complete, reopen)["results"]

        assert results[1]["rewards"]["kind"] == "reversal"
        character.refresh_from_db()
        assert character.total_xp == 0

    def test_rejected_completion_has_no_reward(self, auth_client, character, user):
        task = make_task(user, recurrence=daily(TODAY))
        tomorrow = occurrence_of(task, TODAY + timedelta(days=1))
        operation = {
            "operation_id": str(uuid.uuid4()),
            "type": "occurrence.complete",
            "payload": {"occurrence_id": str(tomorrow.id)},
        }

        result = self.sync(auth_client, operation)["results"][0]

        assert result["status"] == "rejected"
        assert result["rewards"] is None
        assert not RewardGrant.objects.exists()


class TestRewardHistory:
    def test_lists_grants_and_reversals_newest_first(
        self, auth_client, character, occurrence, frozen_time
    ):
        auth_client.post(complete_url(occurrence))
        frozen_time.shift(timedelta(minutes=1))
        auth_client.post(reopen_url(occurrence))

        body = auth_client.get(REWARDS_URL).json()

        assert body["count"] == 2
        newest, oldest = body["results"]
        assert (newest["kind"], oldest["kind"]) == ("reversal", "grant")
        assert oldest["task_title"] == "Read a chapter"
        assert oldest["task_id"] == str(occurrence.task.id)
        assert oldest["completed_at"] is not None

    def test_is_paginated(self, user, auth_client, character):
        for index in range(3):
            task = make_task(user, title=f"Task {index}", due_date=TODAY)
            auth_client.post(complete_url(occurrence_of(task)))

        body = auth_client.get(REWARDS_URL, {"page_size": 2}).json()

        assert body["count"] == 3
        assert len(body["results"]) == 2
        assert body["next"] is not None

    def test_other_users_history_is_not_visible(
        self, auth_client, other_client, other_user, character, occurrence
    ):
        auth_client.post(complete_url(occurrence))
        make_character(other_user, name="Other")

        assert other_client.get(REWARDS_URL).json()["count"] == 0

    def test_without_character(self, auth_client):
        assert auth_client.get(REWARDS_URL).status_code == 404


class TestCategorySkills:
    def test_lists_every_category_with_its_skills(self, user, auth_client):
        mapped = TaskCategoryFactory(user=user)
        unmapped = TaskCategoryFactory(user=user)
        CategorySkill.objects.create(category=mapped, skill=Skill.PERFORMANCE)

        body = auth_client.get(reverse("category-skills")).json()

        by_category = {row["category"]: row["skills"] for row in body}
        assert by_category == {str(mapped.id): ["performance"], str(unmapped.id): []}

    def test_put_replaces_the_set(self, user, auth_client):
        category = TaskCategoryFactory(user=user)
        CategorySkill.objects.create(category=category, skill=Skill.PERFORMANCE)
        url = reverse("category-skills-detail", args=[category.id])

        response = auth_client.put(url, {"skills": ["history", "persuasion"]})

        assert response.status_code == 200
        assert response.json()["skills"] == ["history", "persuasion"]
        assert set(CategorySkill.objects.values_list("skill", flat=True)) == {
            "history",
            "persuasion",
        }

    def test_unknown_skill_is_rejected(self, user, auth_client):
        url = reverse("category-skills-detail", args=[TaskCategoryFactory(user=user).id])

        assert auth_client.put(url, {"skills": ["juggling"]}).status_code == 400

    def test_other_users_category_is_not_found(self, other_user, auth_client):
        url = reverse("category-skills-detail", args=[TaskCategoryFactory(user=other_user).id])

        assert auth_client.put(url, {"skills": ["history"]}).status_code == 404
        assert not CategorySkill.objects.exists()
