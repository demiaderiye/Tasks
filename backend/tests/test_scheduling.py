from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta

import pytest
import time_machine
from django.core.management import call_command

from apps.tasks import config
from apps.tasks.completion import CompletionRequest, complete_occurrence
from apps.tasks.models import TaskOccurrence
from apps.tasks.scheduling import (
    compute_due_at,
    extend_all_windows,
    extend_windows_for_user,
    local_today,
)
from apps.tasks.services import (
    TaskInput,
    recurrence_input_from_rule,
    set_task_archived,
    update_task,
)
from tests.conftest import NOW, TODAY
from tests.factories import BASE_TASK_INPUT, daily, make_task, weekly

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]


def live_dates(task) -> list[date]:
    return list(
        task.occurrences.filter(is_cancelled=False)
        .order_by("scheduled_for")
        .values_list("scheduled_for", flat=True)
    )


def task_input_for(task, **overrides) -> TaskInput:
    base = replace(
        BASE_TASK_INPUT,
        title=task.title,
        due_time=task.due_time,
        recurrence=recurrence_input_from_rule(task.recurrence_rule) if task.is_recurring else None,
    )
    return replace(base, **overrides)


class TestWindow:
    def test_daily_task_fills_window_from_today(self, user):
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=10)))

        dates = live_dates(task)

        # Never fabricates past occurrences before the schedule existed.
        assert dates[0] == TODAY
        assert dates[-1] == TODAY + timedelta(days=config.OCCURRENCE_WINDOW_DAYS)

    def test_future_start_date_is_respected(self, user):
        start = TODAY + timedelta(days=5)

        task = make_task(user, recurrence=daily(start))

        assert live_dates(task)[0] == start

    def test_end_date_stops_generation(self, user):
        task = make_task(user, recurrence=daily(TODAY, end_date=TODAY + timedelta(days=2)))

        assert len(live_dates(task)) == 3
        assert extend_windows_for_user(user) == 0

    def test_extension_is_idempotent(self, user):
        task = make_task(user, recurrence=daily(TODAY))
        rule = task.recurrence_rule
        rule.generated_until = TODAY  # simulate lost bookkeeping
        rule.save()

        extend_windows_for_user(user)
        extend_windows_for_user(user)

        dates = live_dates(task)
        assert len(dates) == len(set(dates))

    def test_gap_is_backfilled_so_missed_days_exist(self, user, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        frozen_time.move_to(NOW + timedelta(days=45))

        extend_windows_for_user(user)

        dates = live_dates(task)
        expected_days = 45 + config.OCCURRENCE_WINDOW_DAYS + 1
        assert dates == [TODAY + timedelta(days=n) for n in range(expected_days)]

    def test_archived_tasks_are_not_extended(self, user, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        set_task_archived(task, archived=True)
        frozen_time.move_to(NOW + timedelta(days=40))

        assert extend_windows_for_user(user) == 0

    def test_unarchive_restarts_from_today_without_backfill(self, user, frozen_time):
        task = make_task(user, recurrence=daily(TODAY))
        set_task_archived(task, archived=True)
        frozen_time.move_to(NOW + timedelta(days=60))

        set_task_archived(task, archived=False)

        dates = live_dates(task)
        gap = [d for d in dates if TODAY + timedelta(days=31) <= d < TODAY + timedelta(days=60)]
        assert gap == []
        assert dates[-1] == TODAY + timedelta(days=60 + config.OCCURRENCE_WINDOW_DAYS)

    def test_management_command_extends_all_users(self, user, other_user, frozen_time):
        make_task(user, recurrence=daily(TODAY))
        make_task(other_user, recurrence=daily(TODAY))
        frozen_time.move_to(NOW + timedelta(days=3))

        call_command("extend_occurrence_windows")

        assert extend_all_windows() == 0
        latest = TaskOccurrence.objects.order_by("-scheduled_for").first()
        assert latest.scheduled_for == TODAY + timedelta(days=3 + config.OCCURRENCE_WINDOW_DAYS)


class TestRuleChanges:
    def test_change_cancels_dropped_future_dates_and_keeps_history(self, user, frozen_time):
        # Mon/Wed/Fri, starting a week ago so there is history.
        frozen_time.move_to(NOW - timedelta(days=7))
        task = make_task(user, recurrence=weekly(TODAY - timedelta(days=7), (0, 2, 4)))
        frozen_time.move_to(NOW)
        past = task.occurrences.filter(scheduled_for__lt=TODAY)
        past_ids = set(past.values_list("id", flat=True))

        update_task(task, task_input_for(task, recurrence=weekly(TODAY, (1, 3))))

        live = live_dates(task)
        assert all(d.weekday() in (1, 3) for d in live if d >= TODAY)
        assert (
            set(task.occurrences.filter(scheduled_for__lt=TODAY).values_list("id", flat=True))
            == past_ids
        )
        assert not task.occurrences.filter(scheduled_for__lt=TODAY, is_cancelled=True).exists()
        assert task.occurrences.filter(scheduled_for__gt=TODAY, is_cancelled=True).exists()

    def test_completed_today_survives_rule_change(self, user):
        task = make_task(user, recurrence=daily(TODAY))
        today_occurrence = task.occurrences.get(scheduled_for=TODAY)
        complete_occurrence(user, CompletionRequest(today_occurrence.id))

        # New rule no longer includes Thursdays.
        update_task(task, task_input_for(task, recurrence=weekly(TODAY, (0,))))

        today_occurrence.refresh_from_db()
        assert today_occurrence.is_cancelled is False

    def test_rule_change_back_and_forth_creates_fresh_rows(self, user):
        task = make_task(user, recurrence=daily(TODAY))
        tomorrow = TODAY + timedelta(days=1)

        update_task(task, task_input_for(task, recurrence=daily(TODAY, interval=2)))
        update_task(task, task_input_for(task, recurrence=daily(TODAY)))

        rows = task.occurrences.filter(scheduled_for=tomorrow)
        assert rows.filter(is_cancelled=True).count() == 1
        assert rows.filter(is_cancelled=False).count() == 1

    def test_due_time_change_recomputes_pending_due_at(self, user):
        task = make_task(user, recurrence=daily(TODAY), due_time=time(9, 0))

        update_task(task, task_input_for(task, due_time=time(18, 30)))

        occurrence = task.occurrences.get(scheduled_for=TODAY)
        assert occurrence.due_at == datetime(2026, 11, 12, 18, 30, tzinfo=UTC)

    def test_non_schedule_edit_does_not_touch_occurrences(self, user):
        task = make_task(user, recurrence=daily(TODAY))
        before = dict(task.occurrences.values_list("id", "updated_at"))

        update_task(task, task_input_for(task, title="Renamed"))

        assert dict(task.occurrences.values_list("id", "updated_at")) == before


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

    def test_task_captures_user_timezone(self, user):
        user.settings.timezone = "Asia/Tokyo"
        user.settings.save()

        task = make_task(user, due_date=TODAY, due_time=time(9, 0))

        assert task.timezone == "Asia/Tokyo"
        assert task.occurrences.get().due_at == datetime(2026, 11, 12, 0, 0, tzinfo=UTC)

    def test_window_uses_users_local_today(self, user):
        user.settings.timezone = "Pacific/Kiritimati"  # UTC+14: already Nov 13 there
        user.settings.save()

        with time_machine.travel(datetime(2026, 11, 12, 12, 0, tzinfo=UTC), tick=False):
            task = make_task(user, recurrence=daily(date(2026, 11, 1)))

        assert live_dates(task)[0] == date(2026, 11, 13)
