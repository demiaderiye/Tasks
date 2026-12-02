"""Pure streak rules: instances and days in, run length out (no database)."""

from datetime import date, timedelta

from apps.tasks.streak_rules import (
    DayOutcome,
    InstanceOutcome,
    current_daily_streak,
    current_task_streak,
)

DAY = date(2026, 11, 12)  # Thursday


def outcome(days_ago: int, completed: bool) -> InstanceOutcome:
    return InstanceOutcome(DAY - timedelta(days=days_ago), completed)


class TestTaskStreak:
    def test_counts_consecutive_completed_instances(self):
        assert current_task_streak([outcome(2, True), outcome(1, True), outcome(0, True)], DAY) == 3

    def test_open_instance_today_neither_counts_nor_breaks(self):
        assert current_task_streak([outcome(1, True), outcome(0, False)], DAY) == 1

    def test_missed_instance_breaks_the_streak(self):
        outcomes = [outcome(3, True), outcome(2, False), outcome(1, True)]

        assert current_task_streak(outcomes, DAY) == 1

    def test_counts_instances_not_calendar_days(self):
        # Mon/Wed/Fri: Tuesday and Thursday are not instances, so nothing is missed.
        monday, wednesday = date(2026, 11, 9), date(2026, 11, 11)
        outcomes = [InstanceOutcome(monday, True), InstanceOutcome(wednesday, True)]

        assert current_task_streak(outcomes, DAY) == 2

    def test_future_instances_are_ignored(self):
        assert current_task_streak([outcome(0, True), outcome(-1, False)], DAY) == 1

    def test_no_instances_is_no_streak(self):
        assert current_task_streak([], DAY) == 0


class TestDailyStreak:
    def test_perfect_days_count_and_empty_days_are_neutral(self):
        days = [
            DayOutcome(DAY - timedelta(days=3), 2, 2),
            DayOutcome(DAY - timedelta(days=2), 0, 0),  # nothing scheduled
            DayOutcome(DAY - timedelta(days=1), 1, 1),
            DayOutcome(DAY, 3, 1),  # today still open
        ]

        assert current_daily_streak(days, DAY) == 2

    def test_an_imperfect_past_day_breaks_it(self):
        days = [
            DayOutcome(DAY - timedelta(days=2), 2, 2),
            DayOutcome(DAY - timedelta(days=1), 2, 1),
        ]

        assert current_daily_streak(days, DAY) == 0

    def test_today_counts_once_perfect(self):
        days = [DayOutcome(DAY - timedelta(days=1), 1, 1), DayOutcome(DAY, 2, 2)]

        assert current_daily_streak(days, DAY) == 2
