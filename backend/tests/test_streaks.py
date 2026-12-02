"""Task and daily streaks over real schedules, completions and longest-streak records."""

from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta

import pytest
from django.urls import reverse

from apps.tasks.completion import CompletionRequest, complete_occurrence, reopen_occurrence
from apps.tasks.models import StreakKind, StreakRecord, Task
from apps.tasks.services import recurrence_input_from_schedule, set_task_archived, update_task
from apps.tasks.streaks import streak_summary
from tests.conftest import NOW, TODAY
from tests.factories import BASE_TASK_INPUT, daily, make_task, occurrence_key, weekly

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]


@pytest.fixture
def at(frozen_time):
    """Move the clock to 15:00 UTC of TODAY + offset days."""

    def move(offset: int) -> date:
        frozen_time.move_to(NOW + timedelta(days=offset))
        return TODAY + timedelta(days=offset)

    return move


def complete(user, task, day, completed_at=None):
    request = CompletionRequest(occurrence_key(task, day), completed_at=completed_at)
    return complete_occurrence(user, request)


def task_streak(user, task):
    return next(entry.status for entry in streak_summary(user).tasks if entry.task_id == task.id)


def recorded_longest(user, kind, task=None):
    return StreakRecord.objects.get(user=user, kind=kind, task=task).longest


class TestTaskStreaks:
    def test_consecutive_daily_instances_count(self, user, at):
        at(-5)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=5)))
        for offset in (-2, -1, 0):
            complete(user, task, at(offset))

        status = task_streak(user, task)

        assert (status.current, status.longest) == (3, 3)
        assert recorded_longest(user, StreakKind.TASK, task) == 3

    def test_selected_weekdays_do_not_break_on_off_days(self, user, at):
        # TODAY is Thursday Nov 12; Mon/Wed/Fri instances: Nov 6 (Fri), 9 (Mon), 11 (Wed).
        at(-7)
        task = make_task(user, recurrence=weekly(TODAY - timedelta(days=7), (0, 2, 4)))
        for offset in (-6, -3, -1):
            complete(user, task, at(offset))
        at(0)  # Thursday: no instance today

        summary = streak_summary(user)

        assert summary.tasks[0].status.current == 3
        assert summary.daily.current == 3  # days without tasks are neutral

    def test_weekly_task_counts_weeks_in_a_row(self, user, at):
        at(-21)
        task = make_task(user, recurrence=weekly(TODAY - timedelta(days=21), (3,)))  # Thursdays
        for offset in (-21, -14, -7, 0):
            complete(user, task, at(offset))

        assert task_streak(user, task).current == 4

    def test_interval_recurrence_counts_its_own_instances(self, user, at):
        # Every other day: Nov 6, 8, 10, 12. The days in between are not instances.
        at(-6)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=6), interval=2))
        for offset in (-6, -4, -2, 0):
            complete(user, task, at(offset))

        assert task_streak(user, task).current == 4

    def test_a_missed_instance_breaks_the_streak(self, user, at):
        at(-3)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=3)))
        complete(user, task, at(-3))
        complete(user, task, at(-1))  # -2 missed

        status = task_streak(user, task)

        assert (status.current, status.longest) == (1, 1)

    def test_longest_outlives_a_broken_streak(self, user, at):
        at(-6)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=6)))
        for offset in (-6, -5, -4):
            complete(user, task, at(offset))
        complete(user, task, at(-2))  # -3 missed

        status = task_streak(user, task)

        assert (status.current, status.longest) == (1, 3)

    def test_streak_continues_across_a_schedule_revision(self, user, at):
        at(-4)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=4)))
        for offset in (-4, -3, -2):
            complete(user, task, at(offset))
        at(-1)
        current = Task.objects.prefetch_related("schedules").get(pk=task.pk).current_schedule
        update_task(
            task,
            replace(
                BASE_TASK_INPUT,
                recurrence=recurrence_input_from_schedule(current),
                due_time=time(8, 0),
            ),
        )
        complete(user, task, at(-1))  # version 2 (new due time) still generates the date

        assert task_streak(user, task).current == 4

    def test_reopening_lowers_the_current_streak_but_keeps_the_record(self, user, at):
        at(-2)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=2)))
        for offset in (-2, -1, 0):
            complete(user, task, at(offset))

        reopen_occurrence(user, occurrence_key(task, TODAY))

        status = task_streak(user, task)
        assert status.current == 2  # today is open again: neither counts nor breaks
        assert status.longest == 3  # a historical achievement is kept
        assert recorded_longest(user, StreakKind.TASK, task) == 3

    def test_retrying_a_completion_changes_nothing(self, user, at):
        at(-1)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        complete(user, task, at(-1))
        complete(user, task, at(0))

        retry = complete(user, task, TODAY)

        assert retry.created is False
        assert task_streak(user, task).current == 2
        assert StreakRecord.objects.filter(user=user).count() == 2  # one task, one daily

    def test_one_time_and_archived_tasks_have_no_task_streak(self, user, at):
        at(-1)
        recurring = make_task(user, title="Read", recurrence=daily(TODAY - timedelta(days=1)))
        archived = make_task(user, title="Old", recurrence=daily(TODAY - timedelta(days=1)))
        make_task(user, title="One-off", due_date=TODAY)
        set_task_archived(archived, archived=True)

        assert [entry.task_id for entry in streak_summary(user).tasks] == [recurring.id]


class TestDailyStreaks:
    def test_a_day_counts_only_when_every_task_is_done(self, user, at):
        at(-1)
        first = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        second = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        complete(user, first, at(-1))
        complete(user, second, TODAY - timedelta(days=1))
        complete(user, first, at(0))

        assert streak_summary(user).daily.current == 1  # yesterday perfect; today still open

        complete(user, second, TODAY)
        assert streak_summary(user).daily.current == 2
        assert recorded_longest(user, StreakKind.DAILY) == 2

    def test_a_late_completion_does_not_repair_the_day(self, user, at):
        at(-2)
        overdue = make_task(user, due_date=TODAY - timedelta(days=1))
        steady = make_task(user, recurrence=daily(TODAY - timedelta(days=2)))
        complete(user, steady, at(-2))
        complete(user, steady, at(-1))
        complete(user, steady, at(0))
        complete(user, overdue, TODAY - timedelta(days=1))  # done a day late

        assert streak_summary(user).daily.current == 1  # yesterday failed; only today counts

    def test_archiving_an_unfinished_task_does_not_buy_a_perfect_day(self, user, at):
        at(-1)
        kept = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        dropped = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        complete(user, kept, at(-1))
        complete(user, dropped, TODAY - timedelta(days=1))
        complete(user, kept, at(0))

        set_task_archived(dropped, archived=True)  # today's instance left undone

        assert streak_summary(user).daily.current == 1

    def test_days_without_tasks_are_neutral(self, user, at):
        at(-14)
        task = make_task(user, recurrence=weekly(TODAY - timedelta(days=14), (3,)))  # Thursdays
        for offset in (-14, -7, 0):
            complete(user, task, at(offset))

        assert streak_summary(user).daily.current == 3

    def test_no_tasks_means_no_streak(self, user):
        summary = streak_summary(user)

        assert (summary.daily.current, summary.daily.longest, summary.tasks) == (0, 0, [])

    def test_the_day_ends_at_midnight_in_the_users_timezone(self, user, at):
        user.settings.timezone = "America/Los_Angeles"
        user.settings.save()
        at(-2)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=2)))
        at(0)  # 15:00 UTC = 07:00 in Los Angeles, still Nov 12 there
        yesterday = TODAY - timedelta(days=1)
        # 22:30 on Nov 11 in Los Angeles is already Nov 12 in UTC, yet on time locally.
        complete(user, task, yesterday, completed_at=datetime(2026, 11, 12, 6, 30, tzinfo=UTC))

        assert streak_summary(user).daily.current == 1


class TestStreakApi:
    def test_summary_lists_daily_and_recurring_task_streaks(self, user, auth_client, at):
        at(-1)
        task = make_task(user, title="Read", recurrence=daily(TODAY - timedelta(days=1)))
        make_task(user, title="One-off", due_date=TODAY)
        complete(user, task, at(-1))
        at(0)

        response = auth_client.get(reverse("streaks"))

        assert response.status_code == 200
        assert response.json() == {
            "daily": {"current": 1, "longest": 1},  # yesterday perfect; today still open
            "tasks": [{"task_id": str(task.id), "task_title": "Read", "current": 1, "longest": 1}],
        }

    def test_only_the_users_own_tasks_are_listed(self, user, other_client, at):
        at(-1)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        complete(user, task, at(-1))

        body = other_client.get(reverse("streaks")).json()

        assert body == {"daily": {"current": 0, "longest": 0}, "tasks": []}

    def test_requires_authentication(self, api_client):
        assert api_client.get(reverse("streaks")).status_code == 401
