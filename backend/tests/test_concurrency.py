"""Concurrent completions on separate database connections.

Each test completes inside an open transaction in the main thread (holding its locks),
starts a competing completion in a second thread (its own connection), confirms it is
blocked, then commits. Without the locks the competitor would read stale state and create
a second completion, or race to insert the same streak record.
"""

import threading
from collections.abc import Callable
from datetime import timedelta

import pytest
from django.db import connection, transaction

from apps.tasks.completion import CompletionRequest, complete_occurrence
from apps.tasks.models import StreakKind, StreakRecord, TaskCompletion
from tests.conftest import NOW, TODAY
from tests.factories import daily, make_task, occurrence_key, occurrence_of

pytestmark = [pytest.mark.django_db(transaction=True), pytest.mark.usefixtures("frozen_time")]

BLOCKED_CHECK_SECONDS = 0.5
JOIN_TIMEOUT_SECONDS = 10


class Competitor:
    """Runs ``action`` in a thread with its own DB connection and records the outcome."""

    def __init__(self, action: Callable[[], object]) -> None:
        self.result: object = None
        self.error: BaseException | None = None
        self._thread = threading.Thread(target=self._run, args=(action,))

    def _run(self, action: Callable[[], object]) -> None:
        try:
            self.result = action()
        except Exception as exc:  # noqa: BLE001 - recorded for the test to assert on
            self.error = exc
        finally:
            connection.close()

    def start_and_confirm_blocked(self) -> None:
        self._thread.start()
        self._thread.join(BLOCKED_CHECK_SECONDS)
        assert self._thread.is_alive(), (
            f"competitor should be waiting on a row lock: {self.error!r}"
        )

    def finish(self) -> None:
        self._thread.join(JOIN_TIMEOUT_SECONDS)
        assert not self._thread.is_alive()


def test_concurrent_requests_for_one_occurrence_create_one_completion(user):
    task = make_task(user, due_date=TODAY)
    occurrence = occurrence_of(task)
    competitor = Competitor(lambda: complete_occurrence(user, CompletionRequest(occurrence.id)))

    with transaction.atomic():
        first = complete_occurrence(user, CompletionRequest(occurrence.id))
        competitor.start_and_confirm_blocked()  # waits on the task lock
    competitor.finish()

    assert competitor.error is None
    assert TaskCompletion.objects.count() == 1
    assert competitor.result.completion.id == first.completion.id
    assert competitor.result.created is False


def test_concurrent_completions_of_different_tasks_share_one_daily_record(user, frozen_time):
    # Yesterday was perfect (only the first task existed), so each completion below sees a
    # daily streak of 1 and wants to insert the user's first daily record. Different tasks
    # take different task locks; the user lock is what keeps the inserts from racing.
    frozen_time.move_to(NOW - timedelta(days=1))
    first_task = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
    complete_occurrence(user, CompletionRequest(occurrence_key(first_task, TODAY - timedelta(1))))
    frozen_time.move_to(NOW)
    second_task = make_task(user, recurrence=daily(TODAY))
    StreakRecord.objects.all().delete()  # as before the first record was ever written
    competitor = Competitor(
        lambda: complete_occurrence(user, CompletionRequest(occurrence_key(second_task, TODAY)))
    )

    with transaction.atomic():
        complete_occurrence(user, CompletionRequest(occurrence_key(first_task, TODAY)))
        competitor.start_and_confirm_blocked()  # waits on the user lock
    competitor.finish()

    assert competitor.error is None
    assert TaskCompletion.objects.count() == 3  # yesterday's and today's two
    daily_records = StreakRecord.objects.filter(user=user, kind=StreakKind.DAILY)
    assert [record.longest for record in daily_records] == [2]  # yesterday and today
    assert StreakRecord.objects.filter(user=user, kind=StreakKind.TASK).count() == 2
