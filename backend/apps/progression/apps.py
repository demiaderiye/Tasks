from django.apps import AppConfig


class ProgressionConfig(AppConfig):
    name = "apps.progression"
    label = "progression"

    def ready(self) -> None:
        # Connects the reward ledger to the task completion events.
        from apps.progression import receivers  # noqa: F401, PLC0415
