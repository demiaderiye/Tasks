from typing import Any

from rest_framework import serializers

from apps.progression.serializers import RewardSummarySerializer
from apps.sync import config
from apps.sync.models import OperationStatus, OperationType
from apps.sync.operations import IncomingOperation
from apps.tasks.serializers import CategorySerializer, OccurrenceSerializer, TaskSerializer


class OperationSerializer(serializers.Serializer[None]):
    operation_id = serializers.UUIDField(help_text="Client-generated; retries reuse it.")
    type = serializers.ChoiceField(choices=OperationType.choices)
    payload = serializers.DictField()


class SyncRequestSerializer(serializers.Serializer[None]):
    cursor = serializers.DateTimeField(
        required=False, allow_null=True, default=None, help_text="Cursor from the last sync."
    )
    operations = serializers.ListField(
        child=OperationSerializer(),
        required=False,
        default=list,
        max_length=config.MAX_OPERATIONS_PER_SYNC,
    )

    def incoming_operations(self) -> list[IncomingOperation]:
        return [
            IncomingOperation(
                operation_id=item["operation_id"],
                operation_type=OperationType(item["type"]),
                payload=item["payload"],
            )
            for item in self.validated_data["operations"]
        ]


class OperationResultSerializer(serializers.Serializer[dict[str, Any]]):
    operation_id = serializers.UUIDField()
    status = serializers.ChoiceField(choices=OperationStatus.choices)
    entity = serializers.JSONField(allow_null=True)
    error = serializers.JSONField(allow_null=True)
    replayed = serializers.BooleanField(default=False)
    # Results stored before Phase 2 have no "rewards" key; the default covers them.
    rewards = RewardSummarySerializer(
        allow_null=True,
        default=None,
        help_text="Confirmed reward (occurrence.complete) or reversal (occurrence.reopen).",
    )


class ChangesSerializer(serializers.Serializer[dict[str, Any]]):
    categories = CategorySerializer(many=True)
    tasks = TaskSerializer(many=True)
    occurrences = OccurrenceSerializer(many=True)
    replaced_occurrence_tasks = serializers.ListField(
        child=serializers.UUIDField(),
        help_text="Drop non-pending local occurrences of these tasks before upserting.",
    )


class SyncResponseSerializer(serializers.Serializer[dict[str, Any]]):
    results = OperationResultSerializer(many=True)
    changes = ChangesSerializer()
    cursor = serializers.DateTimeField()
