# Retires the materialized-occurrence compatibility layer (docs/standalone-split.md §8).
#
# LegacyTaskOccurrence only let pre-virtual clients resolve their old occurrence UUIDs;
# completions already carry their stable identity (occurrence_key, scheduled_for,
# schedule), so dropping the optional link loses no history. Every task, schedule
# version, completion, streak record and sync record is kept. Reversing recreates the
# empty table and column, not their former rows.

from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("tasks", "0008_retire_rpg_tables"),
    ]

    operations = [
        migrations.RemoveField(
            model_name="taskcompletion",
            name="legacy_occurrence",
        ),
        migrations.DeleteModel(
            name="LegacyTaskOccurrence",
        ),
    ]
