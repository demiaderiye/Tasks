"""Integration contract between task completion and future consumers (Phase 2 progression).

Signals are sent with ``transaction.on_commit``, so receivers only ever see durable
completions. Receivers must be idempotent, keyed on ``completion_id``: a RewardGrant with
a unique reference to the completion makes reward processing safe to retry.
Task code never imports consumer code; consumers connect to these signals.
"""

from dataclasses import dataclass
from datetime import date, datetime
from uuid import UUID

from django.db import transaction
from django.dispatch import Signal

from apps.tasks.models import TaskCompletion

# Receivers are called with ``sender=TaskCompletion`` and ``event=<dataclass>``.
task_completed = Signal()
task_completion_reopened = Signal()


@dataclass(frozen=True)
class TaskCompletedEvent:
    completion_id: UUID
    occurrence_id: UUID
    task_id: UUID
    user_id: int
    category_id: UUID | None
    difficulty: int
    scheduled_for: date | None
    completed_at: datetime


@dataclass(frozen=True)
class TaskCompletionReopenedEvent:
    completion_id: UUID
    occurrence_id: UUID
    task_id: UUID
    user_id: int
    reopened_at: datetime


def publish_completed(completion: TaskCompletion) -> None:
    occurrence = completion.occurrence
    task = occurrence.task
    event = TaskCompletedEvent(
        completion_id=completion.id,
        occurrence_id=occurrence.id,
        task_id=task.id,
        user_id=task.user_id,
        category_id=task.category_id,
        difficulty=task.difficulty,
        scheduled_for=occurrence.scheduled_for,
        completed_at=completion.completed_at,
    )
    transaction.on_commit(lambda: task_completed.send(sender=TaskCompletion, event=event))


def publish_reopened(completion: TaskCompletion, reopened_at: datetime) -> None:
    occurrence = completion.occurrence
    event = TaskCompletionReopenedEvent(
        completion_id=completion.id,
        occurrence_id=occurrence.id,
        task_id=occurrence.task_id,
        user_id=occurrence.task.user_id,
        reopened_at=reopened_at,
    )
    transaction.on_commit(lambda: task_completion_reopened.send(sender=TaskCompletion, event=event))
