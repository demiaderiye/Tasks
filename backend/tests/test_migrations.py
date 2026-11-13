"""The materialized → virtual occurrence migrations (tasks 0003-0005) on realistic data.

Builds pre-refactor rows at migration 0002 (occurrences, completions including a
complete/reopen/complete cycle, cancelled tombstones, reward grants), migrates forward
and checks that nothing was lost or re-identified.
"""

import importlib
from datetime import UTC, date, datetime, time

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from apps.accounts.models import User
from apps.progression.models import RewardGrant
from apps.tasks.models import LegacyTaskOccurrence, Task, TaskCompletion, TaskSchedule
from apps.tasks.occurrences import occurrence_for_key, resolve_occurrence_key

pytestmark = pytest.mark.django_db(transaction=True)

CREATED = datetime(2026, 11, 1, 9, tzinfo=UTC)
backfill_module = importlib.import_module("apps.tasks.migrations.0004_backfill_schedules")


def latest():
    return MigrationExecutor(connection).loader.graph.leaf_nodes()


def with_tasks_at(name):
    """Every app at its latest migration except ``tasks``, pinned to ``name``."""
    return [node for node in latest() if node[0] != "tasks"] + [("tasks", name)]


def migrate_to(targets):
    executor = MigrationExecutor(connection)
    executor.migrate(targets)
    executor.loader.build_graph()
    return executor.loader.project_state(targets).apps


@pytest.fixture
def legacy_data():
    """Pre-refactor rows created with the 0002 model state; always restores the schema."""
    old = migrate_to(with_tasks_at("0002_task_reminders"))
    try:
        yield _build_legacy_rows(old)
    finally:
        migrate_to(latest())


def _build_legacy_rows(apps):
    user_model = apps.get_model("accounts", "User")
    task_model = apps.get_model("tasks", "Task")
    rule_model = apps.get_model("tasks", "TaskRecurrenceRule")
    occurrence_model = apps.get_model("tasks", "TaskOccurrence")
    completion_model = apps.get_model("tasks", "TaskCompletion")
    character_model = apps.get_model("progression", "Character")
    grant_model = apps.get_model("progression", "RewardGrant")

    user = user_model.objects.create(email="legacy@example.com")
    one_time = task_model.objects.create(
        user=user, title="Bill", timezone="UTC", due_date=date(2026, 11, 10), due_time=time(9)
    )
    undated = task_model.objects.create(user=user, title="Someday", timezone="UTC")
    daily = task_model.objects.create(user=user, title="Run", timezone="America/Chicago")
    task_model.objects.filter(pk__in=[one_time.pk, undated.pk, daily.pk]).update(created_at=CREATED)
    rule_model.objects.create(
        task=daily,
        frequency="daily",
        start_date=date(2026, 11, 1),
        generated_until=date(2026, 12, 1),
    )

    bill = occurrence_model.objects.create(task=one_time, scheduled_for=date(2026, 11, 10))
    someday = occurrence_model.objects.create(task=undated)
    runs = {
        day: occurrence_model.objects.create(task=daily, scheduled_for=date(2026, 11, day))
        for day in (1, 2, 3)
    }
    tombstone = occurrence_model.objects.create(
        task=daily, scheduled_for=date(2026, 11, 4), is_cancelled=True
    )

    def complete(occurrence, at, reopened=None):
        return completion_model.objects.create(
            occurrence=occurrence, completed_at=at, source="online", reopened_at=reopened
        )

    reopened = complete(
        bill, datetime(2026, 11, 10, 10, tzinfo=UTC), CREATED.replace(day=10, hour=11)
    )
    active_bill = complete(bill, datetime(2026, 11, 10, 12, tzinfo=UTC))
    run_done = complete(runs[2], datetime(2026, 11, 2, 15, tzinfo=UTC))
    someday_done = complete(someday, datetime(2026, 11, 5, 8, tzinfo=UTC))

    character = character_model.objects.create(
        user=user, name="Aria", character_class="warrior", ruleset_version=1, total_xp=50, gold=20
    )
    grant = grant_model.objects.create(
        character=character,
        kind="grant",
        source_type="task_completion",
        task_completion=run_done,
        ruleset_version=1,
        character_xp=50,
        gold=20,
        level_before=1,
        level_after=1,
    )
    return {
        "user_id": user.pk,
        "tasks": {"one_time": one_time.pk, "undated": undated.pk, "daily": daily.pk},
        "completions": {
            "reopened": (reopened.pk, reopened.completed_at, reopened.reopened_at),
            "active_bill": (active_bill.pk, active_bill.completed_at, None),
            "run_done": (run_done.pk, run_done.completed_at, None),
            "someday_done": (someday_done.pk, someday_done.completed_at, None),
        },
        "legacy_ids": {"bill": bill.pk, "run2": runs[2].pk, "tombstone": tombstone.pk},
        "grant_id": grant.pk,
        "occurrence_count": occurrence_model.objects.count(),
    }


def test_forward_migration_preserves_every_completion_and_reward(legacy_data):
    migrate_to(latest())
    tasks = legacy_data["tasks"]

    # One schedule version per task, describing its current schedule.
    bill_schedule = TaskSchedule.objects.get(task_id=tasks["one_time"])
    assert (bill_schedule.kind, bill_schedule.due_date, bill_schedule.due_time) == (
        "one_time",
        date(2026, 11, 10),
        time(9),
    )
    run_schedule = TaskSchedule.objects.get(task_id=tasks["daily"])
    assert (run_schedule.kind, run_schedule.frequency, run_schedule.timezone) == (
        "recurring",
        "daily",
        "America/Chicago",
    )
    assert run_schedule.effective_from == date(2026, 11, 1)  # first known occurrence
    assert run_schedule.created_at == CREATED

    # Same completion rows: ids, timestamps, reopen state; now with stable identity.
    expected_keys = {
        "reopened": "2026-11-10",
        "active_bill": "2026-11-10",
        "run_done": "2026-11-02",
        "someday_done": "undated:1",
    }
    for name, (pk, completed_at, reopened_at) in legacy_data["completions"].items():
        completion = TaskCompletion.objects.get(pk=pk)
        assert completion.completed_at == completed_at
        assert completion.reopened_at == reopened_at
        assert completion.occurrence_key == expected_keys[name]
        assert completion.schedule.version == 1
        assert completion.legacy_occurrence_id is not None
    assert TaskCompletion.objects.count() == 4

    # Reward relationships untouched; legacy rows kept for audit and old IDs.
    assert (
        RewardGrant.objects.get(pk=legacy_data["grant_id"]).task_completion_id
        == (legacy_data["completions"]["run_done"][0])
    )
    assert LegacyTaskOccurrence.objects.count() == legacy_data["occurrence_count"]


def test_migrated_history_reads_through_virtual_occurrences(legacy_data):
    migrate_to(latest())
    user = User.objects.get(pk=legacy_data["user_id"])
    daily = Task.objects.prefetch_related("schedules").get(pk=legacy_data["tasks"]["daily"])

    # A queued operation from an old client still resolves to the same logical instance.
    key = resolve_occurrence_key(user, str(legacy_data["legacy_ids"]["run2"]))
    occurrence = occurrence_for_key(daily, key, today=date(2026, 11, 12))

    assert str(key) == f"{daily.id}:2026-11-02"
    assert occurrence is not None
    assert occurrence.completion_id == legacy_data["completions"]["run_done"][0]


def test_backfill_is_idempotent(legacy_data):
    apps = migrate_to(with_tasks_at("0004_backfill_schedules"))

    backfill_module.backfill(apps, None)  # a retried run

    assert apps.get_model("tasks", "TaskSchedule").objects.count() == 3
    completion = apps.get_model("tasks", "TaskCompletion")
    assert not completion.objects.filter(task__isnull=True).exists()


def test_backfill_can_be_reversed_before_the_destructive_step(legacy_data):
    migrate_to(with_tasks_at("0004_backfill_schedules"))

    apps = migrate_to(with_tasks_at("0003_task_schedules"))

    assert not apps.get_model("tasks", "TaskSchedule").objects.exists()
    assert apps.get_model("tasks", "TaskCompletion").objects.count() == 4
