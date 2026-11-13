"""Pure recurrence arithmetic on local calendar dates (no database, no time zones).

Dates are local to the task's timezone, so daylight-saving transitions cannot shift or
duplicate a calendar day here; DST only matters when a date is combined with a
``due_time`` (see ``apps.tasks.scheduling``).
"""

import calendar
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, timedelta
from enum import StrEnum
from typing import assert_never

DAYS_PER_WEEK = 7
MONTHS_PER_YEAR = 12


class Frequency(StrEnum):
    DAILY = "daily"
    WEEKLY = "weekly"
    MONTHLY = "monthly"


@dataclass(frozen=True)
class RecurrencePattern:
    frequency: Frequency
    start_date: date
    interval: int = 1
    # Monday=0 .. Sunday=6, matching ``date.weekday()``. Used by WEEKLY only.
    weekdays: frozenset[int] = frozenset()
    # 1..31, used by MONTHLY only. Clamped to the month's last day when it is shorter.
    month_day: int | None = None
    end_date: date | None = None

    def includes(self, day: date) -> bool:
        if day < self.start_date or (self.end_date is not None and day > self.end_date):
            return False
        match self.frequency:
            case Frequency.DAILY:
                return self._is_daily_match(day)
            case Frequency.WEEKLY:
                return self._is_weekly_match(day)
            case Frequency.MONTHLY:
                return self._is_monthly_match(day)
            case _:
                assert_never(self.frequency)

    def dates_between(self, first: date, last: date) -> list[date]:
        """All matching dates in the inclusive range ``[first, last]``."""
        return [day for day in _each_day(first, last) if self.includes(day)]

    def _is_daily_match(self, day: date) -> bool:
        return (day - self.start_date).days % self.interval == 0

    def _is_weekly_match(self, day: date) -> bool:
        return day.weekday() in self.weekdays and self._weeks_since_start(day) % self.interval == 0

    def _weeks_since_start(self, day: date) -> int:
        # Weeks are counted from the Monday of the start week, so "every 2 weeks on
        # Mon/Thu" keeps both weekdays in the same active week.
        start_monday = self.start_date - timedelta(days=self.start_date.weekday())
        day_monday = day - timedelta(days=day.weekday())
        return (day_monday - start_monday).days // DAYS_PER_WEEK

    def _is_monthly_match(self, day: date) -> bool:
        if self.month_day is None:
            # Serializers and a DB check constraint forbid this, so it signals a bug rather
            # than a pattern that should quietly produce no occurrences.
            raise ValueError("A monthly recurrence requires month_day.")
        months_since_start = (day.year - self.start_date.year) * MONTHS_PER_YEAR + (
            day.month - self.start_date.month
        )
        if months_since_start % self.interval != 0:
            return False
        last_day_of_month = calendar.monthrange(day.year, day.month)[1]
        return day.day == min(self.month_day, last_day_of_month)


def _each_day(first: date, last: date) -> Iterator[date]:
    day = first
    while day <= last:
        yield day
        day += timedelta(days=1)
