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
from apps.progression.appearance import default_appearance, validated_appearance
from apps.progression.models import (
    CategorySkill,
    Character,
    InventoryItem,
    RewardGrant,
    RewardSkillXp,
    SkillProgress,
)
from apps.tasks.models import LegacyTaskOccurrence, Task, TaskCompletion, TaskSchedule
from apps.tasks.occurrences import occurrence_for_key, resolve_occurrence_key

pytestmark = pytest.mark.django_db(transaction=True)

CREATED = datetime(2026, 11, 1, 9, tzinfo=UTC)
backfill_module = importlib.import_module("apps.tasks.migrations.0004_backfill_schedules")


def latest():
    return MigrationExecutor(connection).loader.graph.leaf_nodes()


def with_tasks_at(name):
    """Every app at its latest migration except ``tasks`` (pinned to ``name``) and
    ``progression`` (pinned before Phase 3, which needs the newer tasks schema)."""
    pinned = {"tasks": name, "progression": "0001_initial"}
    return [node for node in latest() if node[0] not in pinned] + list(pinned.items())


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


@pytest.fixture
def phase2_character():
    """A Phase 2 character (warrior, 4 attributes, Phase 2 skills) at progression 0001."""
    targets = [node for node in latest() if node[0] != "progression"] + [
        ("progression", "0001_initial")
    ]
    apps = migrate_to(targets)
    try:
        yield _build_phase2_rows(apps)
    finally:
        migrate_to(latest())


def _build_phase2_rows(apps):
    user_model = apps.get_model("accounts", "User")
    category_model = apps.get_model("tasks", "TaskCategory")
    character_model = apps.get_model("progression", "Character")
    attributes_model = apps.get_model("progression", "CharacterAttributes")
    progress_model = apps.get_model("progression", "SkillProgress")
    grant_model = apps.get_model("progression", "RewardGrant")
    line_model = apps.get_model("progression", "RewardSkillXp")
    category_skill_model = apps.get_model("progression", "CategorySkill")

    task_model = apps.get_model("tasks", "Task")
    schedule_model = apps.get_model("tasks", "TaskSchedule")
    completion_model = apps.get_model("tasks", "TaskCompletion")

    user = user_model.objects.create(email="phase2@example.com")
    category = category_model.objects.create(user=user, name="Hobbies")
    task = task_model.objects.create(user=user, title="Paint", category=category)
    schedule = schedule_model.objects.create(
        task=task, version=1, kind="one_time", timezone="UTC", effective_from=CREATED.date()
    )
    completion = completion_model.objects.create(
        task=task,
        schedule=schedule,
        occurrence_key="undated:1",
        completed_at=CREATED,
        source="online",
    )
    character = character_model.objects.create(
        user=user,
        name="Aria",
        character_class="warrior",
        ruleset_version=1,
        level=2,
        highest_level=2,
        total_xp=150,
        gold=40,
        unspent_attribute_points=3,
    )
    attributes_model.objects.create(
        character=character, strength=9, intelligence=3, dexterity=4, vitality=6
    )
    progress_model.objects.create(character=character, skill="knowledge", total_xp=25)
    progress_model.objects.create(character=character, skill="discipline", total_xp=50)
    # Ledger history matching those balances.
    grant = grant_model.objects.create(
        character=character,
        kind="grant",
        source_type="task_completion",
        task_completion=completion,
        ruleset_version=1,
        character_xp=150,
        gold=40,
        level_before=1,
        level_after=2,
        attribute_points_awarded=3,
    )
    line_model.objects.create(grant=grant, skill="knowledge", skill_xp=25)
    line_model.objects.create(grant=grant, skill="discipline", skill_xp=50)
    category_skill_model.objects.create(category=category, skill="creativity")
    category_skill_model.objects.create(category=category, skill="productivity")
    return {"character_id": character.pk, "grant_id": grant.pk, "category_id": category.pk}


def test_phase3_migration_preserves_and_maps_phase2_progression(phase2_character):
    migrate_to(latest())
    character = Character.objects.select_related("attributes").get(
        pk=phase2_character["character_id"]
    )
    # Identity and progression untouched; class mapped; ruleset moved to v2.
    assert (character.character_class, character.ruleset_version) == ("fighter", 2)
    assert (character.level, character.total_xp, character.gold) == (2, 150, 40)
    assert character.unspent_attribute_points == 3
    attributes = character.attributes
    assert (attributes.strength, attributes.dexterity, attributes.vitality) == (9, 4, 6)
    assert (attributes.intelligence, attributes.wisdom, attributes.charisma) == (3, 3, 5)
    # Skills: clear equivalents renamed in progress AND ledger lines (0003); the retired
    # ones and all their data removed (0006).
    progress = dict(
        SkillProgress.objects.filter(character=character).values_list("skill", "total_xp")
    )
    assert progress == {"history": 25}
    lines = dict(
        RewardSkillXp.objects.filter(grant_id=phase2_character["grant_id"]).values_list(
            "skill", "skill_xp"
        )
    )
    assert lines == progress  # balances still equal the ledger
    mapped = set(
        CategorySkill.objects.filter(category_id=phase2_character["category_id"]).values_list(
            "skill", flat=True
        )
    )
    assert mapped == {"performance"}  # mapping to a retired skill dropped
    # Starting kit of the mapped class (0005), equipped; appearance
    # mapped onto the art (0008): the version 1 "class" outfit became the fighter's clothes.
    kit = dict(
        InventoryItem.objects.filter(character=character).values_list("item_key", "equipped_slot")
    )
    assert kit == {"iron_sword": "main_hand", "wooden_shield": "off_hand"}
    assert character.appearance_version == 2
    assert character.appearance == {
        **default_appearance(),
        "top": "7",
        "bottom": "8",
        "dress": None,
        "gloves": "2",
        "shoes": "3",
    }


# --- Appearance version 1 -> 2 (progression 0008) -------------------------------------------


@pytest.fixture
def placeholder_appearances():
    """Characters with version 1 (placeholder portrait) appearances, before 0008."""
    apps = migrate_to([("progression", "0007_retired_skill_constraints")])
    character_model = apps.get_model("progression", "Character")
    user_model = apps.get_model("accounts", "User")
    choices = {
        "mage": {
            "skin_tone": "ebony",
            "hairstyle": "ponytail",
            "hair_color": "auburn",
            "eye_color": "green",
            "outfit": "class",
            "accessory": "glasses",
        },
        "rogue": {
            "skin_tone": "porcelain",
            "hairstyle": "bald",
            "hair_color": "azure",
            "eye_color": "violet",
            "outfit": "plate",
            "build": "broad",
        },
    }
    ids = {}
    for character_class, appearance in choices.items():
        owner = user_model.objects.create(email=f"v1-{character_class}@example.com")
        ids[character_class] = character_model.objects.create(
            user=owner,
            name="Old",
            character_class=character_class,
            ruleset_version=2,
            appearance=appearance,
            appearance_version=1,
        ).pk
    try:
        yield ids
    finally:
        migrate_to(latest())


def test_placeholder_appearances_map_onto_the_art(placeholder_appearances):
    migrate_to(latest())
    mage = Character.objects.get(pk=placeholder_appearances["mage"])
    rogue = Character.objects.get(pk=placeholder_appearances["rogue"])

    assert mage.appearance_version == rogue.appearance_version == 2
    assert {key: mage.appearance[key] for key in ("body", "hair_color", "pupils")} == {
        "body": "8",
        "hair_color": "red",
        "pupils": "5",
    }
    assert (mage.appearance["hair"], mage.appearance["hair_bonus"]) == ("1", "2")
    assert mage.appearance["dress"] == "5"  # the mage's class outfit
    assert rogue.appearance["hair"] is None  # bald
    assert rogue.appearance["hair_color"] == "dark_brown"  # azure has no counterpart
    assert (rogue.appearance["top"], rogue.appearance["bottom"]) == ("6", "4")  # plate
    # Every mapped appearance is valid against the current art.
    for character in (mage, rogue):
        assert validated_appearance({}, character.appearance) == character.appearance
