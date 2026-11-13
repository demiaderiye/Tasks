# Stage 3 (destructive): retire the materialized-occurrence model.
#
# - TaskCompletion now identifies its instance by (task, occurrence_key); the old
#   occurrence FK survives as a nullable legacy_occurrence for history and old clients.
# - Schedule fields leave Task (they live in TaskSchedule versions) and the in-place
#   TaskRecurrenceRule table is dropped.
# - TaskOccurrence becomes LegacyTaskOccurrence: frozen, only used to resolve old IDs.
#
# Not reversible: dropped columns hold data that 0004 copied into schedule version 1.
# Recovery is restoring the pre-migration database backup (docs/development.md).

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("tasks", "0004_backfill_schedules"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="taskcompletion",
            name="completion_one_active_per_occurrence",
        ),
        migrations.RemoveConstraint(
            model_name="taskoccurrence",
            name="occurrence_unique_live_date_per_task",
        ),
        migrations.RenameField(
            model_name="taskcompletion",
            old_name="occurrence",
            new_name="legacy_occurrence",
        ),
        migrations.AlterField(
            model_name="taskcompletion",
            name="legacy_occurrence",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="completions",
                to="tasks.taskoccurrence",
            ),
        ),
        migrations.AlterField(
            model_name="taskcompletion",
            name="task",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="completions",
                to="tasks.task",
            ),
        ),
        migrations.AlterField(
            model_name="taskcompletion",
            name="schedule",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.RESTRICT,
                related_name="completions",
                to="tasks.taskschedule",
            ),
        ),
        migrations.AlterField(
            model_name="taskcompletion",
            name="occurrence_key",
            field=models.CharField(max_length=40),
        ),
        migrations.AddConstraint(
            model_name="taskcompletion",
            constraint=models.UniqueConstraint(
                condition=models.Q(("reopened_at__isnull", True)),
                fields=("task", "occurrence_key"),
                name="completion_one_active_per_instance",
            ),
        ),
        migrations.AddIndex(
            model_name="taskcompletion",
            index=models.Index(fields=["task", "scheduled_for"], name="completion_task_date_idx"),
        ),
        migrations.AddIndex(
            model_name="taskcompletion",
            index=models.Index(fields=["updated_at"], name="completion_updated_idx"),
        ),
        migrations.AlterField(
            model_name="taskoccurrence",
            name="task",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="legacy_occurrences",
                to="tasks.task",
            ),
        ),
        migrations.RenameModel(old_name="TaskOccurrence", new_name="LegacyTaskOccurrence"),
        migrations.AlterModelOptions(name="legacytaskoccurrence", options={}),
        migrations.DeleteModel(name="TaskRecurrenceRule"),
        migrations.RemoveField(model_name="task", name="due_date"),
        migrations.RemoveField(model_name="task", name="due_time"),
        migrations.RemoveField(model_name="task", name="timezone"),
    ]
