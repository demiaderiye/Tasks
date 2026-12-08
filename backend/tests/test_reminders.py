"""Task reminder rules: the API and sync contract (docs/architecture.md §4a).

The server stores and validates the rules; devices schedule the notifications, so there
is no delivery state to test here.
"""

import uuid
from datetime import time, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from apps.tasks import config
from apps.tasks.models import Task, TaskReminder
from tests.conftest import TODAY
from tests.factories import daily, make_task
from tests.test_sync import operation, sync

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

LIST_URL = reverse("task-list")


def detail_url(task: Task) -> str:
    return reverse("task-detail", args=[task.id])


def offset(minutes: int, rule_id: uuid.UUID | None = None) -> dict:
    return {"id": str(rule_id or uuid.uuid4()), "minutes_before": minutes}


def at(clock: str, rule_id: uuid.UUID | None = None) -> dict:
    return {"id": str(rule_id or uuid.uuid4()), "time_of_day": clock}


def timed_payload(**overrides) -> dict:
    return {"title": "Dentist", "due_date": "2026-11-20", "due_time": "14:00", **overrides}


def rules_of(task_id) -> set[tuple]:
    return set(
        TaskReminder.objects.filter(task_id=task_id).values_list(
            "id", "minutes_before", "time_of_day"
        )
    )


def error_details(response) -> dict:
    return response.json()["error"]["details"]


class TestCreate:
    def test_multiple_rules_keep_their_client_ids(self, auth_client):
        hour, early, morning = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()

        response = auth_client.post(
            LIST_URL,
            timed_payload(reminders=[offset(60, hour), offset(1440, early), at("08:00", morning)]),
            format="json",
        )

        assert response.status_code == 201
        # Offsets furthest ahead first, then times of day.
        assert response.json()["reminders"] == [
            {"id": str(early), "minutes_before": 1440, "time_of_day": None},
            {"id": str(hour), "minutes_before": 60, "time_of_day": None},
            {"id": str(morning), "minutes_before": None, "time_of_day": "08:00:00"},
        ]

    def test_ids_are_generated_when_omitted(self, auth_client):
        response = auth_client.post(
            LIST_URL, timed_payload(reminders=[{"minutes_before": 0}]), format="json"
        )

        assert response.status_code == 201
        assert uuid.UUID(response.json()["reminders"][0]["id"])

    def test_tasks_have_no_reminders_by_default(self, auth_client, user):
        existing = make_task(user, due_date=TODAY)

        created = auth_client.post(LIST_URL, timed_payload(), format="json").json()

        assert created["reminders"] == []
        assert auth_client.get(detail_url(existing)).json()["reminders"] == []

    @pytest.mark.parametrize("minutes", config.REMINDER_PRESET_MINUTES_BEFORE)
    def test_every_preset_is_accepted(self, auth_client, minutes):
        response = auth_client.post(
            LIST_URL, timed_payload(reminders=[offset(minutes)]), format="json"
        )

        assert response.status_code == 201

    def test_custom_offset_up_to_the_maximum(self, auth_client):
        response = auth_client.post(
            LIST_URL,
            timed_payload(reminders=[offset(config.REMINDER_MAX_MINUTES_BEFORE), offset(45)]),
            format="json",
        )

        assert response.status_code == 201

    def test_recurring_task_with_due_time(self, auth_client):
        response = auth_client.post(
            LIST_URL,
            {
                "title": "Stand-up",
                "due_time": "09:30",
                "recurrence": {"frequency": "daily", "start_date": TODAY.isoformat()},
                "reminders": [offset(5), at("08:00")],
            },
            format="json",
        )

        assert response.status_code == 201
        assert len(response.json()["reminders"]) == 2

    def test_untimed_dated_task_takes_a_time_of_day(self, auth_client):
        response = auth_client.post(
            LIST_URL,
            {"title": "Bins", "due_date": "2026-11-20", "reminders": [at("07:15:42")]},
            format="json",
        )

        assert response.status_code == 201
        # Minute precision: seconds are dropped.
        assert response.json()["reminders"][0]["time_of_day"] == "07:15:00"


class TestValidation:
    @pytest.mark.parametrize(
        "rule",
        [
            {"minutes_before": -1},
            {"minutes_before": config.REMINDER_MAX_MINUTES_BEFORE + 1},
            {"minutes_before": "soon"},
            {"time_of_day": "25:00"},
            {},
            {"minutes_before": 15, "time_of_day": "08:00"},
            {"minutes_before": None, "time_of_day": None},
        ],
    )
    def test_invalid_rules(self, auth_client, rule):
        response = auth_client.post(LIST_URL, timed_payload(reminders=[rule]), format="json")

        assert response.status_code == 400
        assert "reminders" in error_details(response)

    @pytest.mark.parametrize(
        "rules",
        [
            [offset(15), offset(15)],
            [at("08:00"), at("08:00:30")],  # the same minute
        ],
    )
    def test_duplicate_rules_are_rejected(self, auth_client, rules):
        response = auth_client.post(LIST_URL, timed_payload(reminders=rules), format="json")

        assert response.status_code == 400
        assert "reminders" in error_details(response)

    def test_duplicate_ids_are_rejected(self, auth_client):
        rule_id = uuid.uuid4()

        response = auth_client.post(
            LIST_URL,
            timed_payload(reminders=[offset(5, rule_id), offset(10, rule_id)]),
            format="json",
        )

        assert response.status_code == 400

    def test_at_most_the_configured_number_of_rules(self, auth_client):
        rules = [offset(minutes) for minutes in range(config.MAX_REMINDERS_PER_TASK + 1)]

        response = auth_client.post(LIST_URL, timed_payload(reminders=rules), format="json")

        assert response.status_code == 400

    def test_offsets_need_a_due_time(self, auth_client):
        response = auth_client.post(
            LIST_URL,
            {"title": "Bins", "due_date": "2026-11-20", "reminders": [offset(15)]},
            format="json",
        )

        assert response.status_code == 400
        assert "due time" in str(error_details(response)["reminders"])

    def test_undated_tasks_cannot_have_reminders(self, auth_client):
        response = auth_client.post(
            LIST_URL, {"title": "Someday", "reminders": [at("09:00")]}, format="json"
        )

        assert response.status_code == 400
        assert "due date" in str(error_details(response)["reminders"])


class TestEdit:
    def test_unrelated_edits_keep_the_rules_and_their_ids(self, auth_client, user):
        task_id = auth_client.post(
            LIST_URL, timed_payload(reminders=[offset(30), at("08:00")]), format="json"
        ).json()["id"]
        before = rules_of(task_id)

        response = auth_client.patch(
            reverse("task-detail", args=[task_id]), {"title": "Dentist (moved)"}, format="json"
        )

        assert response.status_code == 200
        assert rules_of(task_id) == before

    def test_sending_the_list_replaces_the_set(self, auth_client):
        kept, dropped = uuid.uuid4(), uuid.uuid4()
        task_id = auth_client.post(
            LIST_URL,
            timed_payload(reminders=[offset(30, kept), offset(60, dropped)]),
            format="json",
        ).json()["id"]

        # Edit one rule's offset (same id), drop one, add one.
        added = uuid.uuid4()
        response = auth_client.patch(
            reverse("task-detail", args=[task_id]),
            {"reminders": [offset(10, kept), at("07:00", added)]},
            format="json",
        )

        assert response.status_code == 200
        assert rules_of(task_id) == {(kept, 10, None), (added, None, time(7))}

    def test_rules_can_swap_offsets_in_one_edit(self, auth_client):
        first, second = uuid.uuid4(), uuid.uuid4()
        task_id = auth_client.post(
            LIST_URL,
            timed_payload(reminders=[offset(5, first), offset(15, second)]),
            format="json",
        ).json()["id"]

        response = auth_client.patch(
            reverse("task-detail", args=[task_id]),
            {"reminders": [offset(15, first), offset(5, second)]},
            format="json",
        )

        assert response.status_code == 200
        assert rules_of(task_id) == {(first, 15, None), (second, 5, None)}

    def test_an_empty_list_removes_every_rule(self, auth_client):
        task_id = auth_client.post(
            LIST_URL, timed_payload(reminders=[offset(30)]), format="json"
        ).json()["id"]

        auth_client.patch(reverse("task-detail", args=[task_id]), {"reminders": []}, format="json")

        assert rules_of(task_id) == set()

    def test_a_rule_edit_moves_updated_at_but_not_the_schedule(
        self, auth_client, user, frozen_time
    ):
        task = make_task(user, recurrence=daily(TODAY), due_time=time(9))
        before = task.updated_at
        frozen_time.shift(timedelta(minutes=1))

        auth_client.patch(detail_url(task), {"reminders": [offset(15)]}, format="json")

        task.refresh_from_db()
        assert task.updated_at > before  # devices receive it, stale edits conflict
        assert task.schedules.count() == 1

    def test_schedule_revision_keeps_the_rules(self, auth_client, user):
        task_id = auth_client.post(
            LIST_URL,
            {
                "title": "Gym",
                "due_time": "18:00",
                "recurrence": {"frequency": "daily", "start_date": TODAY.isoformat()},
                "reminders": [offset(30)],
            },
            format="json",
        ).json()["id"]
        before = rules_of(task_id)

        response = auth_client.patch(
            reverse("task-detail", args=[task_id]),
            {
                "due_time": "19:00",
                "recurrence": {
                    "frequency": "weekly",
                    "weekdays": [0, 3],
                    "start_date": TODAY.isoformat(),
                },
            },
            format="json",
        )

        assert response.status_code == 200
        assert response.json()["schedule_version"] == 2
        # Relative to the due time, so the offset still means the same thing.
        assert rules_of(task_id) == before

    def test_removing_the_due_time_requires_removing_offsets(self, auth_client):
        task_id = auth_client.post(
            LIST_URL, timed_payload(reminders=[offset(30), at("08:00")]), format="json"
        ).json()["id"]
        url = reverse("task-detail", args=[task_id])

        rejected = auth_client.patch(url, {"due_time": None}, format="json")
        accepted = auth_client.patch(
            url, {"due_time": None, "reminders": [at("08:00")]}, format="json"
        )

        assert rejected.status_code == 400
        assert accepted.status_code == 200

    def test_removing_the_due_date_requires_removing_all_rules(self, auth_client):
        task_id = auth_client.post(
            LIST_URL,
            {"title": "Bins", "due_date": "2026-11-20", "reminders": [at("07:00")]},
            format="json",
        ).json()["id"]
        url = reverse("task-detail", args=[task_id])

        rejected = auth_client.patch(url, {"due_date": None}, format="json")
        accepted = auth_client.patch(url, {"due_date": None, "reminders": []}, format="json")

        assert rejected.status_code == 400
        assert accepted.status_code == 200

    def test_archiving_keeps_the_rules(self, auth_client):
        task_id = auth_client.post(
            LIST_URL, timed_payload(reminders=[offset(30)]), format="json"
        ).json()["id"]

        body = auth_client.post(reverse("task-archive", args=[task_id])).json()

        # Definitions survive (unarchiving restores them); devices skip inactive tasks.
        assert body["is_active"] is False
        assert len(body["reminders"]) == 1


class TestOwnership:
    def test_another_users_rule_id_cannot_be_taken_over(self, auth_client, other_client):
        rule_id = uuid.uuid4()
        foreign_id = other_client.post(
            LIST_URL, timed_payload(reminders=[offset(30, rule_id)]), format="json"
        ).json()["id"]

        response = auth_client.post(
            LIST_URL, timed_payload(reminders=[offset(5, rule_id)]), format="json"
        )

        assert response.status_code == 409
        assert rules_of(foreign_id) == {(rule_id, 30, None)}
        assert Task.objects.count() == 1  # the conflicting create rolled back entirely

    def test_rules_of_other_users_tasks_are_invisible(self, auth_client, other_client):
        foreign_id = other_client.post(
            LIST_URL, timed_payload(reminders=[offset(30)]), format="json"
        ).json()["id"]
        url = reverse("task-detail", args=[foreign_id])

        assert auth_client.get(url).status_code == 404
        assert auth_client.patch(url, {"reminders": []}, format="json").status_code == 404
        assert len(rules_of(foreign_id)) == 1
        assert all(task["id"] != foreign_id for task in auth_client.get(LIST_URL).json()["results"])


class TestSync:
    def test_offline_create_with_rules_is_idempotent(self, auth_client):
        task_id, rule_id = uuid.uuid4(), uuid.uuid4()
        batch = [
            operation(
                "task.create",
                {"id": str(task_id), **timed_payload(reminders=[offset(15, rule_id)])},
            )
        ]

        first = sync(auth_client, batch)
        replay = sync(auth_client, batch)

        assert first["results"][0]["status"] == "applied"
        assert first["results"][0]["entity"]["reminders"][0]["id"] == str(rule_id)
        assert replay["results"][0]["replayed"] is True
        assert rules_of(task_id) == {(rule_id, 15, None)}

    def test_offline_update_replaces_rules_and_replays_inertly(self, auth_client, user):
        task = make_task(user, due_date=TODAY, due_time=time(17))
        rule_id = uuid.uuid4()
        update = operation(
            "task.update",
            {
                "id": str(task.id),
                "base_updated_at": task.updated_at.isoformat(),
                "changes": {"reminders": [offset(60, rule_id)]},
            },
        )

        body = sync(auth_client, [update])
        auth_client.patch(detail_url(task), {"reminders": []}, format="json")
        replay = sync(auth_client, [update])

        assert body["results"][0]["status"] == "applied"
        assert replay["results"][0]["replayed"] is True
        assert rules_of(task.id) == set()  # the replay did not re-apply the old edit

    def test_stale_rule_edit_conflicts(self, auth_client, user, frozen_time):
        task = make_task(user, due_date=TODAY, due_time=time(17))
        stale_base = task.updated_at.isoformat()
        frozen_time.shift(timedelta(minutes=1))  # another device edits the rules later
        auth_client.patch(detail_url(task), {"reminders": [offset(30)]}, format="json")

        body = sync(
            auth_client,
            [
                operation(
                    "task.update",
                    {
                        "id": str(task.id),
                        "base_updated_at": stale_base,
                        "changes": {"reminders": [offset(5)]},
                    },
                )
            ],
        )

        result = body["results"][0]
        assert result["status"] == "conflict"
        assert result["entity"]["reminders"][0]["minutes_before"] == 30

    def test_invalid_offline_rules_are_rejected(self, auth_client):
        body = sync(
            auth_client,
            [
                operation(
                    "task.create", {"id": str(uuid.uuid4()), "title": "X", "reminders": [at("9")]}
                )
            ],
        )

        assert body["results"][0]["status"] == "rejected"
        assert Task.objects.count() == 0

    def test_feed_carries_rules_with_each_changed_task(self, auth_client, user):
        task = make_task(user, due_date=TODAY, due_time=time(17))
        cursor = sync(auth_client)["cursor"]

        auth_client.patch(detail_url(task), {"reminders": [offset(30)]}, format="json")
        changes = sync(auth_client, cursor=cursor)["changes"]

        assert [t["id"] for t in changes["tasks"]] == [str(task.id)]
        assert changes["tasks"][0]["reminders"][0]["minutes_before"] == 30


class TestQueries:
    def test_task_list_reads_rules_in_one_query(self, auth_client, user):
        for n in range(2):
            auth_client.post(LIST_URL, timed_payload(reminders=[offset(n)]), format="json")
        with CaptureQueriesContext(connection) as few:
            auth_client.get(LIST_URL)
        for n in range(2, 8):
            auth_client.post(LIST_URL, timed_payload(reminders=[offset(n)]), format="json")

        with CaptureQueriesContext(connection) as many:
            body = auth_client.get(LIST_URL).json()

        assert len(body["results"]) == 8
        assert len(many.captured_queries) == len(few.captured_queries)
