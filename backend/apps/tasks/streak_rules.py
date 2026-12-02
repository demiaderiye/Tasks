"""Pure streak rules over scheduled instances and days (no ORM, no clock).

Task streaks count consecutive *scheduled instances* of a task, never calendar days: a
Mon/Wed/Fri task is not broken on Tuesday, and a cancelled date (one the schedule no
longer generates) is simply not an instance. Daily streaks count consecutive days on
which every scheduled task was completed by the end of that day; days with nothing
scheduled are neutral (they neither count nor break the streak). Today never breaks a
streak while it can still be completed.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from enum import Enum
from operator import itemgetter
from typing import assert_never


@dataclass(frozen=True)
class InstanceOutcome:
    scheduled_for: date
    completed: bool


@dataclass(frozen=True)
class DayOutcome:
    day: date
    required: int
    # Required instances completed by the end of the day (local time).
    completed_on_time: int

    @property
    def is_perfect(self) -> bool:
        return self.required > 0 and self.completed_on_time >= self.required


class Standing(Enum):
    """How one instance or day affects the run that ends at it."""

    COUNTS = "counts"
    # Neither extends nor breaks the run: the future, today while still open, or a day
    # with nothing scheduled.
    NEUTRAL = "neutral"
    BREAKS = "breaks"


def standing(day: date, done: bool, today: date) -> Standing:
    if day > today:
        return Standing.NEUTRAL
    if done:
        return Standing.COUNTS
    return Standing.NEUTRAL if day == today else Standing.BREAKS


def current_task_streak(outcomes: Iterable[InstanceOutcome], today: date) -> int:
    """Consecutive completed instances ending at the latest one on or before today."""
    return _current_run(
        (outcome.scheduled_for, standing(outcome.scheduled_for, outcome.completed, today))
        for outcome in outcomes
    )


def current_daily_streak(days: Iterable[DayOutcome], today: date) -> int:
    """Consecutive perfect days ending yesterday (or today, once today is perfect)."""
    return _current_run(
        (
            outcome.day,
            Standing.NEUTRAL
            if outcome.required == 0
            else standing(outcome.day, outcome.is_perfect, today),
        )
        for outcome in days
    )


def _current_run(entries: Iterable[tuple[date, Standing]]) -> int:
    """Walk back from the newest entry until something breaks the run."""
    length = 0
    for _day, entry_standing in sorted(entries, key=itemgetter(0), reverse=True):
        match entry_standing:
            case Standing.COUNTS:
                length += 1
            case Standing.NEUTRAL:
                continue
            case Standing.BREAKS:
                break
            case _:
                assert_never(entry_standing)
    return length
