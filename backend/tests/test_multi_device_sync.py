"""Release-blocking acceptance test: offline completion vs. a schedule revision made on
another device (docs/architecture.md §3–4).

Two simulated devices talk to the real /sync/ endpoint. Each keeps its own cursor,
outbox and local occurrence store, applied the way the mobile client applies them
(replace a task's occurrences when the feed says so, then upsert). Nothing is mocked:
the real scheduling, completion, sync and reward services run underneath.
"""

import uuid
from datetime import timedelta
from typing import Any

import pytest
from django.db.models import Sum
from django.urls import reverse
from rest_framework.test import APIClient

from apps.progression.config import RULESET_V2
from apps.progression.models import Character, RewardGrant, RewardKind, SkillProgress
from apps.tasks.models import Task, TaskCompletion
from tests.conftest import NOW, TODAY
from tests.factories import make_character, occurrence_key

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

DAILY = {"frequency": "daily", "interval": 1, "start_date": TODAY.isoformat()}
MONDAYS = {"frequency": "weekly", "weekdays": [0], "start_date": TODAY.isoformat()}  # not Thu
REWARD = RULESET_V2.task_rewards_by_difficulty[3]


class Device:
    def __init__(self, user) -> None:
        self.client = APIClient()
        self.client.force_authenticate(user=user)
        self.cursor: str | None = None
        self.outbox: list[dict[str, Any]] = []
        self.tasks: dict[str, dict[str, Any]] = {}
        self.occurrences: dict[str, dict[str, Any]] = {}
        self.sent: list[dict[str, Any]] = []

    def queue(self, operation_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        operation = {"operation_id": str(uuid.uuid4()), "type": operation_type, "payload": payload}
        self.outbox.append(operation)
        return operation

    def sync(self, operations: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
        sending = self.outbox if operations is None else operations
        response = self.client.post(
            reverse("sync"), {"cursor": self.cursor, "operations": sending}, format="json"
        )
        assert response.status_code == 200, response.json()
        body = response.json()
        self.sent.extend(sending)
        self.outbox = [] if operations is None else self.outbox
        changes = body["changes"]
        for task in changes["tasks"]:
            self.tasks[task["id"]] = task
        replaced = set(changes["replaced_occurrence_tasks"])
        self.occurrences = {
            key: row for key, row in self.occurrences.items() if row["task"] not in replaced
        }
        for result in body["results"]:
            entity = result["entity"]
            if entity and "scheduled_for" in entity:
                self.occurrences[entity["id"]] = entity
        for row in changes["occurrences"]:
            self.occurrences[row["id"]] = row
        self.cursor = body["cursor"]
        return body["results"]

    def view(self, task_id: str) -> dict[str, tuple[str, str | None]]:
        return {
            key: (row["state"], row["completion_id"])
            for key, row in self.occurrences.items()
            if row["task"] == task_id
        }


@pytest.fixture
def setup(user, frozen_time):
    """Character first (rewards only count after it exists), then the devices."""
    frozen_time.move_to(NOW - timedelta(hours=3))
    character = make_character(user)
    frozen_time.move_to(NOW - timedelta(hours=2))
    return character, Device(user), Device(user)


def create_task_on(device: Device, **fields: Any) -> str:
    task_id = str(uuid.uuid4())
    device.queue("task.create", {"id": task_id, "title": "Read", "difficulty": 3, **fields})
    assert device.sync()[0]["status"] == "applied"
    return task_id


def revise_on(device: Device, task_id: str, changes: dict[str, Any]) -> dict[str, Any]:
    base = device.tasks[task_id]["updated_at"]
    device.queue("task.update", {"id": task_id, "base_updated_at": base, "changes": changes})
    result = device.sync()[0]
    assert result["status"] == "applied", result
    return result


def assert_rewarded_exactly_once(character: Character) -> None:
    character.refresh_from_db()
    grants = RewardGrant.objects.filter(character=character)
    assert grants.filter(kind=RewardKind.GRANT).count() == 1
    assert (character.total_xp, character.gold) == (REWARD.character_xp, REWARD.gold)
    assert SkillProgress.objects.get(character=character).total_xp == REWARD.skill_xp
    # No orphaned reward records: every entry points at an existing completion.
    assert all(grant.task_completion_id is not None for grant in grants)
    totals = grants.aggregate(xp=Sum("character_xp"), gold=Sum("gold"))
    assert (totals["xp"], totals["gold"]) == (character.total_xp, character.gold)


def run_scenario(frozen_time, setup, task_fields, revisions, key_day=TODAY):
    """Steps 1-9 of the scenario; returns everything the assertions need."""
    character, device_a, device_b = setup
    task_id = create_task_on(device_b, **task_fields)
    device_a.sync()  # step 2: both devices have the task
    device_b.sync()
    task = Task.objects.get(pk=task_id)
    key = occurrence_key(task, key_day)
    assert key in device_a.occurrences

    # Steps 3-5: Device A is offline; the tap is queued with the device time.
    frozen_time.move_to(NOW - timedelta(hours=1))
    tapped_at = NOW - timedelta(hours=1)
    completion_op = device_a.queue(
        "occurrence.complete", {"occurrence_key": key, "completed_at": tapped_at.isoformat()}
    )

    # Steps 6-7: Device B revises the schedule and syncs it.
    frozen_time.move_to(NOW - timedelta(minutes=30))
    for changes in revisions:
        revise_on(device_b, task_id, changes)

    # Steps 8-9: Device A reconnects and syncs its queued completion.
    frozen_time.move_to(NOW)
    result = device_a.sync()[0]
    return character, device_a, device_b, task, key, tapped_at, completion_op, result


SCENARIOS = {
    "daily_to_weekly": ({"recurrence": DAILY}, [{"recurrence": MONDAYS}]),
    "one_time_to_recurring": (
        {"due_date": TODAY.isoformat()},
        [{"recurrence": MONDAYS, "due_date": None}],
    ),
    "recurring_to_one_time": (
        {"recurrence": DAILY},
        [{"recurrence": None, "due_date": (TODAY + timedelta(days=8)).isoformat()}],
    ),
    "due_time_change": ({"recurrence": DAILY}, [{"due_time": "18:30"}]),
    "rapid_revisions": (
        {"recurrence": DAILY},
        [
            {"recurrence": {**DAILY, "interval": 2}},
            {"recurrence": MONDAYS},
            {"recurrence": {**DAILY, "interval": 3}, "due_time": "07:00"},
        ],
    ),
}


@pytest.mark.parametrize("scenario", list(SCENARIOS))
def test_offline_completion_survives_a_schedule_revision_from_another_device(
    frozen_time, setup, scenario
):
    task_fields, revisions = SCENARIOS[scenario]

    character, device_a, device_b, task, key, tapped_at, op, result = run_scenario(
        frozen_time, setup, task_fields, revisions
    )

    # Step 10: the original scheduled instance is recognized.
    assert result["status"] == "applied", result
    completion = TaskCompletion.objects.get(task=task, reopened_at__isnull=True)
    assert completion.completed_at == tapped_at  # original timestamp preserved
    assert completion.schedule.version == 1  # original schedule version
    assert f"{task.id}:{completion.occurrence_key}" == key
    assert TaskCompletion.objects.filter(task=task).count() == 1  # one logical completion
    assert result["rewards"]["kind"] == "grant"
    assert_rewarded_exactly_once(character)

    # Replaying the same operation changes nothing.
    replay = device_a.sync([op])[0]
    assert replay["replayed"] is True
    assert TaskCompletion.objects.filter(task=task).count() == 1
    assert_rewarded_exactly_once(character)

    # Both devices converge on the same task and occurrence state.
    device_a.sync()
    device_b.sync()
    assert device_a.tasks[str(task.id)] == device_b.tasks[str(task.id)]
    assert device_a.view(str(task.id)) == device_b.view(str(task.id))
    assert device_a.view(str(task.id))[key] == ("completed", str(completion.id))


def test_timezone_change_between_tap_and_sync(frozen_time, setup, user):
    character, device_a, device_b = setup
    task_id = create_task_on(device_b, recurrence=DAILY)
    device_a.sync()
    key = occurrence_key(Task.objects.get(pk=task_id), TODAY)
    frozen_time.move_to(NOW - timedelta(hours=1))
    tapped_at = NOW - timedelta(hours=1)
    device_a.queue(
        "occurrence.complete", {"occurrence_key": key, "completed_at": tapped_at.isoformat()}
    )
    frozen_time.move_to(NOW - timedelta(minutes=30))
    user.settings.timezone = "America/Chicago"  # same local date (08:30 Nov 12 there)
    user.settings.save()
    revise_on(device_b, task_id, {"due_time": "08:00"})

    frozen_time.move_to(NOW)
    result = device_a.sync()[0]

    assert result["status"] == "applied"
    completion = TaskCompletion.objects.get(task_id=task_id)
    assert completion.schedule.version == 1
    assert completion.occurrence_key == TODAY.isoformat()  # date keys never shift
    assert_rewarded_exactly_once(character)


def test_two_devices_completing_the_same_instance_record_it_once(frozen_time, setup):
    character, device_a, device_b = setup
    task_id = create_task_on(device_b, recurrence=DAILY)
    device_a.sync()
    key = occurrence_key(Task.objects.get(pk=task_id), TODAY)
    frozen_time.move_to(NOW - timedelta(hours=1))
    for device in (device_a, device_b):
        device.queue(
            "occurrence.complete", {"occurrence_key": key, "completed_at": NOW.isoformat()}
        )

    frozen_time.move_to(NOW)
    first, second = device_a.sync()[0], device_b.sync()[0]

    assert (first["status"], second["status"]) == ("applied", "applied")
    assert first["entity"]["completion_id"] == second["entity"]["completion_id"]
    assert TaskCompletion.objects.filter(task_id=task_id).count() == 1
    assert_rewarded_exactly_once(character)
    device_a.sync()
    assert device_a.view(task_id) == device_b.view(task_id)


def test_reopen_after_revision_that_keeps_the_instance_reverses_once(frozen_time, setup):
    character, device_a, device_b, task, key, *_ = run_scenario(
        frozen_time, setup, {"recurrence": DAILY}, [{"due_time": "18:30"}]
    )

    device_a.queue("occurrence.reopen", {"occurrence_key": key})
    reopened = device_a.sync()[0]
    device_a.sync([device_a.sent[-1]])  # replay the reopen

    assert reopened["status"] == "applied"
    assert reopened["rewards"]["kind"] == "reversal"
    character.refresh_from_db()
    assert (character.total_xp, character.gold) == (0, 0)
    assert RewardGrant.objects.filter(kind=RewardKind.REVERSAL).count() == 1
    assert TaskCompletion.objects.get(task=task).reopened_at is not None  # history kept


def test_reopen_of_an_instance_the_revision_dropped_is_rejected_safely(frozen_time, setup):
    character, device_a, device_b, task, key, *_ = run_scenario(
        frozen_time, setup, {"recurrence": DAILY}, [{"recurrence": MONDAYS}]
    )

    device_a.queue("occurrence.reopen", {"occurrence_key": key})
    rejected = device_a.sync()[0]

    # Documented policy: only what could be completed again under the current schedule
    # can be reopened. The completion and its reward stay intact.
    assert rejected["status"] == "rejected"
    assert rejected["error"]["code"] == "occurrence_cancelled"
    assert TaskCompletion.objects.get(task=task).reopened_at is None
    assert_rewarded_exactly_once(character)
