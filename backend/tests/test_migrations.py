"""Task migrations on realistic data.

- The materialized → virtual occurrence migrations (tasks 0003-0005): builds pre-refactor
  rows at migration 0002 (occurrences, completions including a complete/reopen/complete
  cycle, cancelled tombstones), migrates forward and checks that nothing was lost or
  re-identified.
- Retiring the RPG tables (tasks 0008) on a fresh database and on a copy of an RPG
  database (docs/standalone-split.md).
- Retiring the legacy occurrence table (tasks 0009): an existing database keeps every
  task, schedule version, completion, streak record and sync record.
- Reminder rules (tasks 0010): a task's single reminder_time becomes one time-of-day rule
  and reverses; notification settings leave the server (accounts 0002).

Assertions about a schema that later migrations removed use the historical models of
that migration state, never the current ones.
"""

import importlib
from datetime import UTC, date, datetime, time

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from apps.tasks.models import StreakKind, StreakRecord, Task
from apps.tasks.occurrences import OccurrenceKey, occurrence_for_key

pytestmark = pytest.mark.django_db(transaction=True)

CREATED = datetime(2026, 11, 1, 9, tzinfo=UTC)
BEFORE_LEGACY_REMOVAL = "0008_retire_rpg_tables"
LEGACY_REMOVAL = "0009_retire_legacy_occurrences"
backfill_module = importlib.import_module("apps.tasks.migrations.0004_backfill_schedules")


def latest():
    return MigrationExecutor(connection).loader.graph.leaf_nodes()


def with_tasks_at(name):
    """Every app at its latest migration except ``tasks`` (pinned to ``name``)."""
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
        "occurrence_count": occurrence_model.objects.count(),
    }


def test_forward_migration_preserves_every_completion(legacy_data):
    apps = migrate_to(with_tasks_at(BEFORE_LEGACY_REMOVAL))
    schedule_model = apps.get_model("tasks", "TaskSchedule")
    completion_model = apps.get_model("tasks", "TaskCompletion")
    tasks = legacy_data["tasks"]

    # One schedule version per task, describing its current schedule.
    bill_schedule = schedule_model.objects.get(task_id=tasks["one_time"])
    assert (bill_schedule.kind, bill_schedule.due_date, bill_schedule.due_time) == (
        "one_time",
        date(2026, 11, 10),
        time(9),
    )
    run_schedule = schedule_model.objects.get(task_id=tasks["daily"])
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
        completion = completion_model.objects.get(pk=pk)
        assert completion.completed_at == completed_at
        assert completion.reopened_at == reopened_at
        assert completion.occurrence_key == expected_keys[name]
        assert completion.schedule.version == 1
        assert completion.legacy_occurrence_id is not None
    assert completion_model.objects.count() == 4

    # Until 0009, the materialized rows were kept (to resolve old clients' IDs).
    legacy_model = apps.get_model("tasks", "LegacyTaskOccurrence")
    assert legacy_model.objects.count() == legacy_data["occurrence_count"]


def test_migrated_history_reads_through_virtual_occurrences(legacy_data):
    migrate_to(latest())
    daily = Task.objects.prefetch_related("schedules").get(pk=legacy_data["tasks"]["daily"])

    # Completions keep their stable identity after the legacy rows are gone.
    occurrence = occurrence_for_key(
        daily, OccurrenceKey(daily.id, "2026-11-02"), today=date(2026, 11, 12)
    )

    assert occurrence is not None
    assert occurrence.completion_id == legacy_data["completions"]["run_done"][0]
    assert occurrence.completed_at == legacy_data["completions"]["run_done"][1]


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


# --- Retiring the RPG tables (tasks 0008) ---------------------------------------------

# The subset of the RPG project's progression schema that 0008 reads, plus a table with a
# foreign key into the task tables (as the reward ledger had), created by hand because the
# progression app no longer exists here.
RPG_SCHEMA = """
CREATE TABLE progression_character (
    id bigserial PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES accounts_user (id)
);
CREATE TABLE progression_streakrecord (
    id bigserial PRIMARY KEY,
    character_id bigint NOT NULL REFERENCES progression_character (id),
    kind varchar(8) NOT NULL,
    task_id uuid REFERENCES tasks_task (id),
    longest integer NOT NULL,
    longest_reached_on date,
    updated_at timestamptz NOT NULL
);
CREATE TABLE progression_rewardgrant (
    id uuid PRIMARY KEY,
    character_id bigint NOT NULL REFERENCES progression_character (id),
    task_completion_id uuid REFERENCES tasks_taskcompletion (id)
);
CREATE UNIQUE INDEX streak_record_unique ON progression_streakrecord (character_id, kind, task_id);
"""


def table_exists(name):
    with connection.cursor() as cursor:
        cursor.execute("SELECT to_regclass(%s) IS NOT NULL", [name])
        return cursor.fetchone()[0]


@pytest.fixture
def copied_rpg_database():
    """A database at tasks 0007 that still has RPG tables, as a copy of the RPG project's
    database would after upgrading to this code; always restores the schema."""
    apps = migrate_to(with_tasks_at("0007_streak_records"))
    try:
        user = apps.get_model("accounts", "User").objects.create(email="hero@example.com")
        task = apps.get_model("tasks", "Task").objects.create(user=user, title="Run")
        with connection.cursor() as cursor:
            cursor.execute(RPG_SCHEMA)
            # Two characters (an old inactive one and the current one) with records.
            cursor.execute(
                "INSERT INTO progression_character (id, user_id) VALUES (1, %s), (2, %s)",
                [user.pk, user.pk],
            )
            cursor.execute(
                """INSERT INTO progression_streakrecord
                       (character_id, kind, task_id, longest, longest_reached_on, updated_at)
                   VALUES (1, 'daily', NULL, 9, '2026-10-01', now()),
                          (2, 'daily', NULL, 4, '2026-11-10', now()),
                          (2, 'task', %s, 6, '2026-11-11', now())""",
                [task.pk],
            )
        yield {"user_id": user.pk, "task_id": task.pk}
    finally:
        with connection.cursor() as cursor:
            cursor.execute(
                "DROP TABLE IF EXISTS progression_rewardgrant, progression_streakrecord, "
                "progression_character CASCADE"
            )
        migrate_to(latest())


def test_fresh_database_has_no_rpg_tables():
    assert not table_exists("progression_character")
    assert not table_exists("progression_streakrecord")


def test_copied_rpg_database_keeps_longest_streaks_and_loses_rpg_tables(copied_rpg_database):
    migrate_to(latest())

    records = {
        (record.kind, record.task_id): (record.longest, record.longest_reached_on)
        for record in StreakRecord.objects.filter(user_id=copied_rpg_database["user_id"])
    }
    assert records == {
        # The best value across the user's characters.
        (StreakKind.DAILY, None): (9, date(2026, 10, 1)),
        (StreakKind.TASK, copied_rpg_database["task_id"]): (6, date(2026, 11, 11)),
    }
    for table in ("progression_character", "progression_streakrecord", "progression_rewardgrant"):
        assert not table_exists(table)


# --- Retiring the legacy occurrence table (tasks 0009) -----------------------------------

# Everything 0009 must keep, compared field by field (the removed column aside).
PRESERVED_MODELS = (
    ("accounts", "User"),
    ("tasks", "TaskCategory"),
    ("tasks", "Task"),
    ("tasks", "TaskSchedule"),
    ("tasks", "TaskCompletion"),
    ("tasks", "StreakRecord"),
    ("sync", "SyncOperation"),
)


def snapshot(apps):
    rows = {}
    for app_label, model_name in PRESERVED_MODELS:
        model = apps.get_model(app_label, model_name)
        fields = [
            f.attname for f in model._meta.concrete_fields if f.attname != "legacy_occurrence_id"
        ]
        rows[model_name] = list(model.objects.order_by("pk").values_list(*fields))
    return rows


def column_exists(table, column):
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT 1 FROM information_schema.columns WHERE table_name = %s AND column_name = %s",
            [table, column],
        )
        return cursor.fetchone() is not None


def test_fresh_database_has_no_legacy_occurrence_storage():
    assert not table_exists("tasks_legacytaskoccurrence")
    assert not column_exists("tasks_taskcompletion", "legacy_occurrence_id")
    assert column_exists("tasks_taskcompletion", "occurrence_key")


def test_retiring_legacy_occurrences_keeps_all_task_data(legacy_data):
    """An existing database at 0008, with completions still linked to legacy rows, a
    category, streak records and sync records, upgrades to 0009 without losing any."""
    apps = migrate_to(with_tasks_at(BEFORE_LEGACY_REMOVAL))
    user = apps.get_model("accounts", "User").objects.get(pk=legacy_data["user_id"])
    daily_id = legacy_data["tasks"]["daily"]
    apps.get_model("tasks", "TaskCategory").objects.create(user=user, name="Home")
    streak_model = apps.get_model("tasks", "StreakRecord")
    streak_model.objects.create(user=user, kind="daily", longest=3)
    streak_model.objects.create(user=user, kind="task", task_id=daily_id, longest=2)
    apps.get_model("sync", "SyncOperation").objects.create(
        user=user,
        operation_id="6f1c0d52-3f39-4c47-9b8e-5a4a3f0b8d11",
        operation_type="occurrence.complete",
        status="applied",
        result={"status": "applied", "entity": {"id": f"{daily_id}:2026-11-02"}},
    )
    linked = apps.get_model("tasks", "TaskCompletion").objects.exclude(
        legacy_occurrence__isnull=True
    )
    assert linked.count() == 4  # the link 0009 drops is really in use here
    before = snapshot(apps)

    after = snapshot(migrate_to(with_tasks_at(LEGACY_REMOVAL)))

    assert after == before
    assert {name: len(rows) for name, rows in after.items()} == {
        "User": 1,
        "TaskCategory": 1,
        "Task": 3,
        "TaskSchedule": 3,
        "TaskCompletion": 4,
        "StreakRecord": 2,
        "SyncOperation": 1,
    }
    assert not table_exists("tasks_legacytaskoccurrence")
    assert not column_exists("tasks_taskcompletion", "legacy_occurrence_id")


# --- Reminder rules (tasks 0010) and device-local notification settings (accounts 0002) --

REMINDER_RULES = "0010_task_reminder_rules"


@pytest.fixture
def tasks_before_reminder_rules():
    """Historical apps at tasks 0009 (single reminder_time per task); restores the schema."""
    apps = migrate_to(with_tasks_at(LEGACY_REMOVAL))
    try:
        yield apps
    finally:
        migrate_to(latest())


def test_fresh_database_stores_reminder_rules_not_task_columns():
    assert table_exists("tasks_taskreminder")
    assert not column_exists("tasks_task", "reminder_time")
    assert not column_exists("tasks_task", "reminder_repeat_interval_minutes")
    assert not column_exists("accounts_usersettings", "notifications_enabled")
    assert not column_exists("accounts_usersettings", "daily_reminder_time")


def test_reminder_time_becomes_one_time_of_day_rule(tasks_before_reminder_rules):
    apps = tasks_before_reminder_rules
    user = apps.get_model("accounts", "User").objects.create(email="rules@example.com")
    task_model = apps.get_model("tasks", "Task")
    reminded = task_model.objects.create(
        user=user, title="Call", reminder_time=time(9, 30), reminder_repeat_interval_minutes=15
    )
    plain = task_model.objects.create(user=user, title="Read")
    task_model.objects.filter(pk__in=[reminded.pk, plain.pk]).update(updated_at=CREATED)

    apps = migrate_to(with_tasks_at(REMINDER_RULES))

    rules = apps.get_model("tasks", "TaskReminder").objects.all()
    assert [(r.task_id, r.minutes_before, r.time_of_day) for r in rules] == [
        (reminded.pk, None, time(9, 30))
    ]
    migrated = apps.get_model("tasks", "Task").objects.get(pk=reminded.pk)
    untouched = apps.get_model("tasks", "Task").objects.get(pk=plain.pk)
    # Devices only re-receive the task whose reminder changed shape.
    assert migrated.updated_at > CREATED
    assert untouched.updated_at == CREATED
    assert (migrated.title, untouched.title) == ("Call", "Read")


def test_reminder_rules_reverse_to_the_earliest_time_of_day(tasks_before_reminder_rules):
    apps = migrate_to(with_tasks_at(REMINDER_RULES))
    user = apps.get_model("accounts", "User").objects.create(email="back@example.com")
    task = apps.get_model("tasks", "Task").objects.create(user=user, title="Gym")
    rule_model = apps.get_model("tasks", "TaskReminder")
    rule_model.objects.create(task=task, time_of_day=time(18))
    rule_model.objects.create(task=task, time_of_day=time(7))
    rule_model.objects.create(task=task, minutes_before=15)

    apps = migrate_to(with_tasks_at(LEGACY_REMOVAL))

    restored = apps.get_model("tasks", "Task").objects.get(pk=task.pk)
    assert restored.reminder_time == time(7)
    assert restored.reminder_repeat_interval_minutes is None


def test_device_local_settings_migration_keeps_the_timezone():
    accounts_before = [n for n in latest() if n[0] != "accounts"] + [("accounts", "0001_initial")]
    try:
        apps = migrate_to(accounts_before)
        user = apps.get_model("accounts", "User").objects.create(email="tz@example.com")
        apps.get_model("accounts", "UserSettings").objects.create(
            user=user, timezone="Europe/Berlin", notifications_enabled=False
        )

        apps = migrate_to(latest())

        settings = apps.get_model("accounts", "UserSettings").objects.get(user_id=user.pk)
        assert settings.timezone == "Europe/Berlin"
    finally:
        migrate_to(latest())
