"""One-time cleanup for databases copied from the RPG project (docs/standalone-split.md).

The standalone app no longer has the ``progression`` app. A fresh database never had its
tables, so this migration does nothing there. On a copy of an RPG database it:

1. carries each user's longest streaks over from the character-keyed
   ``progression_streakrecord`` to ``tasks_streakrecord`` (the best value across a user's
   characters), so streak history survives the split;
2. drops every ``progression_*`` table (characters, ledger, inventory, chests, ...).

Irreversible: the RPG rows are gone afterwards (the RPG project keeps its own database).
Unapplying is a no-op so the schema can still be rolled back for tests.
"""

from django.db import migrations

# Children before parents; CASCADE also removes their foreign keys into tasks tables.
RPG_TABLES = (
    "progression_chestopeningitem",
    "progression_rewardskillxp",
    "progression_rewardgrant",
    "progression_returnbonus",
    "progression_chestopening",
    "progression_inventoryitem",
    "progression_streakrecord",
    "progression_skillprogress",
    "progression_categoryskill",
    "progression_characterattributes",
    "progression_character",
)

CARRY_OVER_STREAK_RECORDS = """
DO $$
BEGIN
    IF to_regclass('progression_streakrecord') IS NOT NULL THEN
        INSERT INTO tasks_streakrecord
            (user_id, kind, task_id, longest, longest_reached_on, updated_at)
        SELECT DISTINCT ON (c.user_id, r.kind, r.task_id)
               c.user_id, r.kind, r.task_id, r.longest, r.longest_reached_on, r.updated_at
          FROM progression_streakrecord r
          JOIN progression_character c ON c.id = r.character_id
         ORDER BY c.user_id, r.kind, r.task_id, r.longest DESC,
                  r.longest_reached_on DESC NULLS LAST
        ON CONFLICT DO NOTHING;
    END IF;
END
$$;
"""

DROP_RPG_TABLES = f"DROP TABLE IF EXISTS {', '.join(RPG_TABLES)} CASCADE;"


class Migration(migrations.Migration):
    dependencies = [("tasks", "0007_streak_records")]

    operations = [
        migrations.RunSQL(CARRY_OVER_STREAK_RECORDS, reverse_sql=migrations.RunSQL.noop),
        migrations.RunSQL(DROP_RPG_TABLES, reverse_sql=migrations.RunSQL.noop),
    ]
