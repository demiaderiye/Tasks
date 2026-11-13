"""Derived occurrence state and completion eligibility.

Pure functions over ``OccurrenceFacts`` so the same rules serve API serialization, the
completion service and tests. The mobile app mirrors these rules for offline display
(mobile/features/tasks/occurrenceState.ts); the backend remains authoritative.
"""

from dataclasses import dataclass
from datetime import date
from enum import StrEnum


class OccurrenceState(StrEnum):
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    UPCOMING = "upcoming"
    DUE_TODAY = "due_today"
    UNSCHEDULED = "unscheduled"
    OVERDUE = "overdue"
    MISSED = "missed"


@dataclass(frozen=True)
class OccurrenceFacts:
    is_cancelled: bool
    is_completed: bool
    is_recurring: bool
    scheduled_for: date | None
    # Date of the next non-cancelled occurrence of the same task, if any.
    next_scheduled_for: date | None


def resolve_state(facts: OccurrenceFacts, today: date) -> OccurrenceState:
    if facts.is_cancelled:
        return OccurrenceState.CANCELLED
    if facts.is_completed:
        return OccurrenceState.COMPLETED
    if facts.scheduled_for is None:
        return OccurrenceState.UNSCHEDULED
    return _pending_dated_state(facts, facts.scheduled_for, today)


def _pending_dated_state(
    facts: OccurrenceFacts, scheduled_for: date, today: date
) -> OccurrenceState:
    if scheduled_for > today:
        return OccurrenceState.UPCOMING
    if scheduled_for == today:
        return OccurrenceState.DUE_TODAY
    # A recurring occurrence stops being "overdue" once its successor has come due:
    # otherwise an ignored daily task would pile up an unbounded overdue list.
    superseded = facts.next_scheduled_for is not None and facts.next_scheduled_for <= today
    if facts.is_recurring and superseded:
        return OccurrenceState.MISSED
    return OccurrenceState.OVERDUE


COMPLETABLE_RECURRING_STATES = frozenset({OccurrenceState.DUE_TODAY, OccurrenceState.OVERDUE})


def completion_blocker(facts: OccurrenceFacts, as_of: date) -> OccurrenceState | None:
    """Return the state that prevents completion, or ``None`` if completion is allowed.

    One-time tasks may be completed early or late. Recurring occurrences may only be
    completed while current (due today or the latest overdue one), which stops clients
    from pre-completing future days or harvesting old missed days.
    """
    state = resolve_state(facts, as_of)
    if state in (OccurrenceState.CANCELLED, OccurrenceState.COMPLETED):
        return state
    if not facts.is_recurring:
        return None
    return None if state in COMPLETABLE_RECURRING_STATES else state
