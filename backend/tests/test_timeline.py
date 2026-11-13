"""Pure virtual-occurrence rules (apps/tasks/timeline.py): no database."""

import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest

from apps.tasks.recurrence import Frequency, RecurrencePattern
from apps.tasks.timeline import (
    ScheduleKind,
    ScheduleVersion,
    TaskTimeline,
    instance_key,
    parse_instance_key,
)

NOV = date(2026, 11, 1)  # Sunday
CREATED = datetime(2026, 11, 1, 12, tzinfo=UTC)


def version(number: int, **overrides: object) -> ScheduleVersion:
    base = ScheduleVersion(
        schedule_id=uuid.uuid4(),
        version=number,
        kind=ScheduleKind.RECURRING,
        timezone="UTC",
        due_time=None,
        due_date=None,
        pattern=RecurrencePattern(Frequency.DAILY, start_date=NOV),
        effective_from=NOV,
        effective_until=None,
        created_at=CREATED + timedelta(days=number),
    )
    return replace(base, **overrides)


def one_time(number: int, due: date | None, **overrides: object) -> ScheduleVersion:
    return version(number, kind=ScheduleKind.ONE_TIME, pattern=None, due_date=due, **overrides)


def keys(instances) -> list[str]:
    return [instance.key for instance in instances]


class TestGeneration:
    def test_daily_dates_within_range_and_no_duplicates(self):
        timeline = TaskTimeline([version(1)])

        found = timeline.instances_between(date(2026, 10, 30), date(2026, 11, 3))

        # Nothing before effective_from, even though the range starts earlier.
        assert keys(found) == ["2026-11-01", "2026-11-02", "2026-11-03"]

    def test_versions_hand_over_at_the_boundary(self):
        switch = date(2026, 11, 12)  # Thursday
        weekly = RecurrencePattern(Frequency.WEEKLY, start_date=switch, weekdays=frozenset({0}))
        timeline = TaskTimeline(
            [
                version(1, effective_until=switch),
                version(2, pattern=weekly, effective_from=switch),
            ]
        )

        found = timeline.instances_between(date(2026, 11, 10), date(2026, 11, 23))

        assert keys(found) == ["2026-11-10", "2026-11-11", "2026-11-16", "2026-11-23"]
        assert [i.schedule.version for i in found] == [1, 1, 2, 2]

    def test_same_day_revision_leaves_an_empty_version(self):
        day = date(2026, 11, 12)
        timeline = TaskTimeline(
            [
                version(1, effective_until=day),
                version(2, effective_from=day, effective_until=day),
                version(3, effective_from=day),
            ]
        )

        found = timeline.instances_between(day, day)

        assert [i.schedule.version for i in found] == [3]

    def test_backdated_one_time_is_generated_before_its_range(self):
        timeline = TaskTimeline([one_time(1, date(2026, 10, 20), effective_from=NOV)])

        assert keys(timeline.instances_between(date(2026, 10, 1), NOV)) == ["2026-10-20"]

    def test_superseded_one_time_future_instance_disappears(self):
        switch = date(2026, 11, 12)
        timeline = TaskTimeline(
            [
                one_time(1, date(2026, 11, 20), effective_until=switch),
                version(2, effective_from=switch),
            ]
        )

        found = timeline.instances_between(date(2026, 11, 20), date(2026, 11, 20))

        assert [i.schedule.version for i in found] == [2]

    def test_overdue_one_time_survives_conversion(self):
        switch = date(2026, 11, 12)
        timeline = TaskTimeline(
            [
                one_time(1, date(2026, 11, 5), effective_until=switch),
                version(2, effective_from=switch),
            ]
        )

        overdue = timeline.find("2026-11-05")

        assert overdue is not None
        assert overdue.schedule.version == 1
        assert not overdue.is_recurring


class TestOneTimeSegments:
    def test_undated_instance_only_while_current(self):
        undated = TaskTimeline([one_time(1, None)])
        superseded = TaskTimeline([one_time(1, None, effective_until=NOV), version(2)])

        assert undated.find("undated:1") is not None
        assert superseded.find("undated:1") is None

    def test_consecutive_one_time_versions_share_a_segment(self):
        timeline = TaskTimeline(
            [
                one_time(1, None, effective_until=NOV),
                one_time(2, date(2026, 11, 3), effective_from=NOV, effective_until=NOV),
                one_time(3, date(2026, 11, 5), effective_from=NOV),
            ]
        )

        assert timeline.one_time_instance() is not None
        assert timeline.one_time_instance().segment == 1
        assert timeline.segment_versions(1) == {1, 2, 3}

    def test_returning_to_one_time_starts_a_new_segment(self):
        timeline = TaskTimeline(
            [
                one_time(1, None, effective_until=NOV),
                version(2, effective_until=NOV),
                one_time(3, None, effective_from=NOV),
            ]
        )

        assert timeline.undated_instance().key == "undated:3"


class TestAsOf:
    def test_ignores_revisions_made_after_the_moment(self):
        switch = date(2026, 11, 12)
        weekly = RecurrencePattern(Frequency.WEEKLY, start_date=switch, weekdays=frozenset({0}))
        timeline = TaskTimeline(
            [version(1, effective_until=switch), version(2, pattern=weekly, effective_from=switch)]
        )
        before_revision = timeline.versions[1].created_at - timedelta(seconds=1)

        then = timeline.as_of(before_revision)

        assert then.find("2026-11-12") is not None  # Thursday: daily then, not weekly now
        assert timeline.find("2026-11-12") is None

    def test_first_version_is_kept_for_offline_created_tasks(self):
        timeline = TaskTimeline([version(1)])

        then = timeline.as_of(CREATED - timedelta(days=10))

        assert then.current.version == 1


class TestNavigation:
    def test_next_after_and_latest_before(self):
        pattern = RecurrencePattern(Frequency.DAILY, start_date=NOV, interval=3)
        timeline = TaskTimeline([version(1, pattern=pattern)])

        assert timeline.next_after(date(2026, 11, 1), date(2026, 11, 30)) == date(2026, 11, 4)
        assert timeline.next_after(date(2026, 11, 1), date(2026, 11, 3)) is None
        latest = timeline.latest_before(date(2026, 11, 6), floor=NOV)
        assert latest is not None
        assert latest.scheduled_for == date(2026, 11, 4)
        assert timeline.latest_before(date(2026, 11, 1), floor=NOV) is None


class TestKeys:
    @pytest.mark.parametrize(
        ("scheduled_for", "segment", "key"),
        [(date(2026, 11, 12), None, "2026-11-12"), (None, 4, "undated:4")],
    )
    def test_round_trip(self, scheduled_for, segment, key):
        assert instance_key(scheduled_for, segment) == key
        assert parse_instance_key(key) == (scheduled_for, segment)

    @pytest.mark.parametrize("bad", ["2026-13-01", "undated:0", "undated:x", "tomorrow", ""])
    def test_rejects_malformed_keys(self, bad):
        with pytest.raises(ValueError, match=r".+"):
            parse_instance_key(bad)
