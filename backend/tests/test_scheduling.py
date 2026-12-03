"""Schedule versions, virtual occurrences and schedule conversion (against PostgreSQL)."""

from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta

import pytest
import time_machine
from django.db import IntegrityError, transaction

from apps.tasks.completion import CompletionRequest, complete_occurrence
from apps.tasks.models import Task, TaskCompletion, TaskSchedule
from apps.tasks.occurrences import occurrences_between
from apps.tasks.scheduling import compute_due_at, local_today, timeline_for
from apps.tasks.services import TaskInput, recurrence_input_from_schedule, update_task
from tests.conftest import NOW, TODAY
from tests.factories import BASE_TASK_INPUT, daily, make_task, occurrence_key, weekly

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]


def fresh(task: Task) -> Task:
    return Task.objects.prefetch_related("schedules").get(pk=task.pk)


def dates(task: Task, first: date, last: date) -> list[date]:
    return [i.scheduled_for for i in timeline_for(fresh(task)).instances_between(first, last)]


def task_input_for(task: Task, **overrides: object) -> TaskInput:
    current = fresh(task).current_schedule
    base = replace(
        BASE_TASK_INPUT,
        title=task.title,
        due_date=current.due_date,
        due_time=current.due_time,
        recurrence=recurrence_input_from_schedule(current),
    )
    return replace(base, **overrides)


def complete(user, task, day=None, **kwargs):
    return complete_occurrence(user, CompletionRequest(occurrence_key(task, day), **kwargs))


class TestVirtualOccurrences:
    def test_daily_task_generates_from_today_without_any_rows(self, user):
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=10)))

        found = dates(task, TODAY - timedelta(days=5), TODAY + timedelta(days=2))

        # Never fabricates past occurrences before the schedule existed.
        assert found == [TODAY, TODAY + timedelta(days=1), TODAY + timedelta(days=2)]
        assert TaskSchedule.objects.count() == 1  # occurrences are computed, never stored

    def test_future_start_and_end_dates_are_respected(self, user):
        start = TODAY + timedelta(days=5)
        task = make_task(user, recurrence=daily(start, end_date=start + timedelta(days=2)))

        assert dates(task, TODAY, TODAY + timedelta(days=60)) == [
            start,
            start + timedelta(days=1),
            start + timedelta(days=2),
        ]

    def test_occurrences_exist_far_ahead_without_extension_jobs(self, user, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        frozen_time.move_to(NOW + timedelta(days=400))

        later = TODAY + timedelta(days=400)

        assert dates(task, later, later) == [later]
        assert TaskSchedule.objects.count() == 1

    def test_large_ranges_are_computed_not_stored(self, user):
        task = make_task(user, recurrence=daily(TODAY))

        found = occurrences_between([fresh(task)], TODAY, TODAY + timedelta(days=365), TODAY)

        assert len(found) == 366
        assert len({o.id for o in found}) == 366  # no duplicate virtual occurrences
        assert TaskSchedule.objects.count() == 1  # occurrences are computed, never stored


class TestScheduleVersions:
    def test_change_appends_a_version_effective_today(self, user):
        task = make_task(user, recurrence=daily(TODAY))

        update_task(task, task_input_for(task, recurrence=weekly(TODAY, (0,))))

        first, second = TaskSchedule.objects.filter(task=task).order_by("version")
        assert (first.effective_from, first.effective_until) == (TODAY, TODAY)
        assert (second.version, second.effective_from, second.effective_until) == (2, TODAY, None)

    def test_versions_hand_over_at_the_change_date(self, user, frozen_time):
        frozen_time.move_to(NOW - timedelta(days=3))
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=3)))
        frozen_time.move_to(NOW)

        update_task(task, task_input_for(task, recurrence=weekly(TODAY, (0,))))

        # Daily before today (old version), Mondays from today (new version).
        assert dates(task, TODAY - timedelta(days=3), TODAY + timedelta(days=7)) == [
            TODAY - timedelta(days=3),
            TODAY - timedelta(days=2),
            TODAY - timedelta(days=1),
            date(2026, 11, 16),
        ]

    def test_non_schedule_edit_creates_no_version(self, user):
        task = make_task(user, recurrence=daily(TODAY))

        update_task(task, task_input_for(task, title="Renamed", difficulty=5))

        assert TaskSchedule.objects.filter(task=task).count() == 1

    def test_rapid_revisions_on_one_day_leave_empty_versions(self, user):
        task = make_task(user, recurrence=daily(TODAY))

        for interval in (2, 3, 1):
            update_task(task, task_input_for(task, recurrence=daily(TODAY, interval=interval)))

        versions = list(TaskSchedule.objects.filter(task=task).order_by("version"))
        assert [v.version for v in versions] == [1, 2, 3, 4]
        assert all(v.effective_from == v.effective_until for v in versions[:-1])
        assert dates(task, TODAY, TODAY + timedelta(days=1)) == [TODAY, TODAY + timedelta(days=1)]

    def test_due_time_change_moves_future_due_at_only(self, user):
        task = make_task(user, recurrence=daily(TODAY), due_time=time(9, 0))

        update_task(task, task_input_for(task, due_time=time(18, 30)))

        today = occurrences_between([fresh(task)], TODAY, TODAY, TODAY)[0]
        assert today.due_at == datetime(2026, 11, 12, 18, 30, tzinfo=UTC)
        assert today.schedule_version == 2

    def test_database_rejects_overlapping_versions(self, user):
        task = make_task(user, recurrence=daily(TODAY))
        TaskSchedule.objects.filter(task=task).update(effective_until=TODAY + timedelta(days=5))

        with pytest.raises(IntegrityError), transaction.atomic():
            TaskSchedule.objects.create(
                task=task,
                version=2,
                kind="recurring",
                timezone="UTC",
                frequency="daily",
                start_date=TODAY,
                effective_from=TODAY + timedelta(days=2),
            )

    def test_database_rejects_two_current_versions(self, user):
        task = make_task(user, due_date=TODAY)

        with pytest.raises(IntegrityError), transaction.atomic():
            TaskSchedule.objects.create(
                task=task, version=2, kind="one_time", timezone="UTC", effective_from=TODAY
            )

    def test_database_rejects_inconsistent_kind_fields(self, user):
        task = make_task(user, due_date=TODAY)
        TaskSchedule.objects.filter(task=task).update(effective_until=TODAY)

        with pytest.raises(IntegrityError), transaction.atomic():
            TaskSchedule.objects.create(
                task=task,
                version=2,
                kind="recurring",
                timezone="UTC",
                frequency="",
                effective_from=TODAY,
            )


class TestConversions:
    @pytest.mark.parametrize(
        ("before", "after"),
        [
            ({"due_date": TODAY}, {"recurrence": daily(TODAY)}),
            ({"recurrence": daily(TODAY)}, {"due_date": TODAY + timedelta(days=3)}),
            ({"recurrence": daily(TODAY)}, {"recurrence": weekly(TODAY, (0, 2))}),
            ({"recurrence": weekly(TODAY, (3,))}, {"recurrence": daily(TODAY)}),
            ({"recurrence": weekly(TODAY, (3,))}, {"recurrence": daily(TODAY, interval=30)}),
        ],
    )
    def test_conversion_keeps_task_id_and_completion_history(self, user, before, after):
        task = make_task(user, **before)
        done = complete(user, task, TODAY).completion

        updated = update_task(task, task_input_for(task, **{"due_date": None, **after}))

        assert updated.id == task.id
        done.refresh_from_db()
        assert (done.reopened_at, done.schedule.version) == (None, 1)
        assert TaskCompletion.objects.filter(task=task).count() == 1

    def test_today_completion_survives_a_change_that_drops_today(self, user):
        task = make_task(user, recurrence=daily(TODAY))
        complete(user, task, TODAY)

        update_task(task, task_input_for(task, recurrence=weekly(TODAY, (0,))))

        today = occurrences_between([fresh(task)], TODAY, TODAY, TODAY)
        # Shown as history: completed, still attributed to the version that generated it.
        assert [(o.id, o.schedule_version, o.completion is not None) for o in today] == [
            (occurrence_key(task, TODAY), 1, True)
        ]

    def test_one_time_completed_today_then_daily_does_not_double_today(self, user):
        task = make_task(user, due_date=TODAY)
        complete(user, task, TODAY)

        update_task(task, task_input_for(task, due_date=None, recurrence=daily(TODAY)))
        retry = complete(user, task, TODAY)

        assert retry.created is False  # same logical instance (task, date)
        assert TaskCompletion.objects.filter(task=task).count() == 1

    def test_overdue_one_time_stays_overdue_after_converting_to_recurring(self, user, frozen_time):
        frozen_time.move_to(NOW - timedelta(days=5))
        task = make_task(user, due_date=TODAY - timedelta(days=5))
        frozen_time.move_to(NOW)

        update_task(task, task_input_for(task, due_date=None, recurrence=weekly(TODAY, (0,))))
        late = complete(user, task, TODAY - timedelta(days=5))

        assert late.created
        assert late.completion.schedule.version == 1

    def test_undated_one_time_returning_after_recurring_is_a_new_instance(self, user):
        task = make_task(user)  # undated: key undated:1
        complete(user, task)
        update_task(task, task_input_for(task, recurrence=daily(TODAY)))
        update_task(task, task_input_for(task, recurrence=None, due_date=None))

        again = complete_occurrence(user, CompletionRequest(occurrence_key(task, segment=3)))

        assert again.created
        assert TaskCompletion.objects.filter(task=task, reopened_at__isnull=True).count() == 2


class TestTimezones:
    def test_local_today_differs_across_zones_at_same_instant(self):
        instant = datetime(2026, 11, 12, 23, 30, tzinfo=UTC)

        assert local_today("UTC", instant) == date(2026, 11, 12)
        assert local_today("Pacific/Auckland", instant) == date(2026, 11, 13)
        assert local_today("America/Los_Angeles", instant) == date(2026, 11, 12)

    def test_due_at_tracks_wall_clock_across_dst(self):
        # 09:00 Chicago is 15:00 UTC in winter (CST) and 14:00 UTC in summer (CDT).
        winter = compute_due_at(date(2026, 3, 7), time(9, 0), "America/Chicago")
        summer = compute_due_at(date(2026, 3, 9), time(9, 0), "America/Chicago")

        assert winter.astimezone(UTC).hour == 15
        assert summer.astimezone(UTC).hour == 14

    def test_due_at_in_spring_forward_gap_moves_after_transition(self):
        due_at = compute_due_at(date(2026, 3, 8), time(2, 30), "America/Chicago")

        assert due_at.astimezone(UTC) == datetime(2026, 3, 8, 8, 30, tzinfo=UTC)

    def test_schedule_version_captures_user_timezone(self, user):
        user.settings.timezone = "Asia/Tokyo"
        user.settings.save()

        task = make_task(user, due_date=TODAY, due_time=time(9, 0))

        occurrence = occurrences_between([fresh(task)], TODAY, TODAY, TODAY)[0]
        assert fresh(task).timezone == "Asia/Tokyo"
        assert occurrence.due_at == datetime(2026, 11, 12, 0, 0, tzinfo=UTC)

    def test_timezone_change_applies_prospectively(self, user):
        task = make_task(user, recurrence=daily(TODAY), due_time=time(9, 0))
        user.settings.timezone = "Asia/Tokyo"
        user.settings.save()

        update_task(task, task_input_for(task, due_time=time(9, 30)))

        old, new = TaskSchedule.objects.filter(task=task).order_by("version")
        assert (old.timezone, new.timezone) == ("UTC", "Asia/Tokyo")
        assert occurrence_key(task, TODAY).endswith("2026-11-12")  # date keys never shift

    def test_first_date_uses_users_local_today(self, user):
        user.settings.timezone = "Pacific/Kiritimati"  # UTC+14: already Nov 13 there
        user.settings.save()

        with time_machine.travel(datetime(2026, 11, 12, 12, 0, tzinfo=UTC), tick=False):
            task = make_task(user, recurrence=daily(date(2026, 11, 1)))

        assert dates(task, date(2026, 11, 1), date(2026, 11, 14))[0] == date(2026, 11, 13)
