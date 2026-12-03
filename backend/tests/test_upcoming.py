"""Upcoming: future occurrences in a bounded local-date range (GET /occurrences/upcoming/)."""

from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from apps.tasks import config
from apps.tasks.models import TaskPriority
from apps.tasks.recurrence import Frequency
from apps.tasks.services import RecurrenceInput, set_task_archived, update_task
from tests.conftest import TODAY
from tests.factories import (
    TaskCategoryFactory,
    complete,
    daily,
    make_task,
    occurrence_key,
    task_input_for,
    weekly,
)

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

UPCOMING_URL = reverse("occurrence-upcoming")
TOMORROW = TODAY + timedelta(days=1)


def days(offset: int) -> date:
    return TODAY + timedelta(days=offset)


def get_upcoming(client, **params):
    return client.get(UPCOMING_URL, {key: str(value) for key, value in params.items()})


def listed(response) -> list[tuple[str, str]]:
    assert response.status_code == 200, response.json()
    return [
        (entry["task"]["title"], entry["scheduled_for"]) for entry in response.json()["results"]
    ]


def dates_of(response) -> list[str]:
    return [scheduled_for for _, scheduled_for in listed(response)]


def iso(*offsets: int) -> list[str]:
    return [days(offset).isoformat() for offset in offsets]


class TestRange:
    def test_default_is_the_next_seven_days_without_today(self, user, auth_client):
        make_task(user, title="Daily", recurrence=daily(TODAY))

        assert dates_of(get_upcoming(auth_client)) == iso(1, 2, 3, 4, 5, 6, 7)

    def test_tomorrow(self, user, auth_client):
        make_task(user, title="Daily", recurrence=daily(TODAY))

        response = get_upcoming(auth_client, start=TOMORROW, end=TOMORROW)

        assert dates_of(response) == iso(1)

    def test_next_thirty_days_reaches_the_horizon(self, user, auth_client):
        make_task(user, title="Daily", recurrence=daily(TODAY))

        response = get_upcoming(auth_client, start=TOMORROW, end=days(30), page_size=100)

        assert dates_of(response) == iso(*range(1, 31))

    def test_boundaries_are_inclusive_local_dates(self, user, auth_client):
        for offset in (1, 3, 5, 6):
            make_task(user, title=f"Due +{offset}", due_date=days(offset))

        response = get_upcoming(auth_client, start=days(3), end=days(5))

        assert listed(response) == [("Due +3", iso(3)[0]), ("Due +5", iso(5)[0])]

    def test_start_alone_gets_a_seven_day_range(self, user, auth_client):
        make_task(user, title="Daily", recurrence=daily(TODAY))

        assert dates_of(get_upcoming(auth_client, start=days(10))) == iso(*range(10, 17))

    def test_default_end_stops_at_the_horizon(self, user, auth_client):
        make_task(user, title="Daily", recurrence=daily(TODAY))

        assert dates_of(get_upcoming(auth_client, start=days(28))) == iso(28, 29, 30)

    def test_today_only_when_asked_for(self, user, auth_client):
        make_task(user, title="Due today", due_date=TODAY)

        assert listed(get_upcoming(auth_client)) == []
        response = get_upcoming(auth_client, start=TODAY, end=TODAY)
        assert listed(response) == [("Due today", TODAY.isoformat())]
        assert response.json()["results"][0]["state"] == "due_today"

    def test_overdue_occurrences_are_never_upcoming(self, user, auth_client, frozen_time):
        frozen_time.move_to(datetime(2026, 11, 10, 15, tzinfo=UTC))
        make_task(user, title="Late", due_date=days(-1))
        make_task(user, title="Daily", recurrence=daily(days(-2)))
        frozen_time.move_to(datetime(2026, 11, 12, 15, tzinfo=UTC))

        response = get_upcoming(auth_client, start=TODAY, end=days(1))

        assert listed(response) == [("Daily", iso(0)[0]), ("Daily", iso(1)[0])]

    @pytest.mark.parametrize(
        ("params", "field"),
        [
            ({"start": days(-1)}, "start"),
            ({"end": days(config.OCCURRENCE_WINDOW_DAYS + 1)}, "end"),
            ({"start": TOMORROW, "end": days(config.OCCURRENCE_WINDOW_DAYS + 1)}, "end"),
            ({"start": days(5), "end": days(3)}, "end"),
            ({"start": "next-week"}, "start"),
            ({"priority": 9}, "priority"),
            ({"status": "archived"}, "status"),
            ({"category": "not-a-uuid"}, "category"),
        ],
    )
    def test_invalid_or_excessive_ranges_are_rejected(self, auth_client, params, field):
        response = get_upcoming(auth_client, **params)

        assert response.status_code == 400
        error = response.json()["error"]
        assert error["code"] == "validation_error"
        assert field in error["details"]

    def test_requires_authentication(self, api_client):
        assert api_client.get(UPCOMING_URL).status_code == 401


class TestOccurrences:
    def test_one_time_task_with_its_key_and_task_summary(self, user, auth_client):
        category = TaskCategoryFactory(user=user)
        task = make_task(
            user,
            title="Dentist",
            due_date=days(3),
            due_time=time(9, 30),
            category=category,
            priority=TaskPriority.HIGH,
            difficulty=4,
        )

        [entry] = get_upcoming(auth_client).json()["results"]

        assert entry["id"] == occurrence_key(task, days(3))
        assert entry["state"] == "upcoming"
        assert entry["scheduled_for"] == days(3).isoformat()
        assert entry["due_at"] == "2026-11-15T09:30:00Z"
        assert entry["completion_id"] is None
        assert entry["task"] == {
            "id": str(task.id),
            "title": "Dentist",
            "category": str(category.id),
            "priority": TaskPriority.HIGH,
            "difficulty": 4,
        }

    def test_weekly_task(self, user, auth_client):
        # Next 7 days: Fri Nov 13 … Thu Nov 19 → Monday 16th and Wednesday 18th.
        make_task(user, title="Gym", recurrence=weekly(TODAY, (0, 2)))

        assert dates_of(get_upcoming(auth_client)) == ["2026-11-16", "2026-11-18"]

    def test_monthly_task(self, user, auth_client):
        make_task(
            user,
            title="Rent",
            recurrence=RecurrenceInput(Frequency.MONTHLY, start_date=TODAY, month_day=1),
        )

        response = get_upcoming(auth_client, end=days(30))

        assert dates_of(response) == ["2026-12-01"]

    @pytest.mark.parametrize(
        ("recurrence", "expected"),
        [
            (daily(TODAY, interval=3), iso(3, 6, 9)),
            # Every 2 weeks on Monday, counted from the start week (Nov 9): Nov 23, not 16.
            (weekly(TODAY, (0,), interval=2), ["2026-11-23"]),
            (daily(TODAY, end_date=days(2)), iso(1, 2)),
            (daily(days(8)), iso(8, 9, 10, 11)),
        ],
        ids=["every-3-days", "every-2-weeks", "end-date", "future-start"],
    )
    def test_custom_recurrence(self, user, auth_client, recurrence, expected):
        make_task(user, title="Custom", recurrence=recurrence)

        # Tomorrow through Monday Nov 23.
        assert dates_of(get_upcoming(auth_client, end=days(11))) == expected

    def test_undated_one_time_tasks_are_not_scheduled(self, user, auth_client):
        make_task(user, title="Someday")

        assert listed(get_upcoming(auth_client)) == []

    def test_sorted_by_date_then_due_time_untimed_last(self, user, auth_client):
        make_task(user, title="Untimed", due_date=days(2))
        make_task(user, title="Evening", due_date=days(2), due_time=time(19, 0))
        make_task(user, title="Morning", due_date=days(2), due_time=time(7, 0))
        make_task(user, title="Earlier day", due_date=days(1), due_time=time(23, 0))

        assert [title for title, _ in listed(get_upcoming(auth_client))] == [
            "Earlier day",
            "Morning",
            "Evening",
            "Untimed",
        ]

    def test_higher_priority_first_within_each_date(self, user, auth_client):
        make_task(
            user, title="Day 2 low", due_date=days(2), due_time=time(6), priority=TaskPriority.LOW
        )
        make_task(user, title="Day 2 urgent", due_date=days(2), priority=TaskPriority.URGENT)
        make_task(user, title="Day 1 low", due_date=days(1), priority=TaskPriority.LOW)
        make_task(user, title="Day 1 high", due_date=days(1), priority=TaskPriority.HIGH)
        make_task(user, title="Day 1 high", due_date=days(1), priority=TaskPriority.HIGH)

        response = get_upcoming(auth_client)

        assert [title for title, _ in listed(response)] == [
            "Day 1 high",
            "Day 1 high",
            "Day 1 low",
            "Day 2 urgent",
            "Day 2 low",
        ]
        # Equal tasks are ordered by their occurrence key, so pages never swap them.
        ids = [entry["id"] for entry in response.json()["results"][:2]]
        assert ids == sorted(ids)

    def test_paginated_like_other_lists(self, user, auth_client):
        make_task(user, title="Daily", recurrence=daily(TODAY))

        body = get_upcoming(auth_client, end=days(30), page_size=10).json()

        assert body["count"] == 30
        assert len(body["results"]) == 10
        assert body["next"] is not None


class TestFilters:
    def test_category_and_priority(self, user, auth_client):
        work = TaskCategoryFactory(user=user)
        make_task(
            user, title="Work high", due_date=days(1), category=work, priority=TaskPriority.HIGH
        )
        make_task(
            user, title="Work low", due_date=days(1), category=work, priority=TaskPriority.LOW
        )
        make_task(user, title="Home high", due_date=days(1), priority=TaskPriority.HIGH)

        assert sorted(t for t, _ in listed(get_upcoming(auth_client, category=work.id))) == [
            "Work high",
            "Work low",
        ]
        by_priority = get_upcoming(auth_client, priority=TaskPriority.HIGH)
        assert sorted(t for t, _ in listed(by_priority)) == ["Home high", "Work high"]
        both = get_upcoming(auth_client, category=work.id, priority=TaskPriority.HIGH)
        assert listed(both) == [("Work high", iso(1)[0])]

    def test_one_time_versus_recurring(self, user, auth_client):
        make_task(user, title="Once", due_date=days(1))
        make_task(user, title="Daily", recurrence=daily(TODAY))

        recurring = get_upcoming(auth_client, end=days(1), recurring="true")
        one_time = get_upcoming(auth_client, end=days(1), recurring="false")
        both = get_upcoming(auth_client, end=days(1))

        assert listed(recurring) == [("Daily", iso(1)[0])]
        assert listed(one_time) == [("Once", iso(1)[0])]
        assert len(listed(both)) == 2

    def test_completed_occurrences_only_when_requested(self, user, auth_client):
        done_early = make_task(user, title="Done early", due_date=days(2))
        make_task(user, title="Open", due_date=days(2))
        complete(user, done_early, days(2))  # one-time tasks may be completed early

        default = get_upcoming(auth_client)
        completed = get_upcoming(auth_client, status="completed")
        everything = get_upcoming(auth_client, status="all")

        assert listed(default) == [("Open", iso(2)[0])]
        assert listed(completed) == [("Done early", iso(2)[0])]
        [entry] = completed.json()["results"]
        assert entry["state"] == "completed"
        assert entry["completion_id"] is not None
        assert sorted(t for t, _ in listed(everything)) == ["Done early", "Open"]

    def test_reopened_occurrence_is_open_again(self, user, auth_client):
        task = make_task(user, title="Reopened", due_date=days(2))
        complete(user, task, days(2))
        auth_client.post(reverse("occurrence-reopen", args=[occurrence_key(task, days(2))]))

        assert listed(get_upcoming(auth_client)) == [("Reopened", iso(2)[0])]
        assert listed(get_upcoming(auth_client, status="completed")) == []

    def test_archived_tasks_have_no_upcoming_occurrences(self, user, auth_client):
        archived = make_task(user, title="Archived", recurrence=daily(TODAY))
        set_task_archived(archived, archived=True)

        assert listed(get_upcoming(auth_client, status="all")) == []

    def test_only_the_users_own_tasks(self, user, auth_client, other_user, other_client):
        make_task(user, title="Mine", due_date=days(1))
        theirs = TaskCategoryFactory(user=other_user)
        make_task(other_user, title="Theirs", due_date=days(1), category=theirs)

        assert listed(get_upcoming(auth_client)) == [("Mine", iso(1)[0])]
        # Filtering by someone else's category reveals nothing (not even an error).
        assert listed(get_upcoming(auth_client, category=theirs.id)) == []
        assert listed(get_upcoming(other_client)) == [("Theirs", iso(1)[0])]


class TestScheduleChanges:
    def test_revision_today_changes_every_future_date(self, user, auth_client, frozen_time):
        frozen_time.move_to(datetime(2026, 11, 10, 15, tzinfo=UTC))
        task = make_task(user, title="Habit", recurrence=daily(days(-2)))
        frozen_time.move_to(datetime(2026, 11, 12, 15, tzinfo=UTC))
        update_task(task, task_input_for(task, recurrence=weekly(TODAY, (0,))))

        response = get_upcoming(auth_client, start=TODAY, end=days(13))

        # Thursday (today) is no longer generated; only the new version's Mondays.
        assert dates_of(response) == ["2026-11-16", "2026-11-23"]
        assert {entry["schedule_version"] for entry in response.json()["results"]} == {2}

    def test_moved_one_time_date(self, user, auth_client):
        task = make_task(user, title="Call", due_date=days(2))
        update_task(task, task_input_for(task, due_date=days(5)))

        assert listed(get_upcoming(auth_client)) == [("Call", iso(5)[0])]

    def test_recurring_to_one_time(self, user, auth_client):
        task = make_task(user, title="Flexible", recurrence=daily(TODAY))
        update_task(task, task_input_for(task, recurrence=None, due_date=days(4)))

        response = get_upcoming(auth_client, recurring="false")

        assert listed(response) == [("Flexible", iso(4)[0])]
        assert listed(get_upcoming(auth_client, recurring="true")) == []


class TestTimezones:
    def test_range_follows_the_users_local_date(self, user, auth_client):
        # 15:00 UTC on Nov 12 is already Nov 13 in Kiritimati (UTC+14).
        user.settings.timezone = "Pacific/Kiritimati"
        user.settings.save()
        make_task(user, title="Daily", recurrence=daily(TODAY))

        dates = dates_of(get_upcoming(auth_client))

        assert dates[0] == "2026-11-14"
        assert dates[-1] == "2026-11-20"
        with_today = get_upcoming(auth_client, start="2026-11-13", end="2026-11-13")
        assert with_today.json()["results"][0]["state"] == "due_today"
        assert get_upcoming(auth_client, start=TODAY).status_code == 400  # past locally

    def test_dst_change_keeps_one_occurrence_per_day(self, user, auth_client, frozen_time):
        # US daylight time ends on Sunday 2026-11-01 at 02:00 in Chicago.
        frozen_time.move_to(datetime(2026, 10, 28, 15, tzinfo=UTC))
        user.settings.timezone = "America/Chicago"
        user.settings.save()
        task = make_task(
            user, title="Walk", recurrence=daily(date(2026, 10, 28)), due_time=time(7, 30)
        )

        results = get_upcoming(auth_client).json()["results"]

        assert [entry["scheduled_for"] for entry in results] == [
            f"2026-{day}" for day in ("10-29", "10-30", "10-31", "11-01", "11-02", "11-03", "11-04")
        ]
        assert [entry["id"] for entry in results][3] == occurrence_key(task, date(2026, 11, 1))
        due = {entry["scheduled_for"]: entry["due_at"] for entry in results}
        assert due["2026-10-31"] == "2026-10-31T12:30:00Z"  # CDT, UTC-5
        assert due["2026-11-01"] == "2026-11-01T13:30:00Z"  # CST, UTC-6


class TestPerformance:
    def test_query_count_does_not_grow_with_tasks_or_occurrences(self, user, auth_client):
        def queries_with(task_count: int) -> int:
            category = TaskCategoryFactory(user=user)
            for _ in range(task_count):
                make_task(user, recurrence=daily(TODAY), category=category)
                make_task(user, due_date=days(2), category=category)
            with CaptureQueriesContext(connection) as captured:
                assert get_upcoming(auth_client, end=days(30), page_size=200).status_code == 200
            return len(captured)

        assert queries_with(1) == queries_with(10)

    def test_writes_nothing(self, user, auth_client):
        make_task(user, recurrence=daily(TODAY))

        with CaptureQueriesContext(connection) as captured:
            get_upcoming(auth_client, end=days(30))

        statements = [query["sql"].split()[0].upper() for query in captured]
        assert set(statements) <= {"SELECT", "SAVEPOINT", "RELEASE"}


def test_task_summary_reflects_current_task_fields(user, auth_client):
    task = make_task(user, title="Old title", recurrence=daily(TODAY))
    update_task(task, replace(task_input_for(task), title="New title"))

    titles = {title for title, _ in listed(get_upcoming(auth_client))}

    assert titles == {"New title"}
