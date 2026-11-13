from datetime import timedelta

import pytest
from django.db import IntegrityError, transaction
from django.urls import reverse

from apps.tasks.events import task_completed, task_completion_reopened
from apps.tasks.models import CompletionSource, TaskCompletion
from apps.tasks.services import set_task_archived
from tests.conftest import NOW, TODAY
from tests.factories import daily, make_task

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]


def complete_url(occurrence) -> str:
    return reverse("occurrence-complete", args=[occurrence.id])


def reopen_url(occurrence) -> str:
    return reverse("occurrence-reopen", args=[occurrence.id])


@pytest.fixture
def daily_task(user):
    return make_task(user, recurrence=daily(TODAY - timedelta(days=3)))


@pytest.fixture
def today_occurrence(daily_task):
    return daily_task.occurrences.get(scheduled_for=TODAY)


class TestComplete:
    def test_completes_due_today(self, auth_client, today_occurrence):
        response = auth_client.post(complete_url(today_occurrence))

        assert response.status_code == 201
        body = response.json()
        assert body["occurrence"]["state"] == "completed"
        assert body["completion"]["source"] == CompletionSource.ONLINE

    def test_retry_returns_same_completion_without_duplicate(self, auth_client, today_occurrence):
        first = auth_client.post(complete_url(today_occurrence))
        retry = auth_client.post(complete_url(today_occurrence))

        assert retry.status_code == 200
        assert retry.json()["completion"]["id"] == first.json()["completion"]["id"]
        assert TaskCompletion.objects.filter(occurrence=today_occurrence).count() == 1

    def test_future_recurring_occurrence_is_rejected(self, auth_client, daily_task):
        tomorrow = daily_task.occurrences.get(scheduled_for=TODAY + timedelta(days=1))

        response = auth_client.post(complete_url(tomorrow))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "occurrence_upcoming"

    def test_missed_recurring_occurrence_is_rejected(self, user, auth_client, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        frozen_time.move_to(NOW + timedelta(days=2))
        old = task.occurrences.get(scheduled_for=TODAY)

        response = auth_client.post(complete_url(old))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "occurrence_missed"

    def test_latest_overdue_recurring_occurrence_can_be_completed(
        self, user, auth_client, frozen_time
    ):
        # The rule ended, so nothing supersedes the last occurrence: it stays overdue.
        task = make_task(user, recurrence=daily(TODAY, end_date=TODAY))
        frozen_time.move_to(NOW + timedelta(days=3))

        response = auth_client.post(complete_url(task.occurrences.get()))

        assert response.status_code == 201

    def test_one_time_task_can_be_completed_early(self, user, auth_client):
        task = make_task(user, due_date=TODAY + timedelta(days=10))

        response = auth_client.post(complete_url(task.occurrences.get()))

        assert response.status_code == 201

    def test_archived_task_cannot_be_completed(self, auth_client, daily_task, today_occurrence):
        set_task_archived(daily_task, archived=True)

        response = auth_client.post(complete_url(today_occurrence))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "task_archived"

    def test_other_users_occurrence_is_not_found(self, other_client, today_occurrence):
        response = other_client.post(complete_url(today_occurrence))

        assert response.status_code == 404
        assert not TaskCompletion.objects.exists()

    def test_unknown_occurrence_is_not_found(self, auth_client):
        url = reverse("occurrence-complete", args=["00000000-0000-0000-0000-000000000000"])

        assert auth_client.post(url).status_code == 404


class TestCompletedAtValidation:
    def test_offline_completion_from_yesterday_is_judged_as_of_yesterday(
        self, user, auth_client, frozen_time
    ):
        frozen_time.move_to(NOW - timedelta(days=1))
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        frozen_time.move_to(NOW)
        yesterday = task.occurrences.get(scheduled_for=TODAY - timedelta(days=1))
        url = complete_url(yesterday)

        # As of today it is superseded (missed); as of when the user tapped, it was due.
        without_timestamp = auth_client.post(url)
        with_timestamp = auth_client.post(
            url, {"completed_at": (NOW - timedelta(days=1)).isoformat()}
        )

        assert without_timestamp.status_code == 409
        assert with_timestamp.status_code == 201

    def test_rejects_future_timestamp_beyond_clock_skew(self, auth_client, today_occurrence):
        response = auth_client.post(
            complete_url(today_occurrence), {"completed_at": (NOW + timedelta(hours=1)).isoformat()}
        )

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "invalid_completed_at"

    def test_rejects_timestamp_older_than_backdate_limit(self, auth_client, today_occurrence):
        response = auth_client.post(
            complete_url(today_occurrence), {"completed_at": (NOW - timedelta(days=8)).isoformat()}
        )

        assert response.status_code == 400


class TestReopen:
    def test_reopen_then_complete_preserves_history(self, auth_client, today_occurrence):
        auth_client.post(complete_url(today_occurrence))

        reopened = auth_client.post(reopen_url(today_occurrence))
        auth_client.post(complete_url(today_occurrence))

        assert reopened.status_code == 200
        assert reopened.json()["occurrence"]["state"] == "due_today"
        completions = TaskCompletion.objects.filter(occurrence=today_occurrence)
        assert completions.count() == 2
        assert completions.filter(reopened_at__isnull=True).count() == 1

    def test_reopen_open_occurrence_is_a_no_op(self, auth_client, today_occurrence):
        response = auth_client.post(reopen_url(today_occurrence))

        assert response.status_code == 200
        assert response.json()["occurrence"]["state"] == "due_today"

    def test_cannot_reopen_once_missed(self, user, auth_client, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        occurrence = task.occurrences.get(scheduled_for=TODAY)
        auth_client.post(complete_url(occurrence))
        frozen_time.move_to(NOW + timedelta(days=2))

        response = auth_client.post(reopen_url(occurrence))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "occurrence_missed"


class TestEvents:
    def test_completion_and_reopen_publish_events_after_commit(
        self, auth_client, today_occurrence, django_capture_on_commit_callbacks
    ):
        received = []

        def on_completed(sender, event, **kwargs):
            received.append(("completed", event))

        def on_reopened(sender, event, **kwargs):
            received.append(("reopened", event))

        task_completed.connect(on_completed)
        task_completion_reopened.connect(on_reopened)
        try:
            with django_capture_on_commit_callbacks(execute=True):
                auth_client.post(complete_url(today_occurrence))
                auth_client.post(complete_url(today_occurrence))  # retry: no new event
                auth_client.post(reopen_url(today_occurrence))
        finally:
            task_completed.disconnect(on_completed)
            task_completion_reopened.disconnect(on_reopened)

        assert [kind for kind, _ in received] == ["completed", "reopened"]
        completed_event = received[0][1]
        assert completed_event.occurrence_id == today_occurrence.id
        assert completed_event.difficulty == today_occurrence.task.difficulty
        assert received[1][1].completion_id == completed_event.completion_id


class TestConstraints:
    def test_database_rejects_second_active_completion(self, today_occurrence):
        TaskCompletion.objects.create(
            occurrence=today_occurrence, completed_at=NOW, source=CompletionSource.ONLINE
        )

        with pytest.raises(IntegrityError), transaction.atomic():
            TaskCompletion.objects.create(
                occurrence=today_occurrence, completed_at=NOW, source=CompletionSource.ONLINE
            )
