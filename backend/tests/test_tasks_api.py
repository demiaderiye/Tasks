import uuid

import pytest
from django.urls import reverse

from apps.tasks.models import Task, TaskOccurrence
from tests.conftest import TODAY
from tests.factories import TaskCategoryFactory, daily, make_task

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
    def test_one_time_task_gets_single_occurrence(self, auth_client, user):
        response = auth_client.post(
            LIST_URL, {"title": "  Pay rent ", "due_date": "2026-11-15", "priority": 3}
        )

        assert response.status_code == 201
        body = response.json()
        assert body["title"] == "Pay rent"
        assert body["recurrence"] is None
        assert body["timezone"] == "UTC"
        occurrences = TaskOccurrence.objects.filter(task_id=body["id"])
        assert [o.scheduled_for.isoformat() for o in occurrences] == ["2026-11-15"]

    def test_accepts_client_generated_ids(self, auth_client):
        task_id, occurrence_id = uuid.uuid4(), uuid.uuid4()

        response = auth_client.post(
            LIST_URL,
            {"id": str(task_id), "occurrence_id": str(occurrence_id), "title": "Offline"},
        )

        assert response.status_code == 201
        assert response.json()["id"] == str(task_id)
        assert TaskOccurrence.objects.get(pk=occurrence_id).task_id == task_id

    def test_reused_client_id_conflicts_instead_of_overwriting(self, auth_client, other_user):
        foreign = make_task(other_user, title="Theirs")

        response = auth_client.post(LIST_URL, {"id": str(foreign.id), "title": "Mine"})

        assert response.status_code == 409
        foreign.refresh_from_db()
        assert foreign.title == "Theirs"

    def test_weekly_task_materializes_window(self, auth_client):
        response = auth_client.post(LIST_URL, weekly_payload(), format="json")

        assert response.status_code == 201
        dates = list(
            TaskOccurrence.objects.filter(task_id=response.json()["id"]).values_list(
                "scheduled_for", flat=True
            )
        )
        assert dates[0] == TODAY.replace(day=13)  # first Friday on/after Thu 12th
        assert all(d.weekday() in (0, 2, 4) for d in dates)
        assert len(dates) == 13  # Mon/Wed/Fri within 30 days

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
            (weekly_payload(occurrence_id=str(uuid.uuid4())), "occurrence_id"),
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

    def test_moving_one_time_due_date_keeps_occurrence_identity(self, auth_client, user):
        task = make_task(user, due_date=TODAY)
        occurrence = task.occurrences.get()

        auth_client.patch(detail_url(task), {"due_date": "2026-12-01"})

        occurrence.refresh_from_db()
        assert occurrence.scheduled_for.isoformat() == "2026-12-01"
        assert task.occurrences.count() == 1

    def test_cannot_switch_schedule_type(self, auth_client, user):
        task = make_task(user)

        response = auth_client.patch(detail_url(task), weekly_payload(), format="json")

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "schedule_type_immutable"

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
        occurrence = done.occurrences.get()
        auth_client.post(reverse("occurrence-complete", args=[occurrence.id]))

        completed = auth_client.get(LIST_URL, {"status": "completed"}).json()["results"]
        open_tasks = auth_client.get(LIST_URL, {"status": "open"}).json()["results"]

        assert [t["title"] for t in completed] == ["Done"]
        assert sorted(t["title"] for t in open_tasks) == ["Daily", "Pending"]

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
        occurrence = task.occurrences.get()
        complete_url = reverse("occurrence-complete", args=[occurrence.id])
        auth_client.post(complete_url)
        auth_client.post(reverse("occurrence-reopen", args=[occurrence.id]))
        auth_client.post(complete_url)

        response = auth_client.get(detail_url(task, "history"))

        results = response.json()["results"]
        assert response.status_code == 200
        assert len(results) == 2
        assert sum(1 for r in results if r["reopened_at"] is None) == 1

    def test_history_of_foreign_task_is_hidden(self, auth_client, other_user):
        foreign = make_task(other_user)

        assert auth_client.get(detail_url(foreign, "history")).status_code == 404
