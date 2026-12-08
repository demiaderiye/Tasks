# Task reminders become rules (docs/architecture.md §4a): a task has 0..n TaskReminder
# rows, each firing a number of minutes before an occurrence's due time or at a time of day
# on its date.
#
# One-time format change: each task's former single reminder_time becomes one
# "time of day" rule, so a reminder a user had set keeps firing at the same time. The
# former repeat-until-done interval is retired (owner decision, 2026-12-03; several rules
# and snoozing replace it). Migrated tasks get a new updated_at so devices receive them in
# their next incremental sync. Tasks without a reminder get no rule. Reversing restores
# reminder_time from a task's earliest time-of-day rule; offsets and repeat intervals are
# not restored.

import uuid

import django.db.models.deletion
from django.apps.registry import Apps
from django.db import migrations, models
from django.db.backends.base.schema import BaseDatabaseSchemaEditor
from django.utils import timezone


def reminder_time_to_rules(apps: Apps, schema_editor: BaseDatabaseSchemaEditor) -> None:
    Task = apps.get_model("tasks", "Task")
    TaskReminder = apps.get_model("tasks", "TaskReminder")
    now = timezone.now()
    tasks = list(Task.objects.filter(reminder_time__isnull=False).only("id", "reminder_time"))
    TaskReminder.objects.bulk_create(
        TaskReminder(id=uuid.uuid4(), task_id=task.id, time_of_day=task.reminder_time)
        for task in tasks
    )
    Task.objects.filter(id__in=[task.id for task in tasks]).update(updated_at=now)


def rules_to_reminder_time(apps: Apps, schema_editor: BaseDatabaseSchemaEditor) -> None:
    Task = apps.get_model("tasks", "Task")
    TaskReminder = apps.get_model("tasks", "TaskReminder")
    earliest: dict[uuid.UUID, object] = {}
    for rule in TaskReminder.objects.filter(time_of_day__isnull=False).order_by("time_of_day"):
        earliest.setdefault(rule.task_id, rule.time_of_day)
    for task_id, reminder_time in earliest.items():
        Task.objects.filter(id=task_id).update(reminder_time=reminder_time)


class Migration(migrations.Migration):
    dependencies = [
        ("tasks", "0009_retire_legacy_occurrences"),
    ]

    operations = [
        migrations.CreateModel(
            name="TaskReminder",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4, editable=False, primary_key=True, serialize=False
                    ),
                ),
                ("minutes_before", models.PositiveIntegerField(blank=True, null=True)),
                ("time_of_day", models.TimeField(blank=True, null=True)),
                (
                    "task",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="reminders",
                        to="tasks.task",
                    ),
                ),
            ],
            options={
                "ordering": (
                    models.F("minutes_before").desc(nulls_last=True),
                    "time_of_day",
                    "id",
                ),
                "constraints": [
                    models.CheckConstraint(
                        condition=models.Q(minutes_before__isnull=False, time_of_day__isnull=True)
                        | models.Q(minutes_before__isnull=True, time_of_day__isnull=False),
                        name="task_reminder_one_anchor",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(minutes_before__isnull=True)
                        | models.Q(minutes_before__lte=10080),
                        name="task_reminder_offset_range",
                    ),
                    models.UniqueConstraint(
                        fields=("task", "minutes_before"), name="task_reminder_unique_offset"
                    ),
                    models.UniqueConstraint(
                        fields=("task", "time_of_day"), name="task_reminder_unique_time"
                    ),
                ],
            },
        ),
        migrations.RunPython(reminder_time_to_rules, rules_to_reminder_time),
        migrations.RemoveConstraint(
            model_name="task",
            name="task_reminder_repeat_valid",
        ),
        migrations.RemoveField(
            model_name="task",
            name="reminder_repeat_interval_minutes",
        ),
        migrations.RemoveField(
            model_name="task",
            name="reminder_time",
        ),
    ]
