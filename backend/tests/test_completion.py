from datetime import timedelta

import pytest
from django.db import IntegrityError, transaction
from django.urls import reverse

from apps.tasks.completion import CompletionRequest, complete_occurrence, reopen_occurrence
from apps.tasks.events import task_completed, task_completion_reopened
from apps.tasks.models import CompletionSource, TaskCompletion
from apps.tasks.services import set_task_archived
from tests.conftest import NOW, TODAY
from tests.factories import daily, make_task, occurrence_of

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
    return occurrence_of(daily_task, TODAY)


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
        assert (
            TaskCompletion.objects.filter(
                task=today_occurrence.task, occurrence_key=today_occurrence.instance
            ).count()
            == 1
        )

    def test_future_recurring_occurrence_is_rejected(self, auth_client, daily_task):
        tomorrow = occurrence_of(daily_task, TODAY + timedelta(days=1))

        response = auth_client.post(complete_url(tomorrow))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "occurrence_upcoming"

    def test_missed_recurring_occurrence_is_rejected(self, user, auth_client, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        frozen_time.move_to(NOW + timedelta(days=2))
        old = occurrence_of(task, TODAY)

        response = auth_client.post(complete_url(old))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "occurrence_missed"

    def test_latest_overdue_recurring_occurrence_can_be_completed(
        self, user, auth_client, frozen_time
    ):
        # The rule ended, so nothing supersedes the last occurrence: it stays overdue.
        task = make_task(user, recurrence=daily(TODAY, end_date=TODAY))
        frozen_time.move_to(NOW + timedelta(days=3))

        response = auth_client.post(complete_url(occurrence_of(task, TODAY)))

        assert response.status_code == 201

    def test_one_time_task_can_be_completed_early(self, user, auth_client):
        task = make_task(user, due_date=TODAY + timedelta(days=10))

        response = auth_client.post(complete_url(occurrence_of(task)))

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


class TestOccurrenceKeys:
    @pytest.mark.parametrize(
        "raw", ["not-a-key", "00000000-0000-0000-0000-000000000000:2026-13-40"]
    )
    def test_malformed_or_unknown_keys_are_not_found(self, auth_client, raw):
        response = auth_client.post(f"/api/v1/occurrences/{raw}/complete/")

        assert response.status_code == 404

    def test_date_the_schedule_does_not_generate_is_rejected(self, user, auth_client):
        task = make_task(user, recurrence=daily(TODAY, interval=2))

        response = auth_client.post(complete_url(occurrence_of(task, TODAY + timedelta(days=1))))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "occurrence_cancelled"
        assert not TaskCompletion.objects.exists()

    def test_another_users_key_is_not_found(self, other_client, today_occurrence):
        response = other_client.get(reverse("occurrence-detail", args=[today_occurrence.id]))

        assert response.status_code == 404


class TestCompletedAtValidation:
    def test_offline_completion_from_yesterday_is_judged_as_of_yesterday(
        self, user, auth_client, frozen_time
    ):
        frozen_time.move_to(NOW - timedelta(days=1))
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        frozen_time.move_to(NOW)
        yesterday = occurrence_of(task, TODAY - timedelta(days=1))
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
        completions = TaskCompletion.objects.filter(
            task=today_occurrence.task, occurrence_key=today_occurrence.instance
        )
        assert completions.count() == 2
        assert completions.filter(reopened_at__isnull=True).count() == 1

    def test_reopen_open_occurrence_is_a_no_op(self, auth_client, today_occurrence):
        response = auth_client.post(reopen_url(today_occurrence))

        assert response.status_code == 200
        assert response.json()["occurrence"]["state"] == "due_today"

    def test_cannot_reopen_once_missed(self, user, auth_client, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        occurrence = occurrence_of(task, TODAY)
        auth_client.post(complete_url(occurrence))
        frozen_time.move_to(NOW + timedelta(days=2))

        response = auth_client.post(reopen_url(occurrence))

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "occurrence_missed"


@pytest.fixture
def received_events():
    """Events in dispatch order as ``(kind, event)`` pairs."""
    received = []

    def on_completed(sender, event, **kwargs):
        received.append(("completed", event))

    def on_reopened(sender, event, **kwargs):
        received.append(("reopened", event))

    task_completed.connect(on_completed)
    task_completion_reopened.connect(on_reopened)
    yield received
    task_completed.disconnect(on_completed)
    task_completion_reopened.disconnect(on_reopened)


class TestCompletionEventContract:
    """The relationship the reward ledger relies on (see apps/tasks/events.py)."""

    def test_each_cycle_has_its_own_completion_and_one_event_per_transition(
        self, user, today_occurrence, received_events
    ):
        first = complete_occurrence(user, CompletionRequest(today_occurrence.id))
        complete_occurrence(user, CompletionRequest(today_occurrence.id))  # retry: no event
        reopen = reopen_occurrence(user, today_occurrence.id)
        reopen_occurrence(user, today_occurrence.id)  # already open: no event
        second = complete_occurrence(user, CompletionRequest(today_occurrence.id))

        assert [kind for kind, _ in received_events] == ["completed", "reopened", "completed"]
        first_id = first.completion.id
        assert received_events[0][1].completion_id == first_id
        assert received_events[1][1].completion_id == first_id
        assert reopen.completion is not None
        assert reopen.completion.id == first_id
        # Re-completing creates a new row instead of reactivating the reopened one.
        assert second.completion.id != first_id
        assert received_events[2][1].completion_id == second.completion.id
        first_row = TaskCompletion.objects.get(pk=first_id)
        assert first_row.reopened_at is not None

    def test_event_carries_the_reward_inputs(self, user, today_occurrence, received_events):
        complete_occurrence(user, CompletionRequest(today_occurrence.id))

        event = received_events[0][1]
        task = today_occurrence.task
        assert event.occurrence_key == today_occurrence.id
        assert event.task_id == task.id
        assert event.user_id == user.id
        assert event.difficulty == task.difficulty
        assert event.category_id == task.category_id
        assert event.completed_at == NOW

    def test_reopening_an_open_occurrence_reports_no_completion(self, user, today_occurrence):
        result = reopen_occurrence(user, today_occurrence.id)

        assert result.completion is None

    def test_events_are_dispatched_inside_the_completion_transaction(self, user, today_occurrence):
        # A failing receiver must undo the completion, so a consumer such as the reward
        # ledger can never miss a completion that was committed.
        def failing_receiver(sender, event, **kwargs):
            raise RuntimeError("consumer failed")

        task_completed.connect(failing_receiver)
        try:
            with pytest.raises(RuntimeError):
                complete_occurrence(user, CompletionRequest(today_occurrence.id))
        finally:
            task_completed.disconnect(failing_receiver)

        assert not TaskCompletion.objects.exists()

    def test_failing_reopen_receiver_keeps_the_completion_active(self, user, today_occurrence):
        completion = complete_occurrence(user, CompletionRequest(today_occurrence.id)).completion

        def failing_receiver(sender, event, **kwargs):
            raise RuntimeError("consumer failed")

        task_completion_reopened.connect(failing_receiver)
        try:
            with pytest.raises(RuntimeError):
                reopen_occurrence(user, today_occurrence.id)
        finally:
            task_completion_reopened.disconnect(failing_receiver)

        completion.refresh_from_db()
        assert completion.reopened_at is None


class TestConstraints:
    def test_database_rejects_second_active_completion(self, today_occurrence):
        fields = {
            "task": today_occurrence.task,
            "schedule": today_occurrence.task.schedules.get(),
            "occurrence_key": today_occurrence.instance,
            "scheduled_for": TODAY,
            "completed_at": NOW,
            "source": CompletionSource.ONLINE,
        }
        TaskCompletion.objects.create(**fields)

        with pytest.raises(IntegrityError), transaction.atomic():
            TaskCompletion.objects.create(**fields)
