"""Applying offline operations idempotently.

Each operation runs in its own transaction through the same serializers and services as
the REST endpoints, so offline and online writes obey identical rules. One failing
operation never blocks the rest of the batch.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from rest_framework import serializers
from rest_framework.exceptions import APIException, NotFound

from apps.accounts.models import User
from apps.core.exceptions import DomainError, describe_exception
from apps.progression.models import RewardKind
from apps.progression.selectors import completion_reward
from apps.progression.serializers import RewardSummarySerializer
from apps.sync.models import OperationStatus, OperationType, SyncOperation
from apps.tasks.completion import (
    CompletionRequest,
    complete_occurrence,
    reopen_occurrence,
)
from apps.tasks.models import CompletionSource, Task
from apps.tasks.occurrences import VirtualOccurrence
from apps.tasks.scheduling import user_today
from apps.tasks.selectors import owned_tasks
from apps.tasks.serializers import OccurrenceSerializer, TaskSerializer
from apps.tasks.services import create_task, set_task_archived, update_task

# Errors that describe a client operation the server refused; anything else is a bug
# and propagates (earlier operations stay committed and are replayed on retry).
EXPECTED_ERRORS = (DomainError, APIException, IntegrityError)


@dataclass(frozen=True)
class SyncContext:
    user: User
    # Serializers scope related objects (e.g. categories) through context["request"].
    serializer_context: dict[str, Any]


@dataclass(frozen=True)
class IncomingOperation:
    operation_id: UUID
    operation_type: OperationType
    payload: dict[str, Any]


@dataclass(frozen=True)
class OperationOutcome:
    status: OperationStatus
    entity: dict[str, Any] | None = None
    error: dict[str, Any] | None = None
    # Server-confirmed reward (or reversal) for occurrence operations. Stored with the
    # result, so a replayed operation reports the same reward instead of a new one.
    rewards: dict[str, Any] | None = None

    def as_result(self, operation_id: UUID) -> dict[str, Any]:
        return {
            "operation_id": str(operation_id),
            "status": self.status,
            "entity": self.entity,
            "error": self.error,
            "rewards": self.rewards,
        }


class TaskUpdatePayload(serializers.Serializer[None]):
    id = serializers.UUIDField()
    # The server ``updated_at`` the client last saw; used for optimistic concurrency.
    base_updated_at = serializers.DateTimeField()
    changes = serializers.DictField()


class OccurrenceReferencePayload(serializers.Serializer[None]):
    """Identifies an occurrence by stable key. ``occurrence_id`` is what clients sent
    before virtual occurrences (a materialized occurrence UUID, still resolvable) and
    what older builds send with keys they received from the new feed."""

    occurrence_key = serializers.CharField(required=False, max_length=80)
    occurrence_id = serializers.CharField(required=False, max_length=80)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        reference = attrs.get("occurrence_key") or attrs.get("occurrence_id")
        if not reference:
            raise serializers.ValidationError("Send occurrence_key (or legacy occurrence_id).")
        return {**attrs, "reference": reference}


class OccurrenceCompletePayload(OccurrenceReferencePayload):
    completed_at = serializers.DateTimeField(required=False)


def process_operations(
    context: SyncContext, operations: list[IncomingOperation]
) -> list[dict[str, Any]]:
    return [_process_one(context, operation) for operation in operations]


def _process_one(context: SyncContext, operation: IncomingOperation) -> dict[str, Any]:
    stored = _stored_result(context.user, operation.operation_id)
    if stored is not None:
        return stored

    try:
        with transaction.atomic():
            outcome = HANDLERS[operation.operation_type](context, operation.payload)
            _record(context.user, operation, outcome)
    except EXPECTED_ERRORS as exc:
        # A concurrent request may have processed this same operation meanwhile; its
        # unique SyncOperation row is what made our insert fail.
        stored = _stored_result(context.user, operation.operation_id)
        if stored is not None:
            return stored
        outcome = _rejection(exc)
        try:
            with transaction.atomic():
                _record(context.user, operation, outcome)
        except IntegrityError:
            return _stored_result(context.user, operation.operation_id) or outcome.as_result(
                operation.operation_id
            )
    return outcome.as_result(operation.operation_id)


def _stored_result(user: User, operation_id: UUID) -> dict[str, Any] | None:
    record = SyncOperation.objects.filter(user=user, operation_id=operation_id).first()
    if record is None:
        return None
    return {**record.result, "replayed": True}


def _record(user: User, operation: IncomingOperation, outcome: OperationOutcome) -> None:
    SyncOperation.objects.create(
        user=user,
        operation_id=operation.operation_id,
        operation_type=operation.operation_type,
        status=outcome.status,
        result=outcome.as_result(operation.operation_id),
    )


def _rejection(exc: Exception) -> OperationOutcome:
    description = describe_exception(exc)
    if description is None:  # pragma: no cover - EXPECTED_ERRORS are all describable
        raise exc
    return OperationOutcome(OperationStatus.REJECTED, error=description.as_payload())


def _validated(serializer_class: type[serializers.Serializer[None]], payload: Any) -> Any:
    serializer = serializer_class(data=payload)
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data


def _applied(entity: dict[str, Any], rewards: dict[str, Any] | None = None) -> OperationOutcome:
    return OperationOutcome(OperationStatus.APPLIED, entity=dict(entity), rewards=rewards)


def _reward_payload(completion_id: UUID | None, kind: RewardKind) -> dict[str, Any] | None:
    grant = None if completion_id is None else completion_reward(completion_id, kind)
    return None if grant is None else dict(RewardSummarySerializer(grant).data)


def _locked_owned_task(context: SyncContext, task_id: UUID) -> Task:
    task = owned_tasks(context.user).select_for_update(of=("self",)).filter(pk=task_id).first()
    if task is None:
        raise NotFound("Task not found.")
    return task


def _serialize_task(context: SyncContext, task: Task) -> dict[str, Any]:
    return dict(TaskSerializer(task, context=context.serializer_context).data)


def _serialize_occurrence(context: SyncContext, occurrence: VirtualOccurrence) -> dict[str, Any]:
    occurrence_context = {**context.serializer_context, "today": user_today(context.user)}
    return dict(OccurrenceSerializer(occurrence, context=occurrence_context).data)


def _pop_is_active(fields: dict[str, Any]) -> bool | None:
    if "is_active" not in fields:
        return None
    return bool(serializers.BooleanField().to_internal_value(fields.pop("is_active")))


def _create_task(context: SyncContext, payload: dict[str, Any]) -> OperationOutcome:
    fields = dict(payload)
    is_active = _pop_is_active(fields)
    serializer = TaskSerializer(data=fields, context=context.serializer_context)
    serializer.is_valid(raise_exception=True)
    task = create_task(context.user, serializer.to_task_input(), serializer.client_identifiers())
    if is_active is False:  # created and archived while offline
        task = set_task_archived(task, archived=True)
    return _applied(_serialize_task(context, task))


def _update_task(context: SyncContext, payload: dict[str, Any]) -> OperationOutcome:
    request = _validated(TaskUpdatePayload, payload)
    task = _locked_owned_task(context, request["id"])
    if task.updated_at > request["base_updated_at"]:
        # Never silently overwrite newer server data: the client adopts the server copy.
        return OperationOutcome(
            OperationStatus.CONFLICT,
            entity=_serialize_task(context, task),
            error={
                "code": "stale_update",
                "message": "The task changed on the server since this edit was made.",
                "details": {},
            },
        )
    changes = dict(request["changes"])
    is_active = _pop_is_active(changes)
    if changes:
        serializer = TaskSerializer(
            task, data=changes, partial=True, context=context.serializer_context
        )
        serializer.is_valid(raise_exception=True)
        task = update_task(task, serializer.to_task_input())
    if is_active is not None:
        task = set_task_archived(task, archived=not is_active)
    return _applied(_serialize_task(context, task))


def _complete_occurrence(context: SyncContext, payload: dict[str, Any]) -> OperationOutcome:
    request = _validated(OccurrenceCompletePayload, payload)
    result = complete_occurrence(
        context.user,
        CompletionRequest(
            occurrence=request["reference"],
            source=CompletionSource.OFFLINE_SYNC,
            completed_at=request.get("completed_at"),
        ),
    )
    return _applied(
        _serialize_occurrence(context, result.occurrence),
        _reward_payload(result.completion.id, RewardKind.GRANT),
    )


def _reopen_occurrence(context: SyncContext, payload: dict[str, Any]) -> OperationOutcome:
    request = _validated(OccurrenceReferencePayload, payload)
    result = reopen_occurrence(context.user, request["reference"])
    completion_id = None if result.completion is None else result.completion.id
    return _applied(
        _serialize_occurrence(context, result.occurrence),
        _reward_payload(completion_id, RewardKind.REVERSAL),
    )


HANDLERS: dict[OperationType, Callable[[SyncContext, dict[str, Any]], OperationOutcome]] = {
    OperationType.TASK_CREATE: _create_task,
    OperationType.TASK_UPDATE: _update_task,
    OperationType.OCCURRENCE_COMPLETE: _complete_occurrence,
    OperationType.OCCURRENCE_REOPEN: _reopen_occurrence,
}
