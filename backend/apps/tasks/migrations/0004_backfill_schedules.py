# Stage 2: backfill schedule version 1 for every task and the stable identity of every
# completion. Deterministic and idempotent (tasks that already have a schedule and
# completions that already have a task are skipped), and reversible: the old columns
# are untouched until 0005.
#
# History limitation: the old model edited TaskRecurrenceRule in place, so earlier rules
# were never stored and cannot be reconstructed. Each task gets ONE version describing its
# current schedule, effective from its first known occurrence (or creation day). Past
# completions do not depend on that rule: each keeps its own date and key, copied from
# the materialized occurrence it was recorded against (also kept, as legacy_occurrence).

from zoneinfo import ZoneInfo

from django.db import migrations
from django.db.models import Min


def _occurrence_key(scheduled_for):
    # Undated occurrences only existed on one-time tasks, i.e. in segment 1 (version 1).
    return scheduled_for.isoformat() if scheduled_for is not None else "undated:1"


def backfill(apps, schema_editor):
    Task = apps.get_model("tasks", "Task")
    TaskRecurrenceRule = apps.get_model("tasks", "TaskRecurrenceRule")
    TaskSchedule = apps.get_model("tasks", "TaskSchedule")
    TaskOccurrence = apps.get_model("tasks", "TaskOccurrence")
    TaskCompletion = apps.get_model("tasks", "TaskCompletion")

    for task in Task.objects.filter(schedules__isnull=True).iterator(chunk_size=500):
        created_local = task.created_at.astimezone(ZoneInfo(task.timezone)).date()
        earliest = TaskOccurrence.objects.filter(
            task=task, scheduled_for__isnull=False
        ).aggregate(first=Min("scheduled_for"))["first"]
        rule = TaskRecurrenceRule.objects.filter(task=task).first()
        fields = {
            "task": task,
            "version": 1,
            "timezone": task.timezone,
            "due_time": task.due_time,
            "effective_from": min(created_local, earliest) if earliest else created_local,
        }
        if rule is None:
            fields.update(kind="one_time", due_date=task.due_date)
        else:
            fields.update(
                kind="recurring",
                frequency=rule.frequency,
                interval=rule.interval,
                weekdays=list(rule.weekdays),
                month_day=rule.month_day,
                start_date=rule.start_date,
                end_date=rule.end_date,
            )
        schedule = TaskSchedule.objects.create(**fields)
        # auto_now_add stamped "now"; the version really dates from the task's creation,
        # which matters for judging offline completions as of their timestamp.
        TaskSchedule.objects.filter(pk=schedule.pk).update(created_at=task.created_at)

    first_versions = dict(
        TaskSchedule.objects.filter(version=1).values_list("task_id", "id")
    )
    pending = TaskCompletion.objects.filter(task__isnull=True).select_related("occurrence")
    for completion in pending.iterator(chunk_size=500):
        occurrence = completion.occurrence
        completion.task_id = occurrence.task_id
        completion.schedule_id = first_versions[occurrence.task_id]
        completion.scheduled_for = occurrence.scheduled_for
        completion.occurrence_key = _occurrence_key(occurrence.scheduled_for)
        completion.save(update_fields=["task", "schedule", "scheduled_for", "occurrence_key"])


def unbackfill(apps, schema_editor):
    TaskSchedule = apps.get_model("tasks", "TaskSchedule")
    TaskCompletion = apps.get_model("tasks", "TaskCompletion")
    TaskCompletion.objects.update(
        task=None, schedule=None, scheduled_for=None, occurrence_key=None
    )
    TaskSchedule.objects.all().delete()


class Migration(migrations.Migration):
    dependencies = [
        ("tasks", "0003_task_schedules"),
    ]

    operations = [migrations.RunPython(backfill, unbackfill)]
