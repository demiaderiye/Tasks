from datetime import date

import pytest

from apps.tasks.occurrence_state import (
    OccurrenceFacts,
    OccurrenceState,
    completion_blocker,
    resolve_state,
)

TODAY = date(2026, 11, 12)
YESTERDAY = date(2026, 11, 11)
TOMORROW = date(2026, 11, 13)


def facts(**overrides) -> OccurrenceFacts:
    values = {
        "is_cancelled": False,
        "is_completed": False,
        "is_recurring": True,
        "scheduled_for": TODAY,
        "next_scheduled_for": None,
        **overrides,
    }
    return OccurrenceFacts(**values)


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"is_cancelled": True, "is_completed": True}, OccurrenceState.CANCELLED),
        ({"is_completed": True}, OccurrenceState.COMPLETED),
        ({"is_recurring": False, "scheduled_for": None}, OccurrenceState.UNSCHEDULED),
        ({"scheduled_for": TOMORROW}, OccurrenceState.UPCOMING),
        ({}, OccurrenceState.DUE_TODAY),
        ({"scheduled_for": YESTERDAY, "next_scheduled_for": TOMORROW}, OccurrenceState.OVERDUE),
        ({"scheduled_for": YESTERDAY, "next_scheduled_for": TODAY}, OccurrenceState.MISSED),
        (
            {"is_recurring": False, "scheduled_for": YESTERDAY, "next_scheduled_for": TODAY},
            OccurrenceState.OVERDUE,
        ),
    ],
)
def test_resolve_state(overrides, expected):
    assert resolve_state(facts(**overrides), TODAY) is expected


class TestCompletionBlocker:
    def test_due_today_and_overdue_recurring_are_completable(self):
        assert completion_blocker(facts(), TODAY) is None
        assert completion_blocker(facts(scheduled_for=YESTERDAY), TODAY) is None

    def test_future_recurring_is_blocked(self):
        assert completion_blocker(facts(scheduled_for=TOMORROW), TODAY) is (
            OccurrenceState.UPCOMING
        )

    def test_missed_recurring_is_blocked(self):
        missed = facts(scheduled_for=YESTERDAY, next_scheduled_for=TODAY)

        assert completion_blocker(missed, TODAY) is OccurrenceState.MISSED

    def test_one_time_can_be_completed_early_or_undated(self):
        assert completion_blocker(facts(is_recurring=False, scheduled_for=TOMORROW), TODAY) is None
        assert completion_blocker(facts(is_recurring=False, scheduled_for=None), TODAY) is None

    def test_cancelled_is_blocked_even_for_one_time(self):
        cancelled = facts(is_recurring=False, is_cancelled=True)

        assert completion_blocker(cancelled, TODAY) is OccurrenceState.CANCELLED
