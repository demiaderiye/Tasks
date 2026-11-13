"""Remove the retired Phase 2 skills (discipline, productivity) and their data.

Phase 3 kept them for history; they are now removed on request. Deleted together so
every remaining balance still equals its ledger lines:
- ``SkillProgress`` rows for those skills (their skill XP balances),
- ``RewardSkillXp`` lines for those skills (the ledger lines behind those balances),
- ``CategorySkill`` mappings to them (0003 already dropped these; repeated for safety).

Character XP, gold, levels and every other ledger amount are untouched. Irreversible:
the reverse step does nothing (restore a database backup to get the rows back).
Constraints narrowing the skill choices follow in 0007 (PostgreSQL refuses ALTER TABLE
with pending trigger events in the same transaction).
"""

from django.apps.registry import Apps
from django.db import migrations
from django.db.backends.base.schema import BaseDatabaseSchemaEditor

RETIRED_SKILLS = ("discipline", "productivity")


def remove_retired_skills(apps: Apps, schema_editor: BaseDatabaseSchemaEditor) -> None:
    for model_name in ("SkillProgress", "RewardSkillXp", "CategorySkill"):
        apps.get_model("progression", model_name).objects.filter(skill__in=RETIRED_SKILLS).delete()


class Migration(migrations.Migration):
    dependencies = [("progression", "0005_starting_kits")]

    operations = [
        migrations.RunPython(remove_retired_skills, migrations.RunPython.noop),
    ]
