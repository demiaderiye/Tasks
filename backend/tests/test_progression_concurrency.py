"""Concurrent requests on separate database connections.

Each test holds the character row lock in the main thread, starts a competing request in
a second thread (its own connection), confirms it is blocked, then commits. Without the
lock the competitor would read the uncommitted-over state and double-spend or double-grant.
"""

import threading
import uuid
from collections.abc import Callable
from datetime import timedelta

import pytest
from django.db import connection, transaction

from apps.progression import ledger
from apps.progression.catalog import Attribute
from apps.progression.chests import ChestPurchase, open_chest
from apps.progression.config import RULESET_V2
from apps.progression.exceptions import InsufficientAttributePointsError, InsufficientGoldError
from apps.progression.models import Character, ChestOpening, RewardGrant
from apps.progression.services import allocate_attribute_points
from apps.tasks.completion import CompletionRequest, complete_occurrence
from apps.tasks.events import TaskCompletedEvent
from tests.conftest import TODAY
from tests.factories import daily, make_character, make_task, occurrence_of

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
            f"competitor should be waiting on the row lock: {self.error!r}"
        )

    def finish(self) -> None:
        self._thread.join(JOIN_TIMEOUT_SECONDS)
        assert not self._thread.is_alive()


def test_concurrent_allocations_cannot_spend_the_same_points(user):
    character = make_character(user)
    Character.objects.filter(pk=character.pk).update(unspent_attribute_points=3)
    competitor = Competitor(lambda: allocate_attribute_points(user, {Attribute.VITALITY: 3}))

    with transaction.atomic():
        allocate_attribute_points(user, {Attribute.STRENGTH: 3})
        competitor.start_and_confirm_blocked()
    competitor.finish()

    assert isinstance(competitor.error, InsufficientAttributePointsError)
    character.refresh_from_db()
    character.attributes.refresh_from_db()
    assert character.unspent_attribute_points == 0
    assert character.attributes.strength == 8 + 3
    assert character.attributes.vitality == 7


def test_concurrent_processing_of_one_completion_grants_once(user):
    character = make_character(user)
    task = make_task(user, difficulty=3, recurrence=daily(TODAY - timedelta(days=1)))
    occurrence = occurrence_of(task, TODAY)

    with transaction.atomic():
        completion = complete_occurrence(user, CompletionRequest(occurrence.id)).completion
        event = TaskCompletedEvent(
            completion_id=completion.id,
            occurrence_key=occurrence.id,
            schedule_id=completion.schedule_id,
            task_id=task.id,
            user_id=user.id,
            category_id=None,
            difficulty=3,
            scheduled_for=TODAY,
            completed_at=completion.completed_at,
        )
        competitor = Competitor(lambda: ledger.grant_completion_reward(event))
        competitor.start_and_confirm_blocked()
    competitor.finish()

    assert competitor.error is None
    assert RewardGrant.objects.count() == 1
    assert competitor.result == RewardGrant.objects.get()
    character.refresh_from_db()
    assert character.total_xp == RULESET_V2.task_rewards_by_difficulty[3].character_xp


def test_concurrent_completion_requests_reward_once(user):
    character = make_character(user)
    task = make_task(user, difficulty=3, due_date=TODAY)
    occurrence = occurrence_of(task)
    competitor = Competitor(lambda: complete_occurrence(user, CompletionRequest(occurrence.id)))

    with transaction.atomic():
        complete_occurrence(user, CompletionRequest(occurrence.id))
        competitor.start_and_confirm_blocked()  # waits on the occurrence lock
    competitor.finish()

    assert competitor.error is None
    assert RewardGrant.objects.count() == 1
    character.refresh_from_db()
    assert character.gold == RULESET_V2.task_rewards_by_difficulty[3].gold


def test_concurrent_chest_purchases_cannot_overspend(user):
    character = make_character(user)
    Character.objects.filter(pk=character.pk).update(gold=150)  # enough for one, not two
    purchase = ChestPurchase(opening_id=uuid.uuid4(), chest_key="wooden_chest")
    competitor = Competitor(
        lambda: open_chest(user, ChestPurchase(opening_id=uuid.uuid4(), chest_key="wooden_chest"))
    )

    with transaction.atomic():
        open_chest(user, purchase)
        competitor.start_and_confirm_blocked()  # waits on the character lock
    competitor.finish()

    assert isinstance(competitor.error, InsufficientGoldError)
    character.refresh_from_db()
    assert character.gold == 50
    assert ChestOpening.objects.count() == 1
