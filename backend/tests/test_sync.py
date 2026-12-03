import uuid
from datetime import date, timedelta

import pytest
from django.urls import reverse

from apps.sync.models import SyncOperation
from apps.tasks.models import CompletionSource, Task, TaskCompletion
from tests.conftest import NOW, TODAY
from tests.factories import TaskCategoryFactory, daily, make_task, occurrence_of

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

SYNC_URL = reverse("sync")


def operation(op_type: str, payload: dict, operation_id: uuid.UUID | None = None) -> dict:
    return {"operation_id": str(operation_id or uuid.uuid4()), "type": op_type, "payload": payload}


def sync(client, operations=(), cursor=None):
    response = client.post(
        SYNC_URL, {"operations": list(operations), "cursor": cursor}, format="json"
    )
    assert response.status_code == 200, response.content
    return response.json()


class TestOperations:
    @pytest.mark.parametrize("due_date", [TODAY.isoformat(), None])
    def test_offline_create_and_complete_by_derived_key(self, auth_client, user, due_date):
        # What the app queues offline: it derives the new one-time task's occurrence key
        # itself ("<task id>:<date>" or "<task id>:undated:1"), before any sync.
        task_id = uuid.uuid4()
        key = f"{task_id}:{due_date or 'undated:1'}"
        batch = [
            operation(
                "task.create", {"id": str(task_id), "title": "Offline", "due_date": due_date}
            ),
            operation(
                "occurrence.complete", {"occurrence_key": key, "completed_at": NOW.isoformat()}
            ),
        ]

        body = sync(auth_client, batch)
        replay = sync(auth_client, batch)

        assert [r["status"] for r in body["results"]] == ["applied", "applied"]
        assert body["results"][1]["entity"]["id"] == key
        assert body["results"][1]["entity"]["state"] == "completed"
        assert all(r["replayed"] for r in replay["results"])
        completion = TaskCompletion.objects.get(task_id=task_id)
        assert completion.source == CompletionSource.OFFLINE_SYNC
        assert Task.objects.get(pk=task_id).user == user

    def test_legacy_occurrence_reference_is_rejected(self, auth_client, user):
        task = make_task(user, recurrence=daily(TODAY))
        current_key = occurrence_of(task, TODAY).id

        body = sync(
            auth_client,
            [
                # The removed alias field, even carrying a current key, is not accepted.
                operation("occurrence.complete", {"occurrence_id": current_key}),
                # A bare pre-virtual occurrence UUID in the current field.
                operation("occurrence.complete", {"occurrence_key": str(uuid.uuid4())}),
                operation("occurrence.reopen", {"occurrence_key": "not-a-key"}),
            ],
        )

        assert [r["status"] for r in body["results"]] == ["rejected"] * 3
        assert [r["error"]["code"] for r in body["results"]] == [
            "validation_error",
            "invalid_occurrence_key",
            "invalid_occurrence_key",
        ]
        assert "occurrence_key" in body["results"][0]["error"]["details"]
        assert not TaskCompletion.objects.exists()

    def test_replayed_operation_is_not_applied_twice(self, auth_client, user):
        create = operation("task.create", {"title": "Once"})

        first = sync(auth_client, [create])
        replay = sync(auth_client, [create])

        assert Task.objects.filter(user=user, title="Once").count() == 1
        assert replay["results"][0]["replayed"] is True
        assert replay["results"][0]["entity"]["id"] == first["results"][0]["entity"]["id"]

    def test_rejected_operation_is_recorded_and_replayed_consistently(self, auth_client):
        bad = operation("task.create", {"title": ""})

        first = sync(auth_client, [bad])
        replay = sync(auth_client, [bad])

        assert first["results"][0]["status"] == "rejected"
        assert first["results"][0]["error"]["code"] == "validation_error"
        assert replay["results"][0]["status"] == "rejected"
        assert SyncOperation.objects.count() == 1

    def test_one_failure_does_not_block_the_batch(self, auth_client):
        body = sync(
            auth_client,
            [
                operation(
                    "task.update",
                    {"id": str(uuid.uuid4()), "base_updated_at": NOW.isoformat(), "changes": {}},
                ),
                operation("task.create", {"title": "Still applied"}),
            ],
        )

        assert [r["status"] for r in body["results"]] == ["rejected", "applied"]
        assert body["results"][0]["error"]["code"] == "not_found"

    def test_stale_update_conflicts_and_returns_server_copy(self, auth_client, user, frozen_time):
        task = make_task(user, title="Original")
        base = task.updated_at
        frozen_time.shift(timedelta(minutes=1))
        auth_client.patch(reverse("task-detail", args=[task.id]), {"title": "Edited online"})

        body = sync(
            auth_client,
            [
                operation(
                    "task.update",
                    {
                        "id": str(task.id),
                        "base_updated_at": base.isoformat(),
                        "changes": {"title": "Edited offline"},
                    },
                )
            ],
        )

        result = body["results"][0]
        assert result["status"] == "conflict"
        assert result["error"]["code"] == "stale_update"
        assert result["entity"]["title"] == "Edited online"
        task.refresh_from_db()
        assert task.title == "Edited online"

    def test_fresh_update_is_applied(self, auth_client, user):
        task = make_task(user, title="Original")

        body = sync(
            auth_client,
            [
                operation(
                    "task.update",
                    {
                        "id": str(task.id),
                        "base_updated_at": task.updated_at.isoformat(),
                        "changes": {"title": "Edited offline", "difficulty": 5},
                    },
                )
            ],
        )

        assert body["results"][0]["status"] == "applied"
        task.refresh_from_db()
        assert (task.title, task.difficulty) == ("Edited offline", 5)

    def test_archive_travels_inside_update(self, auth_client, user):
        task = make_task(user, title="Old")

        body = sync(
            auth_client,
            [
                operation(
                    "task.update",
                    {
                        "id": str(task.id),
                        "base_updated_at": task.updated_at.isoformat(),
                        "changes": {"title": "Renamed", "is_active": False},
                    },
                )
            ],
        )

        assert body["results"][0]["status"] == "applied"
        task.refresh_from_db()
        assert (task.title, task.is_active) == ("Renamed", False)

    def test_task_created_and_archived_offline(self, auth_client, user):
        body = sync(auth_client, [operation("task.create", {"title": "Gone", "is_active": False})])

        assert body["results"][0]["entity"]["is_active"] is False

    def test_completing_already_completed_occurrence_is_applied_no_op(self, auth_client, user):
        occurrence = occurrence_of(make_task(user))
        complete = {"occurrence_key": occurrence.id}

        body = sync(
            auth_client,
            [
                operation("occurrence.complete", complete),
                operation("occurrence.complete", complete),
            ],
        )

        assert [r["status"] for r in body["results"]] == ["applied", "applied"]
        assert (
            TaskCompletion.objects.filter(
                task=occurrence.task, occurrence_key=occurrence.instance
            ).count()
            == 1
        )

    def test_business_rule_violation_is_rejected_with_code(self, auth_client, user):
        task = make_task(user, recurrence=daily(TODAY))
        tomorrow = occurrence_of(task, TODAY + timedelta(days=1))

        body = sync(
            auth_client, [operation("occurrence.complete", {"occurrence_key": tomorrow.id})]
        )

        assert body["results"][0]["status"] == "rejected"
        assert body["results"][0]["error"]["code"] == "occurrence_upcoming"

    def test_cannot_touch_other_users_data(self, auth_client, other_user):
        foreign = make_task(other_user)
        foreign_occurrence = occurrence_of(foreign)

        body = sync(
            auth_client,
            [
                operation(
                    "task.update",
                    {
                        "id": str(foreign.id),
                        "base_updated_at": foreign.updated_at.isoformat(),
                        "changes": {"is_active": False},
                    },
                ),
                operation("occurrence.complete", {"occurrence_key": foreign_occurrence.id}),
                operation("task.create", {"id": str(foreign.id), "title": "Hijack"}),
            ],
        )

        assert [r["status"] for r in body["results"]] == ["rejected"] * 3
        foreign.refresh_from_db()
        assert foreign.is_active is True
        assert foreign.title != "Hijack"
        assert not TaskCompletion.objects.exists()

    def test_operation_ids_are_scoped_per_user(self, auth_client, other_client):
        shared_id = uuid.uuid4()

        mine = sync(auth_client, [operation("task.create", {"title": "Mine"}, shared_id)])
        theirs = sync(other_client, [operation("task.create", {"title": "Theirs"}, shared_id)])

        assert mine["results"][0]["status"] == "applied"
        assert theirs["results"][0]["status"] == "applied"
        assert theirs["results"][0]["replayed"] is False

    def test_rejects_unknown_operation_type(self, auth_client):
        response = auth_client.post(
            SYNC_URL, {"operations": [operation("task.explode", {})]}, format="json"
        )

        assert response.status_code == 400


class TestChangeFeed:
    def test_initial_sync_returns_everything_owned(self, auth_client, user, other_user):
        TaskCategoryFactory(user=user, name="Work")
        make_task(user, title="Mine", recurrence=daily(TODAY))
        make_task(other_user, title="Theirs")

        body = sync(auth_client)

        changes = body["changes"]
        assert [c["name"] for c in changes["categories"]] == ["Work"]
        assert [t["title"] for t in changes["tasks"]] == ["Mine"]
        assert len(changes["occurrences"]) == 31
        assert body["cursor"]

    def test_incremental_sync_returns_only_changes(self, auth_client, user, frozen_time):
        unchanged = make_task(user, title="Unchanged")
        frozen_time.shift(timedelta(minutes=5))
        cursor = sync(auth_client)["cursor"]
        frozen_time.shift(timedelta(minutes=5))
        changed = make_task(user, title="New")

        body = sync(auth_client, cursor=cursor)

        titles = [t["title"] for t in body["changes"]["tasks"]]
        assert titles == [changed.title]
        assert unchanged.title not in titles

    def test_completion_marks_occurrence_as_changed(self, auth_client, user, frozen_time):
        occurrence = occurrence_of(make_task(user))
        cursor = sync(auth_client)["cursor"]
        frozen_time.shift(timedelta(minutes=5))
        auth_client.post(reverse("occurrence-complete", args=[occurrence.id]))

        body = sync(auth_client, cursor=cursor)

        assert [o["id"] for o in body["changes"]["occurrences"]] == [str(occurrence.id)]
        assert body["changes"]["occurrences"][0]["state"] == "completed"

    def test_window_follows_today_without_materializing(self, auth_client, user, frozen_time):
        make_task(user, recurrence=daily(TODAY))
        frozen_time.move_to(NOW + timedelta(days=10))

        body = sync(auth_client)

        latest = max(o["scheduled_for"] for o in body["changes"]["occurrences"])
        assert latest == (TODAY + timedelta(days=40)).isoformat()

    def test_old_recurring_occurrences_are_outside_lookback(self, auth_client, user, frozen_time):
        make_task(user, recurrence=daily(TODAY))
        frozen_time.move_to(NOW + timedelta(days=60))

        body = sync(auth_client)

        earliest = min(o["scheduled_for"] for o in body["changes"]["occurrences"])
        assert earliest == (TODAY + timedelta(days=30)).isoformat()

    def test_old_one_time_occurrence_is_still_sent(self, auth_client, user, frozen_time):
        make_task(user, title="Ancient", due_date=TODAY)
        frozen_time.move_to(NOW + timedelta(days=200))

        body = sync(auth_client)

        assert [o["scheduled_for"] for o in body["changes"]["occurrences"]] == [TODAY.isoformat()]

    def test_quiet_incremental_sync_sends_no_occurrences(self, auth_client, user, frozen_time):
        make_task(user, recurrence=daily(TODAY))
        frozen_time.shift(timedelta(minutes=5))  # outside the cursor overlap
        cursor = sync(auth_client)["cursor"]
        frozen_time.shift(timedelta(minutes=5))

        changes = sync(auth_client, cursor=cursor)["changes"]

        assert changes["occurrences"] == []
        assert changes["replaced_occurrence_tasks"] == []

    def test_dates_entering_the_window_are_delivered(self, auth_client, user, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        frozen_time.shift(timedelta(minutes=5))  # outside the cursor overlap
        cursor = sync(auth_client)["cursor"]
        frozen_time.shift(timedelta(days=2))

        changes = sync(auth_client, cursor=cursor)["changes"]

        assert sorted(o["scheduled_for"] for o in changes["occurrences"]) == [
            (TODAY + timedelta(days=31)).isoformat(),
            (TODAY + timedelta(days=32)).isoformat(),
        ]
        assert str(task.id) not in changes["replaced_occurrence_tasks"]

    def test_schedule_change_replaces_the_tasks_occurrences(self, auth_client, user, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        frozen_time.shift(timedelta(minutes=5))  # outside the cursor overlap
        cursor = sync(auth_client)["cursor"]
        frozen_time.shift(timedelta(minutes=5))
        auth_client.patch(
            reverse("task-detail", args=[task.id]),
            {"recurrence": {"frequency": "weekly", "weekdays": [0], "start_date": "2026-11-12"}},
            format="json",
        )

        changes = sync(auth_client, cursor=cursor)["changes"]

        assert changes["replaced_occurrence_tasks"] == [str(task.id)]
        future = [o for o in changes["occurrences"] if o["scheduled_for"] > TODAY.isoformat()]
        assert {date.fromisoformat(o["scheduled_for"]).weekday() for o in future} == {0}
        assert {o["schedule_version"] for o in future} == {2}
