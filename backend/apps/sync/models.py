from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from django.db import models


class OperationType(models.TextChoices):
    TASK_CREATE = "task.create"
    # Archive state travels inside task.update (``changes.is_active``) so every change to
    # a task coalesces into one queued operation and passes the same conflict check.
    TASK_UPDATE = "task.update"
    OCCURRENCE_COMPLETE = "occurrence.complete"
    OCCURRENCE_REOPEN = "occurrence.reopen"


class OperationStatus(models.TextChoices):
    APPLIED = "applied"
    # Stale update: the server copy changed since the client last saw it.
    CONFLICT = "conflict"
    # Business rule or validation failure; the client should roll back its local change.
    REJECTED = "rejected"


class SyncOperation(models.Model):
    """Idempotency log for offline operations.

    A device may resend an operation after a timeout without knowing whether the first
    attempt landed. The stored result is replayed instead of re-applying, so an operation
    takes effect at most once per user.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="sync_operations"
    )
    operation_id = models.UUIDField()
    operation_type = models.CharField(max_length=32, choices=OperationType.choices)
    status = models.CharField(max_length=16, choices=OperationStatus.choices)
    # DjangoJSONEncoder: serialized entities contain UUIDs (e.g. related primary keys).
    result = models.JSONField(encoder=DjangoJSONEncoder)
    processed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = (
            models.UniqueConstraint(
                fields=("user", "operation_id"), name="sync_operation_unique_per_user"
            ),
        )

    def __str__(self) -> str:
        return f"{self.operation_type} {self.operation_id} ({self.status})"
