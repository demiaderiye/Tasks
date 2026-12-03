"""Weekly completion rate: the share of a week's scheduled occurrences that are completed.

Computed on read from virtual occurrences and active completions, like streaks; nothing
is stored. Rules (docs/architecture.md §3b):

- Eligible: each occurrence scheduled on a day of the week up to the cutoff, of a task
  that was part of that day's plan (``VirtualOccurrence.in_day_plan``: an archived task
  still counts for days up to its archival). Undated one-time tasks are never scheduled,
  so they are never counted. Each logical instance counts once (occurrence keys).
- Cutoff: today for the current week, the week's last day for a past week. Future days
  are left out because nothing on them is due yet, which would make the rate look low
  early in the week; today's open occurrences do count.
- Completed: has an active completion now, whenever it was made. A late (or early)
  completion counts and a reopened one does not. This differs on purpose from the daily
  streak, which only counts completions made by the end of the day.
- Days and "today" are local dates in the user's current timezone, as for Today.
"""

from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from apps.accounts.models import User
from apps.tasks import config
from apps.tasks.occurrences import scheduled_occurrences
from apps.tasks.scheduling import user_today
from apps.tasks.selectors import owned_tasks

DAYS_PER_WEEK = 7


@dataclass(frozen=True)
class DayCompletion:
    day: date
    scheduled: int
    completed: int


@dataclass(frozen=True)
class WeeklyCompletion:
    week_start: date
    # Last day counted: today in the current week, else the week's last day.
    counted_through: date
    days: list[DayCompletion]

    @property
    def week_end(self) -> date:
        return self.week_start + timedelta(days=DAYS_PER_WEEK - 1)

    @property
    def scheduled(self) -> int:
        return sum(day.scheduled for day in self.days)

    @property
    def completed(self) -> int:
        return sum(day.completed for day in self.days)

    @property
    def completion_percent(self) -> int | None:
        """Whole percent, rounded down so 100 means everything is done; ``None`` when
        nothing was scheduled (no data, rather than a misleading 0 or 100)."""
        if self.scheduled == 0:
            return None
        return self.completed * 100 // self.scheduled


def week_start_of(day: date) -> date:
    return day - timedelta(days=(day.weekday() - config.WEEK_START_WEEKDAY) % DAYS_PER_WEEK)


def earliest_week_start(today: date) -> date:
    """The oldest week the rate can be asked for (bounds read-time expansion)."""
    return week_start_of(today) - timedelta(weeks=config.WEEKLY_COMPLETION_MAX_WEEKS_BACK)


def weekly_completion(user: User, week_of: date | None = None) -> WeeklyCompletion:
    """The completion rate of the week containing ``week_of`` (default: this week).

    A week that has not started yet has no days to count. Callers validate the range
    (``WeeklyCompletionQuerySerializer``).
    """
    today = user_today(user)
    start = week_start_of(week_of or today)
    counted_through = min(start + timedelta(days=DAYS_PER_WEEK - 1), today)
    zone = ZoneInfo(user.settings.timezone)
    scheduled: Counter[date] = Counter()
    completed: Counter[date] = Counter()
    if counted_through >= start:
        for occurrence in scheduled_occurrences(
            list(owned_tasks(user)), start, counted_through, today
        ):
            if occurrence.scheduled_for is None or not occurrence.in_day_plan(zone):
                continue
            scheduled[occurrence.scheduled_for] += 1
            if occurrence.completion is not None:
                completed[occurrence.scheduled_for] += 1
    days = [
        DayCompletion(day, scheduled[day], completed[day]) for day in _dates(start, counted_through)
    ]
    return WeeklyCompletion(start, counted_through, days)


def _dates(first: date, last: date) -> list[date]:
    return [first + timedelta(days=offset) for offset in range((last - first).days + 1)]
