"""Operational command: give existing characters their class outfit.

User-data changes like this are deliberately not a migration: migrations stay schema and
one-time format changes, while this reuses the live inventory service, can be re-run any
time (it is idempotent), and reports what it did. Run it after ``migrate`` whenever a
class outfit gains pieces (docs/development.md, "Deployment order").
"""

from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.db import transaction

from apps.progression.inventory import grant_missing_class_outfit
from apps.progression.models import Character


class Command(BaseCommand):
    help = (
        "Grant every character the class outfit pieces it does not own yet (equipped only "
        "into empty slots). Idempotent; --dry-run reports without changing anything."
    )

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--dry-run", action="store_true", help="Report what would change; write nothing."
        )

    def handle(self, *args: Any, **options: Any) -> None:
        dry_run: bool = options["dry_run"]
        granted_items = 0
        changed_characters = 0
        for character_id in Character.objects.order_by("created_at").values_list("pk", flat=True):
            with transaction.atomic():
                # One character per transaction, under its row lock (the lock every
                # inventory write takes), so live equips and chest openings serialize.
                character = Character.objects.select_for_update().get(pk=character_id)
                granted = grant_missing_class_outfit(character)
                if dry_run:
                    transaction.set_rollback(True)
            if granted:
                changed_characters += 1
                granted_items += len(granted)
                keys = ", ".join(item.item_key for item in granted)
                self.stdout.write(f"{character.name} ({character.pk}): {keys}")
        verb = "Would grant" if dry_run else "Granted"
        self.stdout.write(
            f"{verb} {granted_items} items to {changed_characters} characters; "
            "the others already own their outfit."
        )
