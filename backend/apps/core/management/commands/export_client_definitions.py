from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser

from apps.core.client_definitions import CLIENT_DEFINITIONS_PATH, render_client_definitions


class Command(BaseCommand):
    help = (
        "Write the mobile app's generated definitions (limits and identifiers owned by the "
        "backend). --check fails instead when the file is out of date."
    )

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--check", action="store_true", help="Only verify; write nothing.")

    def handle(self, *args: Any, **options: Any) -> None:
        content = render_client_definitions()
        path = CLIENT_DEFINITIONS_PATH
        current = path.read_text(encoding="utf-8") if path.exists() else None
        if options["check"]:
            if current != content:
                raise CommandError(
                    f"{path} is out of date: run `python manage.py export_client_definitions`."
                )
            self.stdout.write("Client definitions are current.")
            return
        # newline="\n": the file is checked in and formatted with Prettier (LF).
        path.write_text(content, encoding="utf-8", newline="\n")
        self.stdout.write(f"Wrote {path}.")
