"""Weekly completion rate (GET /weekly-completion/): scheduled occurrences of a week that
are completed, counted through today in the current week."""

from datetime import UTC, date, datetime, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from apps.tasks import config
from apps.tasks.services import set_task_archived, update_task
from apps.tasks.streaks import streak_summary
from apps.tasks.weekly_completion import week_start_of
from tests.conftest import TODAY
from tests.factories import complete, daily, make_task, occurrence_key, task_input_for, weekly

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

URL = reverse("weekly-completion")
# TODAY is Thursday 2026-11-12, so the current week is Mon Nov 9 … Sun Nov 15.
MONDAY = date(2026, 11, 9)


def day(offset: int) -> date:
    """MONDAY + offset days."""
    return MONDAY + timedelta(days=offset)


def evening(of: date) -> datetime:
    return datetime(of.year, of.month, of.day, 18, tzinfo=UTC)


@pytest.fixture
def on(frozen_time):
    """Move the clock to 15:00 UTC on ``of``; return to TODAY with ``on(TODAY)``."""

    def move(of: date) -> None:
        frozen_time.move_to(datetime(of.year, of.month, of.day, 15, tzinfo=UTC))

    return move


def weekly_rate(client, **params) -> dict:
    response = client.get(URL, {key: str(value) for key, value in params.items()})
    assert response.status_code == 200, response.json()
    return response.json()


def totals(body: dict) -> tuple[int, int, int | None]:
    return body["scheduled"], body["completed"], body["completion_percent"]


def per_day(body: dict) -> dict[str, tuple[int, int]]:
    return {entry["date"]: (entry["scheduled"], entry["completed"]) for entry in body["days"]}


def daily_from_monday(user, on, title: str = "Daily"):
    on(MONDAY)
    task = make_task(user, title=title, recurrence=daily(MONDAY))
    on(TODAY)
    return task


class TestCurrentWeek:
    def test_all_completed(self, user, auth_client, on):
        task = daily_from_monday(user, on)
        for offset in range(3):  # Monday … Wednesday, then today (Thursday) now
            complete(user, task, day(offset), completed_at=evening(day(offset)))
        complete(user, task, TODAY)

        body = weekly_rate(auth_client)

        assert totals(body) == (4, 4, 100)

    def test_some_completed(self, user, auth_client, on):
        task = daily_from_monday(user, on)
        complete(user, task, day(0), completed_at=evening(day(0)))
        complete(user, task, day(2), completed_at=evening(day(2)))

        body = weekly_rate(auth_client)

        assert totals(body) == (4, 2, 50)
        assert per_day(body) == {
            "2026-11-09": (1, 1),
            "2026-11-10": (1, 0),
            "2026-11-11": (1, 1),
            "2026-11-12": (1, 0),
        }

    def test_none_completed_is_zero_not_no_data(self, user, auth_client, on):
        daily_from_monday(user, on)

        assert totals(weekly_rate(auth_client)) == (4, 0, 0)

    def test_nothing_scheduled_is_no_data(self, user, auth_client):
        make_task(user, title="Someday")  # undated: never scheduled on a day

        body = weekly_rate(auth_client)

        assert totals(body) == (0, 0, None)
        assert list(per_day(body).values()) == [(0, 0)] * 4

    def test_future_days_are_not_in_the_denominator(self, user, auth_client, on):
        daily_from_monday(user, on)
        saturday = make_task(user, title="Saturday errand", due_date=day(5))
        complete(user, saturday, day(5))  # completed early: still not counted yet

        body = weekly_rate(auth_client)

        assert body["week_start"] == "2026-11-09"
        assert body["week_end"] == "2026-11-15"
        assert body["counted_through"] == TODAY.isoformat()
        assert totals(body) == (4, 0, 0)
        assert list(per_day(body)) == [day(offset).isoformat() for offset in range(4)]

    def test_todays_open_occurrences_count(self, user, auth_client):
        done = make_task(user, title="Done", due_date=TODAY)
        make_task(user, title="Still open", due_date=TODAY)
        complete(user, done, TODAY)

        assert totals(weekly_rate(auth_client)) == (2, 1, 50)

    def test_rounds_down_so_100_means_everything_done(self, user, auth_client):
        tasks = [make_task(user, title=f"Task {n}", due_date=TODAY) for n in range(3)]
        complete(user, tasks[0], TODAY)
        complete(user, tasks[1], TODAY)

        assert totals(weekly_rate(auth_client)) == (3, 2, 66)

    def test_tasks_added_mid_week_have_no_backlog(self, user, auth_client, on):
        on(day(2))
        make_task(user, title="Since Wednesday", recurrence=daily(MONDAY))
        on(TODAY)

        assert totals(weekly_rate(auth_client)) == (2, 0, 0)


class TestCounting:
    def test_recurring_tasks_count_each_occurrence(self, user, auth_client, on):
        on(MONDAY)
        task = make_task(user, title="Gym", recurrence=weekly(MONDAY, (0, 2, 4)))
        on(TODAY)
        complete(user, task, day(0), completed_at=evening(day(0)))

        body = weekly_rate(auth_client)

        # Monday and Wednesday so far; Friday is in the future.
        assert totals(body) == (2, 1, 50)
        assert per_day(body)["2026-11-10"] == (0, 0)

    def test_duplicate_completions_count_once(self, user, auth_client):
        task = make_task(user, title="Once", due_date=TODAY)
        url = reverse("occurrence-complete", args=[occurrence_key(task, TODAY)])

        first = auth_client.post(url)
        retry = auth_client.post(url)

        assert (first.status_code, retry.status_code) == (201, 200)
        assert totals(weekly_rate(auth_client)) == (1, 1, 100)

    def test_reopened_completion_is_not_completed(self, user, auth_client):
        task = make_task(user, title="Reopened", due_date=TODAY)
        complete(user, task, TODAY)
        auth_client.post(reverse("occurrence-reopen", args=[occurrence_key(task, TODAY)]))

        assert totals(weekly_rate(auth_client)) == (1, 0, 0)

    def test_late_completion_counts_for_its_scheduled_day(self, user, auth_client):
        # Unlike the daily streak, which only counts completions made by day's end.
        late = make_task(user, title="Late bill", due_date=day(0))
        complete(user, late, day(0))  # completed on Thursday

        body = weekly_rate(auth_client)

        assert per_day(body)["2026-11-09"] == (1, 1)
        assert totals(body) == (1, 1, 100)
        assert streak_summary(user).daily.current == 0

    def test_archived_task_counts_until_its_archival_day(self, user, auth_client, on):
        task = daily_from_monday(user, on)
        on(day(2))
        set_task_archived(task, archived=True)  # Wednesday
        on(TODAY)

        body = weekly_rate(auth_client)

        assert per_day(body) == {
            "2026-11-09": (1, 0),
            "2026-11-10": (1, 0),
            "2026-11-11": (1, 0),
            "2026-11-12": (0, 0),
        }

    def test_schedule_revision_keeps_past_days(self, user, auth_client, on):
        task = daily_from_monday(user, on)
        complete(user, task, day(0), completed_at=evening(day(0)))
        on(day(2))
        update_task(task, task_input_for(task, recurrence=weekly(day(2), (4,))))  # Fridays
        on(TODAY)

        body = weekly_rate(auth_client)

        # Version 1 still governs Monday and Tuesday; version 2 adds nothing before Friday.
        assert per_day(body) == {
            "2026-11-09": (1, 1),
            "2026-11-10": (1, 0),
            "2026-11-11": (0, 0),
            "2026-11-12": (0, 0),
        }

    def test_only_the_users_own_occurrences(self, user, auth_client, other_user, other_client):
        mine = make_task(user, title="Mine", due_date=TODAY)
        make_task(other_user, title="Theirs", due_date=TODAY)
        make_task(other_user, title="Theirs too", due_date=TODAY)
        complete(user, mine, TODAY)

        assert totals(weekly_rate(auth_client)) == (1, 1, 100)
        assert totals(weekly_rate(other_client)) == (2, 0, 0)


class TestWeeks:
    def test_past_week_counts_every_day(self, user, auth_client, on):
        last_monday = MONDAY - timedelta(days=7)
        on(last_monday)
        task = make_task(user, title="Daily", recurrence=daily(last_monday))
        complete(user, task, last_monday)
        on(last_monday + timedelta(days=6))
        complete(user, task, last_monday + timedelta(days=6))
        on(TODAY)

        body = weekly_rate(auth_client, week_of=last_monday + timedelta(days=3))

        assert body["week_start"] == "2026-11-02"
        assert body["counted_through"] == body["week_end"] == "2026-11-08"
        assert len(body["days"]) == 7
        assert totals(body) == (7, 2, 28)

    @pytest.mark.parametrize(
        ("week_of", "start"),
        [
            (date(2026, 11, 9), date(2026, 11, 9)),  # Monday
            (date(2026, 11, 15), date(2026, 11, 9)),  # Sunday belongs to the same week
            (date(2026, 11, 8), date(2026, 11, 2)),
            (date(2027, 1, 1), date(2026, 12, 28)),  # across a year boundary
        ],
    )
    def test_weeks_start_on_monday(self, week_of, start):
        assert config.WEEK_START_WEEKDAY == 0
        assert week_start_of(week_of) == start

    @pytest.mark.parametrize(
        "week_of",
        [
            "2026-11-16",  # next week
            (MONDAY - timedelta(weeks=config.WEEKLY_COMPLETION_MAX_WEEKS_BACK + 1)).isoformat(),
            "not-a-date",
        ],
    )
    def test_invalid_weeks_are_rejected(self, auth_client, week_of):
        response = auth_client.get(URL, {"week_of": week_of})

        assert response.status_code == 400
        assert "week_of" in response.json()["error"]["details"]

    def test_oldest_allowed_week(self, auth_client):
        oldest = MONDAY - timedelta(weeks=config.WEEKLY_COMPLETION_MAX_WEEKS_BACK)

        assert weekly_rate(auth_client, week_of=oldest)["week_start"] == oldest.isoformat()

    def test_requires_authentication(self, api_client):
        assert api_client.get(URL).status_code == 401


class TestTimezones:
    def test_today_is_the_users_local_date(self, user, auth_client):
        # 15:00 UTC on Thursday is already Friday in Kiritimati (UTC+14).
        user.settings.timezone = "Pacific/Kiritimati"
        user.settings.save()
        make_task(user, title="Friday here", due_date=day(4))

        body = weekly_rate(auth_client)

        assert body["counted_through"] == "2026-11-13"
        assert totals(body) == (1, 0, 0)

    def test_timezone_change_does_not_move_or_duplicate_days(self, user, auth_client, on):
        task = daily_from_monday(user, on)
        complete(user, task, day(1), completed_at=evening(day(1)))
        user.settings.timezone = "America/Los_Angeles"  # 07:00 Thursday there
        user.settings.save()

        body = weekly_rate(auth_client)

        assert body["counted_through"] == TODAY.isoformat()
        assert totals(body) == (4, 1, 25)
        assert per_day(body)["2026-11-10"] == (1, 1)

    def test_week_with_a_dst_change_has_seven_days(self, user, auth_client, on):
        # US daylight time ends on Sunday 2026-11-01 in Chicago (a 25-hour day).
        user.settings.timezone = "America/Chicago"
        user.settings.save()
        dst_monday = date(2026, 10, 26)
        on(dst_monday)
        make_task(user, title="Daily", recurrence=daily(dst_monday))
        on(TODAY)

        body = weekly_rate(auth_client, week_of="2026-11-01")

        assert body["week_start"] == "2026-10-26"
        assert [entry["date"] for entry in body["days"]][-1] == "2026-11-01"
        assert totals(body) == (7, 0, 0)


def test_query_count_does_not_grow_with_tasks(user, auth_client, on):
    def queries_with(task_count: int) -> int:
        on(MONDAY)
        for _ in range(task_count):
            make_task(user, recurrence=daily(MONDAY))
            make_task(user, due_date=day(1))
        on(TODAY)
        with CaptureQueriesContext(connection) as captured:
            weekly_rate(auth_client)
        return len(captured)

    assert queries_with(1) == queries_with(10)
