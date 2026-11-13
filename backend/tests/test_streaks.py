"""Task and daily streaks over real schedules, with milestone rewards through the ledger."""

from dataclasses import replace
from datetime import date, time, timedelta

import pytest
from django.urls import reverse

from apps.progression import streaks
from apps.progression.config import RULESET_V2
from apps.progression.models import Character, RewardGrant, RewardKind, RewardSource, StreakRecord
from apps.tasks.completion import CompletionRequest, complete_occurrence, reopen_occurrence
from apps.tasks.models import Task
from apps.tasks.services import recurrence_input_from_schedule, set_task_archived, update_task
from tests.conftest import NOW, TODAY
from tests.factories import (
    BASE_TASK_INPUT,
    daily,
    make_character,
    make_task,
    occurrence_key,
    weekly,
)

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

MEDIUM = RULESET_V2.task_rewards_by_difficulty[3]
TASK_3 = RULESET_V2.task_streak_milestones[0]
DAILY_3 = RULESET_V2.daily_streak_milestones[0]


@pytest.fixture
def at(frozen_time):
    """Move the clock to noon (15:00 UTC) of TODAY + offset days."""

    def move(offset: int) -> date:
        frozen_time.move_to(NOW + timedelta(days=offset))
        return TODAY + timedelta(days=offset)

    return move


@pytest.fixture
def character(user, at):
    at(-30)
    character = make_character(user)
    at(0)
    return character


def complete(user, task, day):
    return complete_occurrence(user, CompletionRequest(occurrence_key(task, day))).completion


def milestone_keys(character) -> list[str]:
    return sorted(
        RewardGrant.objects.filter(
            character=character,
            source_type=RewardSource.STREAK_MILESTONE,
            kind=RewardKind.GRANT,
            reversal__isnull=True,
        ).values_list("source_key", flat=True)
    )


class TestTaskStreaks:
    def test_three_days_in_a_row_pay_each_milestone_once(self, user, character, at):
        at(-5)
        task = make_task(user, difficulty=3, recurrence=daily(TODAY - timedelta(days=5)))
        for offset in (-2, -1, 0):
            complete(user, task, at(offset))

        start = (TODAY - timedelta(days=2)).isoformat()
        assert milestone_keys(character) == [f"daily:{start}:3", f"task:{task.id}:{start}:3"]
        character.refresh_from_db()
        assert character.gold == 3 * MEDIUM.gold + TASK_3.gold + DAILY_3.gold

    def test_re_evaluating_does_not_pay_again(self, user, character, at):
        at(-2)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=2)))
        for offset in (-2, -1, 0):
            completion = complete(user, task, at(offset))

        streaks.evaluate_streaks(Character.objects.get(), RULESET_V2, task.id, completion.id)

        assert len(milestone_keys(character)) == 2

    def test_selected_weekdays_do_not_break_on_off_days(self, user, character, at):
        # TODAY is Thursday Nov 12; Mon/Wed/Fri instances: Nov 6 (Fri), 9 (Mon), 11 (Wed).
        at(-7)
        task = make_task(user, recurrence=weekly(TODAY - timedelta(days=7), (0, 2, 4)))
        for offset in (-6, -3, -1):
            complete(user, task, at(offset))
        at(0)  # Thursday: no instance today

        daily_status, per_task = streaks.streak_summary(Character.objects.get(), RULESET_V2)

        assert per_task[0].status.current == 3
        assert daily_status.current == 3  # days without tasks are neutral

    def test_a_missed_instance_breaks_the_streak(self, user, character, at):
        at(-3)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=3)))
        complete(user, task, at(-3))
        complete(user, task, at(-1))  # -2 missed

        _, per_task = streaks.streak_summary(Character.objects.get(), RULESET_V2)

        assert per_task[0].status.current == 1
        assert per_task[0].status.longest == 1

    def test_streak_continues_across_a_schedule_revision(self, user, character, at):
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

        _, per_task = streaks.streak_summary(Character.objects.get(), RULESET_V2)

        assert per_task[0].status.current == 4

    def test_reopening_reverses_the_milestone_it_reached(self, user, character, at):
        at(-2)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=2)))
        for offset in (-2, -1):
            complete(user, task, at(offset))
        complete(user, task, at(0))

        reopen_occurrence(user, occurrence_key(task, TODAY))

        assert milestone_keys(character) == []
        reversed_milestones = RewardGrant.objects.filter(
            kind=RewardKind.REVERSAL, source_type=RewardSource.STREAK_MILESTONE
        )
        assert reversed_milestones.count() == 2
        record = StreakRecord.objects.get(character=character, task=task)
        assert record.longest == 3  # a historical achievement is kept

    def test_rebuilding_after_a_reopen_pays_again_once(self, user, character, at):
        at(-2)
        task = make_task(user, recurrence=daily(TODAY - timedelta(days=2)))
        for offset in (-2, -1, 0):
            complete(user, task, at(offset))
        reopen_occurrence(user, occurrence_key(task, TODAY))

        complete(user, task, TODAY)

        assert len(milestone_keys(character)) == 2
        assert RewardGrant.objects.filter(source_type=RewardSource.STREAK_MILESTONE).count() == 6


class TestDailyStreaks:
    def test_a_day_counts_only_when_every_task_is_done(self, user, character, at):
        at(-1)
        first = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        second = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        complete(user, first, at(-1))
        complete(user, second, TODAY - timedelta(days=1))
        complete(user, first, at(0))

        daily_status, _ = streaks.streak_summary(Character.objects.get(), RULESET_V2)
        assert daily_status.current == 1  # yesterday perfect; today still open

        complete(user, second, TODAY)
        daily_status, _ = streaks.streak_summary(Character.objects.get(), RULESET_V2)
        assert daily_status.current == 2

    def test_a_late_completion_does_not_repair_the_day(self, user, character, at):
        at(-2)
        overdue = make_task(user, due_date=TODAY - timedelta(days=1))
        steady = make_task(user, recurrence=daily(TODAY - timedelta(days=2)))
        complete(user, steady, at(-2))
        complete(user, steady, at(-1))
        complete(user, steady, at(0))
        complete(user, overdue, TODAY - timedelta(days=1))  # done a day late

        daily_status, _ = streaks.streak_summary(Character.objects.get(), RULESET_V2)

        assert daily_status.current == 1  # yesterday failed; only today counts

    def test_archiving_an_unfinished_task_does_not_buy_a_perfect_day(self, user, character, at):
        at(-1)
        kept = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        dropped = make_task(user, recurrence=daily(TODAY - timedelta(days=1)))
        complete(user, kept, at(-1))
        complete(user, dropped, TODAY - timedelta(days=1))
        complete(user, kept, at(0))

        set_task_archived(dropped, archived=True)  # today's instance left undone

        daily_status, _ = streaks.streak_summary(Character.objects.get(), RULESET_V2)
        assert daily_status.current == 1

    def test_days_without_tasks_are_neutral(self, user, character, at):
        at(-14)
        task = make_task(user, recurrence=weekly(TODAY - timedelta(days=14), (3,)))  # Thursdays
        for offset in (-14, -7, 0):
            complete(user, task, at(offset))

        daily_status, _ = streaks.streak_summary(Character.objects.get(), RULESET_V2)

        assert daily_status.current == 3


class TestStreakApi:
    def test_summary_lists_daily_and_recurring_task_streaks(self, user, auth_client, character, at):
        at(-1)
        task = make_task(user, title="Read", recurrence=daily(TODAY - timedelta(days=1)))
        make_task(user, title="One-off", due_date=TODAY)
        complete(user, task, at(-1))
        at(0)

        body = auth_client.get(reverse("character-streaks")).json()

        assert body["daily"]["current"] == 1  # yesterday perfect; today still open
        assert [t["task_title"] for t in body["tasks"]] == ["Read"]
        assert body["tasks"][0]["current"] == 1
        assert body["tasks"][0]["next_milestone"] == {"length": 3, "gold": TASK_3.gold}

    def test_requires_a_character(self, auth_client):
        assert auth_client.get(reverse("character-streaks")).status_code == 404
