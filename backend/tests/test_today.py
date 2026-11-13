from datetime import timedelta

import pytest
from django.urls import reverse

from apps.tasks.services import set_task_archived
from tests.conftest import NOW, TODAY
from tests.factories import daily, make_task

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


def test_summary_counts_completed(user, auth_client):
    task = make_task(user, title="Due today", due_date=TODAY)
    auth_client.post(reverse("occurrence-complete", args=[task.occurrences.get().id]))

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


def test_today_does_not_create_occurrences(user, auth_client, frozen_time):
    task = make_task(user, recurrence=daily(TODAY))
    count = task.occurrences.count()
    frozen_time.move_to(NOW + timedelta(days=60))

    auth_client.get(TODAY_URL)

    assert task.occurrences.count() == count
