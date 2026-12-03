import uuid
from datetime import timedelta

import pytest
from django.urls import reverse

from apps.tasks.models import Task, TaskCompletion, TaskPriority, TaskSchedule
from apps.tasks.scheduling import timeline_for
from tests.conftest import TODAY
from tests.factories import TaskCategoryFactory, daily, make_task, occurrence_key

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

LIST_URL = reverse("task-list")


def detail_url(task: Task, suffix: str = "detail") -> str:
    return reverse(f"task-{suffix}", args=[task.id])


def weekly_payload(**overrides):
    return {
        "title": "Gym",
        "difficulty": 4,
        "recurrence": {
            "frequency": "weekly",
            "weekdays": [0, 2, 4],
            "start_date": TODAY.isoformat(),
        },
        **overrides,
    }


class TestCreate:
    def test_one_time_task_stores_a_schedule_version_not_occurrence_rows(self, auth_client):
        response = auth_client.post(
            LIST_URL, {"title": "  Pay rent ", "due_date": "2026-11-15", "priority": 3}
        )

        assert response.status_code == 201
        body = response.json()
        assert body["title"] == "Pay rent"
        assert body["recurrence"] is None
        assert body["timezone"] == "UTC"
        assert body["due_date"] == "2026-11-15"
        assert body["schedule_version"] == 1
        schedule = TaskSchedule.objects.get(task_id=body["id"])
        assert (schedule.kind, schedule.due_date.isoformat()) == ("one_time", "2026-11-15")

    def test_accepts_client_generated_ids(self, auth_client):
        task_id = uuid.uuid4()

        response = auth_client.post(LIST_URL, {"id": str(task_id), "title": "Offline"})

        assert response.status_code == 201
        assert response.json()["id"] == str(task_id)

    def test_removed_legacy_occurrence_id_has_no_effect(self, auth_client):
        # Pre-virtual clients sent an alias for the one-time occurrence; it is no longer
        # part of the API, so it is ignored like any unknown field.
        payload = {"title": "Offline", "due_date": TODAY.isoformat()}

        response = auth_client.post(LIST_URL, {**payload, "occurrence_id": str(uuid.uuid4())})

        assert response.status_code == 201
        body = response.json()
        assert "occurrence_id" not in body
        schedule = TaskSchedule.objects.get(task_id=body["id"])
        assert (schedule.kind, schedule.due_date) == ("one_time", TODAY)
        assert not TaskCompletion.objects.exists()

    def test_reused_client_id_conflicts_instead_of_overwriting(self, auth_client, other_user):
        foreign = make_task(other_user, title="Theirs")

        response = auth_client.post(LIST_URL, {"id": str(foreign.id), "title": "Mine"})

        assert response.status_code == 409
        foreign.refresh_from_db()
        assert foreign.title == "Theirs"

    def test_weekly_task_generates_virtual_occurrences_without_rows(self, auth_client):
        response = auth_client.post(LIST_URL, weekly_payload(), format="json")

        assert response.status_code == 201
        task = Task.objects.prefetch_related("schedules").get(pk=response.json()["id"])
        dates = [
            instance.scheduled_for
            for instance in timeline_for(task).instances_between(TODAY, TODAY + timedelta(days=30))
        ]
        assert dates[0] == TODAY.replace(day=13)  # first Friday on/after Thu 12th
        assert all(d.weekday() in (0, 2, 4) for d in dates)
        assert len(dates) == 13  # Mon/Wed/Fri within 30 days
        assert TaskSchedule.objects.count() == 1  # computed, never stored

    @pytest.mark.parametrize(
        ("payload", "error_field"),
        [
            ({"title": "   "}, "title"),
            ({"title": "A", "difficulty": 6}, "difficulty"),
            ({"title": "A", "difficulty": 0}, "difficulty"),
            ({"title": "A", "priority": 9}, "priority"),
            (
                weekly_payload(recurrence={"frequency": "weekly", "start_date": "2026-11-12"}),
                "recurrence",
            ),
            (
                weekly_payload(recurrence={"frequency": "monthly", "start_date": "2026-11-12"}),
                "recurrence",
            ),
            (weekly_payload(due_date="2026-11-20"), "due_date"),
        ],
    )
    def test_validation_errors(self, auth_client, payload, error_field):
        response = auth_client.post(LIST_URL, payload, format="json")

        assert response.status_code == 400
        assert error_field in response.json()["error"]["details"]

    def test_cannot_use_another_users_category(self, auth_client, other_user):
        foreign_category = TaskCategoryFactory(user=other_user)

        response = auth_client.post(LIST_URL, {"title": "A", "category": str(foreign_category.id)})

        assert response.status_code == 400
        assert "category" in response.json()["error"]["details"]


class TestUpdate:
    def test_partial_update_keeps_other_fields(self, auth_client, user):
        task = make_task(user, title="Old", difficulty=3)

        response = auth_client.patch(detail_url(task), {"title": "New"})

        assert response.status_code == 200
        task.refresh_from_db()
        assert (task.title, task.difficulty) == ("New", 3)

    def test_moving_a_completed_one_time_task_keeps_it_completed(self, auth_client, user):
        task = make_task(user, due_date=TODAY)
        auth_client.post(reverse("occurrence-complete", args=[occurrence_key(task, TODAY)]))

        auth_client.patch(detail_url(task), {"due_date": "2026-12-01"})
        moved = auth_client.get(
            reverse(
                "occurrence-detail", args=[occurrence_key(task, TODAY.replace(month=12, day=1))]
            )
        )
        retry = auth_client.post(
            reverse(
                "occurrence-complete", args=[occurrence_key(task, TODAY.replace(month=12, day=1))]
            )
        )

        # Still one logical instance: moving the date must not make it completable again.
        assert moved.json()["state"] == "completed"
        assert retry.status_code == 200
        assert TaskCompletion.objects.count() == 1

    def test_switching_to_recurring_keeps_the_task_identity(self, auth_client, user):
        task = make_task(user)

        response = auth_client.patch(detail_url(task), weekly_payload(), format="json")

        assert response.status_code == 200
        assert response.json()["id"] == str(task.id)
        assert response.json()["schedule_version"] == 2
        assert response.json()["recurrence"]["frequency"] == "weekly"

    def test_cannot_update_another_users_task(self, auth_client, other_user):
        foreign = make_task(other_user)

        response = auth_client.patch(detail_url(foreign), {"title": "Hijack"})

        assert response.status_code == 404

    def test_put_and_delete_are_not_allowed(self, auth_client, user):
        task = make_task(user)

        assert auth_client.put(detail_url(task), {"title": "X"}).status_code == 405
        assert auth_client.delete(detail_url(task)).status_code == 405


class TestArchive:
    def test_archive_and_unarchive_are_idempotent(self, auth_client, user):
        task = make_task(user)

        first = auth_client.post(detail_url(task, "archive"))
        second = auth_client.post(detail_url(task, "archive"))
        restored = auth_client.post(detail_url(task, "unarchive"))

        assert first.json()["is_active"] is False
        assert second.status_code == 200
        assert restored.json()["is_active"] is True


class TestListAndFilters:
    def test_filters(self, auth_client, user, other_user):
        work = TaskCategoryFactory(user=user, name="Work")
        report = make_task(user, title="Quarterly report", category=work, priority=4)
        make_task(user, title="Groceries", description="milk and eggs")
        archived = make_task(user, title="Old thing")
        archived.is_active = False
        archived.save()
        make_task(other_user, title="Quarterly report (other)")

        def titles(**params):
            response = auth_client.get(LIST_URL, params)
            assert response.status_code == 200
            return sorted(t["title"] for t in response.json()["results"])

        assert titles() == ["Groceries", "Quarterly report"]
        assert titles(search="EGGS") == ["Groceries"]
        assert titles(category=str(work.id)) == ["Quarterly report"]
        assert titles(priority=4) == [report.title]
        assert titles(status="archived") == ["Old thing"]
        assert titles(status="all") == ["Groceries", "Old thing", "Quarterly report"]

    def test_completed_status_applies_to_one_time_tasks(self, auth_client, user):
        done = make_task(user, title="Done")
        make_task(user, title="Pending")
        make_task(user, title="Daily", recurrence=daily(TODAY))
        auth_client.post(reverse("occurrence-complete", args=[occurrence_key(done)]))

        completed = auth_client.get(LIST_URL, {"status": "completed"}).json()["results"]
        open_tasks = auth_client.get(LIST_URL, {"status": "open"}).json()["results"]

        assert [t["title"] for t in completed] == ["Done"]
        assert sorted(t["title"] for t in open_tasks) == ["Daily", "Pending"]

    def test_list_shows_higher_priority_first_then_newest(self, auth_client, user, frozen_time):
        make_task(user, title="Old urgent", priority=TaskPriority.URGENT)
        frozen_time.shift(timedelta(minutes=1))
        make_task(user, title="Low", priority=TaskPriority.LOW)
        frozen_time.shift(timedelta(minutes=1))
        make_task(user, title="New urgent", priority=TaskPriority.URGENT)

        results = auth_client.get(LIST_URL).json()["results"]

        assert [t["title"] for t in results] == ["New urgent", "Old urgent", "Low"]

    def test_list_is_paginated(self, auth_client, user):
        for index in range(3):
            make_task(user, title=f"T{index}")

        response = auth_client.get(LIST_URL, {"page_size": 2})

        assert response.json()["count"] == 3
        assert len(response.json()["results"]) == 2
        assert response.json()["next"] is not None


class TestHistory:
    def test_history_lists_completions_including_reopened(self, auth_client, user):
        task = make_task(user)
        key = occurrence_key(task)
        complete_url = reverse("occurrence-complete", args=[key])
        auth_client.post(complete_url)
        auth_client.post(reverse("occurrence-reopen", args=[key]))
        auth_client.post(complete_url)

        response = auth_client.get(detail_url(task, "history"))

        results = response.json()["results"]
        assert response.status_code == 200
        assert len(results) == 2
        assert sum(1 for r in results if r["reopened_at"] is None) == 1
        assert {r["occurrence"] for r in results} == {key}
        assert {r["schedule_version"] for r in results} == {1}

    def test_history_of_foreign_task_is_hidden(self, auth_client, other_user):
        foreign = make_task(other_user)

        assert auth_client.get(detail_url(foreign, "history")).status_code == 404


class TestReminders:
    def test_one_time_task_with_repeating_reminder(self, auth_client):
        response = auth_client.post(
            LIST_URL,
            {
                "title": "Call the bank",
                "due_date": "2026-11-15",
                "reminder_time": "09:30",
                "reminder_repeat_interval_minutes": 15,
            },
        )

        assert response.status_code == 201
        body = response.json()
        assert body["reminder_time"] == "09:30:00"
        assert body["reminder_repeat_interval_minutes"] == 15

    def test_recurring_task_reminder_without_repeat(self, auth_client):
        response = auth_client.post(LIST_URL, weekly_payload(reminder_time="07:00"))

        assert response.status_code == 201
        assert response.json()["reminder_repeat_interval_minutes"] is None

    def test_defaults_to_no_reminder(self, auth_client):
        body = auth_client.post(LIST_URL, {"title": "Someday"}).json()

        assert body["reminder_time"] is None
        assert body["reminder_repeat_interval_minutes"] is None

    def test_undated_one_time_task_cannot_have_a_reminder(self, auth_client):
        response = auth_client.post(LIST_URL, {"title": "Someday", "reminder_time": "09:00"})

        assert response.status_code == 400
        assert "reminder_time" in response.json()["error"]["details"]

    def test_repeat_requires_a_reminder_time(self, auth_client):
        response = auth_client.post(
            LIST_URL,
            {"title": "Call", "due_date": "2026-11-15", "reminder_repeat_interval_minutes": 15},
        )

        assert response.status_code == 400
        assert "reminder_repeat_interval_minutes" in response.json()["error"]["details"]

    @pytest.mark.parametrize("minutes", [4, 241, 0])
    def test_repeat_interval_bounds(self, auth_client, minutes):
        response = auth_client.post(
            LIST_URL,
            {
                "title": "Call",
                "due_date": "2026-11-15",
                "reminder_time": "09:00",
                "reminder_repeat_interval_minutes": minutes,
            },
        )

        assert response.status_code == 400

    def test_patch_turns_repeat_off_and_keeps_the_reminder(self, auth_client, user):
        task = make_task(user, due_date=TODAY)
        auth_client.patch(
            detail_url(task),
            {"reminder_time": "18:00", "reminder_repeat_interval_minutes": 30},
        )

        response = auth_client.patch(detail_url(task), {"reminder_repeat_interval_minutes": None})

        assert response.status_code == 200
        task.refresh_from_db()
        assert task.reminder_time is not None
        assert task.reminder_repeat_interval_minutes is None

    def test_clearing_the_due_date_requires_clearing_the_reminder(self, auth_client, user):
        task = make_task(user, due_date=TODAY)
        auth_client.patch(detail_url(task), {"reminder_time": "18:00"})

        rejected = auth_client.patch(detail_url(task), {"due_date": None})
        accepted = auth_client.patch(detail_url(task), {"due_date": None, "reminder_time": None})

        assert rejected.status_code == 400
        assert accepted.status_code == 200

    def test_reminder_edit_does_not_create_a_schedule_version(self, auth_client, user):
        task = make_task(user, recurrence=daily(TODAY))

        auth_client.patch(detail_url(task), {"reminder_time": "08:00"})

        assert task.schedules.count() == 1

    def test_offline_update_carries_reminder_settings(self, auth_client, user):
        task = make_task(user, due_date=TODAY)
        operation = {
            "operation_id": str(uuid.uuid4()),
            "type": "task.update",
            "payload": {
                "id": str(task.id),
                "base_updated_at": task.updated_at.isoformat(),
                "changes": {"reminder_time": "20:00", "reminder_repeat_interval_minutes": 10},
            },
        }

        result = auth_client.post(reverse("sync"), {"operations": [operation]}).json()

        assert result["results"][0]["status"] == "applied"
        assert result["results"][0]["entity"]["reminder_repeat_interval_minutes"] == 10
