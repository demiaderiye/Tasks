from datetime import time, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from apps.tasks.models import TaskCompletion, TaskPriority, TaskSchedule
from apps.tasks.services import set_task_archived
from tests.conftest import NOW, TODAY
from tests.factories import daily, make_task, occurrence_of

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

TODAY_URL = reverse("occurrence-today")


def titles(entries) -> list[str]:
    return sorted(entry["task"]["title"] for entry in entries)


def test_today_lists_due_overdue_and_summary(user, auth_client, other_user, frozen_time):
    frozen_time.move_to(NOW - timedelta(days=2))
    make_task(user, title="Daily", recurrence=daily(TODAY - timedelta(days=2)))
    make_task(user, title="Late bill", due_date=TODAY - timedelta(days=2))
    frozen_time.move_to(NOW)
    make_task(user, title="Due today", due_date=TODAY)
    make_task(user, title="Next week", due_date=TODAY + timedelta(days=7))
    make_task(user, title="Someday")
    make_task(other_user, title="Not mine", due_date=TODAY)
    archived = make_task(user, title="Archived", due_date=TODAY)
    set_task_archived(archived, archived=True)

    response = auth_client.get(TODAY_URL)

    body = response.json()
    assert response.status_code == 200
    assert body["date"] == TODAY.isoformat()
    assert titles(body["due_today"]) == ["Daily", "Due today"]
    # Daily's earlier occurrences are missed (superseded), not overdue.
    assert titles(body["overdue"]) == ["Late bill"]
    assert body["summary"] == {"scheduled": 2, "completed": 0, "overdue": 1}


def in_order(entries) -> list[str]:
    return [entry["task"]["title"] for entry in entries]


class TestOrder:
    """Higher priority first, then due time (untimed last), title and occurrence key; the
    app sorts its local lists the same way (taskRepository OCCURRENCE_ORDER)."""

    def test_higher_priority_comes_first_whatever_the_due_time(self, user, auth_client):
        make_task(
            user, title="Low early", due_date=TODAY, due_time=time(7), priority=TaskPriority.LOW
        )
        make_task(user, title="Urgent untimed", due_date=TODAY, priority=TaskPriority.URGENT)
        make_task(
            user, title="High late", due_date=TODAY, due_time=time(18), priority=TaskPriority.HIGH
        )
        make_task(
            user, title="High early", due_date=TODAY, due_time=time(9), priority=TaskPriority.HIGH
        )
        make_task(user, title="Medium B", due_date=TODAY, priority=TaskPriority.MEDIUM)
        make_task(user, title="Medium A", due_date=TODAY, priority=TaskPriority.MEDIUM)

        body = auth_client.get(TODAY_URL).json()

        assert in_order(body["due_today"]) == [
            "Urgent untimed",
            "High early",
            "High late",
            "Medium A",
            "Medium B",
            "Low early",
        ]

    def test_identical_tasks_keep_a_stable_order(self, user, auth_client):
        tasks = [make_task(user, title="Same", due_date=TODAY) for _ in range(4)]
        expected = sorted(f"{task.id}:{TODAY.isoformat()}" for task in tasks)

        first = auth_client.get(TODAY_URL).json()["due_today"]
        second = auth_client.get(TODAY_URL).json()["due_today"]

        assert [entry["id"] for entry in first] == expected
        assert [entry["id"] for entry in second] == expected

    def test_overdue_is_by_date_then_priority(self, user, auth_client, frozen_time):
        frozen_time.move_to(NOW - timedelta(days=3))
        make_task(
            user, title="Older low", due_date=TODAY - timedelta(days=3), priority=TaskPriority.LOW
        )
        make_task(
            user, title="Old low", due_date=TODAY - timedelta(days=1), priority=TaskPriority.LOW
        )
        make_task(
            user,
            title="Old urgent",
            due_date=TODAY - timedelta(days=1),
            priority=TaskPriority.URGENT,
        )
        frozen_time.move_to(NOW)

        body = auth_client.get(TODAY_URL).json()

        assert in_order(body["overdue"]) == ["Older low", "Old urgent", "Old low"]

    def test_other_users_tasks_never_take_a_place(self, user, auth_client, other_user):
        make_task(other_user, title="Not mine", due_date=TODAY, priority=TaskPriority.URGENT)
        make_task(user, title="Mine", due_date=TODAY, priority=TaskPriority.LOW)

        assert in_order(auth_client.get(TODAY_URL).json()["due_today"]) == ["Mine"]


def test_summary_counts_completed(user, auth_client):
    task = make_task(user, title="Due today", due_date=TODAY)
    auth_client.post(reverse("occurrence-complete", args=[occurrence_of(task).id]))

    body = auth_client.get(TODAY_URL).json()

    assert body["summary"]["completed"] == 1
    assert body["due_today"][0]["state"] == "completed"


def test_today_uses_users_timezone(user, auth_client):
    # At 15:00 UTC on Nov 12 it is already Nov 13 in Kiritimati (UTC+14).
    user.settings.timezone = "Pacific/Kiritimati"
    user.settings.save()
    make_task(user, title="Tomorrow in UTC", due_date=TODAY + timedelta(days=1))

    body = auth_client.get(TODAY_URL).json()

    assert body["date"] == (TODAY + timedelta(days=1)).isoformat()
    assert titles(body["due_today"]) == ["Tomorrow in UTC"]


def test_today_writes_nothing_and_needs_no_window_extension(
    user, auth_client, frozen_time, django_assert_max_num_queries
):
    make_task(user, title="Daily", recurrence=daily(TODAY))
    frozen_time.move_to(NOW + timedelta(days=60))

    with django_assert_max_num_queries(12):
        body = auth_client.get(TODAY_URL).json()

    assert titles(body["due_today"]) == ["Daily"]  # 60 days later, nothing materialized
    assert not TaskCompletion.objects.exists()
    assert TaskSchedule.objects.count() == 1


def test_query_count_does_not_grow_with_task_count(user, auth_client, django_assert_num_queries):
    for index in range(3):
        make_task(user, title=f"Daily {index}", recurrence=daily(TODAY))
    with CaptureQueriesContext(connection) as few:
        auth_client.get(TODAY_URL)
    for index in range(20):
        make_task(user, title=f"More {index}", recurrence=daily(TODAY))

    with django_assert_num_queries(len(few.captured_queries)):
        auth_client.get(TODAY_URL)
