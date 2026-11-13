from typing import Any

from django.core.management.base import BaseCommand

from apps.tasks.scheduling import extend_all_windows


class Command(BaseCommand):
    help = (
        "Materialize upcoming occurrences for all active recurring tasks. Schedule daily "
        "(cron / platform scheduler); sync and task edits also extend windows on demand."
    )

    def handle(self, *args: Any, **options: Any) -> None:
        created = extend_all_windows()
        self.stdout.write(self.style.SUCCESS(f"Created {created} occurrence(s)."))
