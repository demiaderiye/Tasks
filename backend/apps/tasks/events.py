"""Integration contract between task completion and its consumers (progression).

Relationship between completions, events and reopening:

- Every completion of a logical instance (``occurrence_key``) creates a **new**
  ``TaskCompletion`` row and sends ``task_completed`` once. Retrying returns the existing
  row and sends nothing.
- Reopening marks that row ``reopened_at`` and sends ``task_completion_reopened`` once.
  A reopened row never becomes active again; completing the instance again creates
  another row (and another ``task_completed``).
- Schedule revisions never touch completions: the key and schedule version an event
  carries stay valid even after the schedule that generated them is replaced.

So ``completion_id`` identifies exactly one complete → (optional) reopen cycle, and
receivers can key their idempotency on ``(completion_id, event kind)``.

Dispatch happens **inside** the completing transaction, not on commit: a receiver's
database work (e.g. a reward grant) commits or rolls back together with the completion,
and a receiver that raises aborts the completion. Receivers must therefore only do
transactional database work; anything external (push notifications, analytics) must be
deferred by the receiver itself with ``transaction.on_commit``.
Task code never imports consumer code; consumers connect to these signals.
"""

from dataclasses import dataclass
from datetime import date, datetime
from uuid import UUID

from django.dispatch import Signal

from apps.tasks.models import TaskCompletion

# Receivers are called with ``sender=TaskCompletion`` and ``event=<dataclass>``.
task_completed = Signal()
task_completion_reopened = Signal()


@dataclass(frozen=True)
class TaskCompletedEvent:
    completion_id: UUID
    # Stable logical instance, "<task id>:<YYYY-MM-DD | undated:n>".
    occurrence_key: str
    schedule_id: UUID
    task_id: UUID
    user_id: int
    category_id: UUID | None
    difficulty: int
    scheduled_for: date | None
    completed_at: datetime


@dataclass(frozen=True)
class TaskCompletionReopenedEvent:
    completion_id: UUID
    occurrence_key: str
    task_id: UUID
    user_id: int
    reopened_at: datetime


def publish_completed(completion: TaskCompletion, occurrence_key: str) -> None:
    task = completion.task
    event = TaskCompletedEvent(
        completion_id=completion.id,
        occurrence_key=occurrence_key,
        schedule_id=completion.schedule_id,
        task_id=task.id,
        user_id=task.user_id,
        category_id=task.category_id,
        # The task's state at completion time; the reward ledger stores the amounts it
        # derives, so later edits to the task never change past rewards.
        difficulty=task.difficulty,
        scheduled_for=completion.scheduled_for,
        completed_at=completion.completed_at,
    )
    # send(), not send_robust(): a failing receiver must roll the completion back rather
    # than leave a completion whose consequences were silently skipped.
    task_completed.send(sender=TaskCompletion, event=event)


def publish_reopened(
    completion: TaskCompletion, occurrence_key: str, reopened_at: datetime
) -> None:
    event = TaskCompletionReopenedEvent(
        completion_id=completion.id,
        occurrence_key=occurrence_key,
        task_id=completion.task_id,
        user_id=completion.task.user_id,
        reopened_at=reopened_at,
    )
    task_completion_reopened.send(sender=TaskCompletion, event=event)
