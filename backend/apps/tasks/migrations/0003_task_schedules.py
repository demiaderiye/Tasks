# Stage 1 of the virtual-occurrence refactor: additive only. Old tables and columns stay
# untouched, so this migration (and 0004's backfill) can be reversed safely.

import uuid

import django.contrib.postgres.constraints
import django.contrib.postgres.fields
import django.contrib.postgres.fields.ranges
import django.db.models.deletion
from django.contrib.postgres.operations import BtreeGistExtension
from django.db import migrations, models

import apps.tasks.models
import apps.tasks.recurrence
import apps.tasks.timeline


class Migration(migrations.Migration):
    dependencies = [
        ("tasks", "0002_task_reminders"),
    ]

    operations = [
        # GiST equality on the task UUID inside the overlap exclusion constraint.
        BtreeGistExtension(),
        migrations.CreateModel(
            name="TaskSchedule",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4, editable=False, primary_key=True, serialize=False
                    ),
                ),
                ("version", models.PositiveIntegerField()),
                (
                    "kind",
                    models.CharField(
                        choices=[("one_time", "ONE_TIME"), ("recurring", "RECURRING")],
                        max_length=10,
                    ),
                ),
                ("timezone", models.CharField(max_length=64)),
                ("due_time", models.TimeField(blank=True, null=True)),
                ("due_date", models.DateField(blank=True, null=True)),
                (
                    "frequency",
                    models.CharField(
                        blank=True,
                        choices=[("daily", "DAILY"), ("weekly", "WEEKLY"), ("monthly", "MONTHLY")],
                        default="",
                        max_length=10,
                    ),
                ),
                ("interval", models.PositiveSmallIntegerField(default=1)),
                (
                    "weekdays",
                    django.contrib.postgres.fields.ArrayField(
                        base_field=models.PositiveSmallIntegerField(),
                        blank=True,
                        default=list,
                        size=None,
                    ),
                ),
                ("month_day", models.PositiveSmallIntegerField(blank=True, null=True)),
                ("start_date", models.DateField(blank=True, null=True)),
                ("end_date", models.DateField(blank=True, null=True)),
                ("effective_from", models.DateField()),
                ("effective_until", models.DateField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "task",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="schedules",
                        to="tasks.task",
                    ),
                ),
            ],
            options={
                "ordering": ("task", "version"),
                "constraints": [
                    models.UniqueConstraint(
                        fields=("task", "version"), name="schedule_unique_version"
                    ),
                    models.UniqueConstraint(
                        condition=models.Q(("effective_until__isnull", True)),
                        fields=("task",),
                        name="schedule_one_current_per_task",
                    ),
                    django.contrib.postgres.constraints.ExclusionConstraint(
                        expressions=(
                            ("task", "="),
                            (
                                apps.tasks.models.DateRangeFunc(
                                    "effective_from",
                                    "effective_until",
                                    django.contrib.postgres.fields.ranges.RangeBoundary(),
                                ),
                                "&&",
                            ),
                        ),
                        name="schedule_ranges_do_not_overlap",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(
                            ("effective_until__isnull", True),
                            ("effective_until__gte", models.F("effective_from")),
                            _connector="OR",
                        ),
                        name="schedule_range_ordered",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(
                            models.Q(
                                ("end_date__isnull", True),
                                ("frequency", ""),
                                ("kind", apps.tasks.timeline.ScheduleKind["ONE_TIME"]),
                                ("month_day__isnull", True),
                                ("start_date__isnull", True),
                                ("weekdays__len", 0),
                            ),
                            models.Q(
                                ("kind", apps.tasks.timeline.ScheduleKind["RECURRING"]),
                                ("start_date__isnull", False),
                                ("due_date__isnull", True),
                                models.Q(("frequency", ""), _negated=True),
                            ),
                            _connector="OR",
                        ),
                        name="schedule_fields_match_kind",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(("interval__gte", 1), ("interval__lte", 99)),
                        name="schedule_interval_range",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(
                            ("end_date__isnull", True),
                            ("end_date__gte", models.F("start_date")),
                            _connector="OR",
                        ),
                        name="schedule_end_after_start",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(
                            models.Q(
                                ("frequency", apps.tasks.recurrence.Frequency["WEEKLY"]),
                                _negated=True,
                            ),
                            models.Q(
                                ("weekdays__contained_by", [0, 1, 2, 3, 4, 5, 6]),
                                ("weekdays__len__gte", 1),
                            ),
                            _connector="OR",
                        ),
                        name="schedule_weekly_has_valid_weekdays",
                    ),
                    models.CheckConstraint(
                        condition=models.Q(
                            models.Q(
                                ("frequency", apps.tasks.recurrence.Frequency["MONTHLY"]),
                                _negated=True,
                            ),
                            models.Q(("month_day__gte", 1), ("month_day__lte", 31)),
                            _connector="OR",
                        ),
                        name="schedule_monthly_has_valid_day",
                    ),
                ],
            },
        ),
        migrations.AddField(
            model_name="taskcompletion",
            name="task",
            field=models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="completions",
                to="tasks.task",
            ),
        ),
        migrations.AddField(
            model_name="taskcompletion",
            name="schedule",
            field=models.ForeignKey(
                null=True,
                on_delete=django.db.models.deletion.RESTRICT,
                related_name="completions",
                to="tasks.taskschedule",
            ),
        ),
        migrations.AddField(
            model_name="taskcompletion",
            name="occurrence_key",
            field=models.CharField(max_length=40, null=True),
        ),
        migrations.AddField(
            model_name="taskcompletion",
            name="scheduled_for",
            field=models.DateField(blank=True, null=True),
        ),
    ]
