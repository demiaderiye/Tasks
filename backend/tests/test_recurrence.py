from datetime import date

import pytest

from apps.tasks.recurrence import Frequency, RecurrencePattern


def dates(pattern: RecurrencePattern, first: str, last: str) -> list[str]:
    return [
        d.isoformat()
        for d in pattern.dates_between(date.fromisoformat(first), date.fromisoformat(last))
    ]


class TestDaily:
    def test_every_day_from_start(self):
        pattern = RecurrencePattern(Frequency.DAILY, start_date=date(2026, 3, 1))

        assert dates(pattern, "2026-02-27", "2026-03-03") == [
            "2026-03-01",
            "2026-03-02",
            "2026-03-03",
        ]

    def test_interval_counts_from_start_not_window(self):
        pattern = RecurrencePattern(Frequency.DAILY, start_date=date(2026, 3, 1), interval=3)

        assert dates(pattern, "2026-03-02", "2026-03-10") == [
            "2026-03-04",
            "2026-03-07",
            "2026-03-10",
        ]

    def test_end_date_is_inclusive(self):
        pattern = RecurrencePattern(
            Frequency.DAILY, start_date=date(2026, 3, 1), end_date=date(2026, 3, 2)
        )

        assert dates(pattern, "2026-03-01", "2026-03-05") == ["2026-03-01", "2026-03-02"]

    def test_dst_transition_days_are_not_skipped_or_doubled(self):
        # 2026-03-08 is the US spring-forward day; 2026-11-01 falls back.
        pattern = RecurrencePattern(Frequency.DAILY, start_date=date(2026, 3, 7))

        assert dates(pattern, "2026-03-07", "2026-03-09") == [
            "2026-03-07",
            "2026-03-08",
            "2026-03-09",
        ]
        assert len(dates(pattern, "2026-10-31", "2026-11-02")) == 3


class TestWeekly:
    def test_selected_weekdays(self):
        # 2026-11-02 is a Monday.
        pattern = RecurrencePattern(
            Frequency.WEEKLY, start_date=date(2026, 11, 2), weekdays=frozenset({0, 2, 4})
        )

        assert dates(pattern, "2026-11-02", "2026-11-08") == [
            "2026-11-02",
            "2026-11-04",
            "2026-11-06",
        ]

    def test_biweekly_counts_weeks_from_start_week(self):
        # Start on a Wednesday; Monday of the start week is before start so excluded.
        pattern = RecurrencePattern(
            Frequency.WEEKLY,
            start_date=date(2026, 11, 4),
            interval=2,
            weekdays=frozenset({0, 3}),
        )

        assert dates(pattern, "2026-11-02", "2026-11-22") == [
            "2026-11-05",
            "2026-11-16",
            "2026-11-19",
        ]


class TestMonthly:
    def test_clamps_to_last_day_of_short_months(self):
        pattern = RecurrencePattern(Frequency.MONTHLY, start_date=date(2026, 1, 31), month_day=31)

        assert dates(pattern, "2026-01-01", "2026-04-30") == [
            "2026-01-31",
            "2026-02-28",
            "2026-03-31",
            "2026-04-30",
        ]

    def test_leap_year_february(self):
        pattern = RecurrencePattern(Frequency.MONTHLY, start_date=date(2028, 1, 30), month_day=30)

        assert "2028-02-29" in dates(pattern, "2028-02-01", "2028-02-29")

    @pytest.mark.parametrize(
        ("interval", "expected"),
        [(1, ["2026-01-15", "2026-02-15", "2026-03-15"]), (2, ["2026-01-15", "2026-03-15"])],
    )
    def test_interval_in_months(self, interval, expected):
        pattern = RecurrencePattern(
            Frequency.MONTHLY, start_date=date(2026, 1, 15), month_day=15, interval=interval
        )

        assert dates(pattern, "2026-01-01", "2026-03-31") == expected

    def test_interval_crosses_year_boundary(self):
        pattern = RecurrencePattern(
            Frequency.MONTHLY, start_date=date(2026, 11, 5), month_day=5, interval=2
        )

        assert dates(pattern, "2026-11-01", "2027-03-31") == [
            "2026-11-05",
            "2027-01-05",
            "2027-03-05",
        ]

    def test_missing_month_day_is_rejected_rather_than_matching_nothing(self):
        pattern = RecurrencePattern(Frequency.MONTHLY, start_date=date(2026, 11, 5))

        with pytest.raises(ValueError, match="month_day"):
            pattern.includes(date(2026, 11, 5))
