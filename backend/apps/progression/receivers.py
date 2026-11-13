"""Connects the reward ledger to the task completion event contract (apps.tasks.events).

Receivers run inside the completion transaction, so a reward commits or rolls back with
its completion. Connected once from ``ProgressionConfig.ready``.
"""

from django.dispatch import receiver

from apps.progression.ledger import grant_completion_reward, reverse_completion_reward
from apps.tasks.events import (
    TaskCompletedEvent,
    TaskCompletionReopenedEvent,
    task_completed,
    task_completion_reopened,
)
from apps.tasks.models import TaskCompletion


@receiver(task_completed, sender=TaskCompletion, dispatch_uid="progression.grant_reward")
def grant_reward_on_completion(
    sender: type[TaskCompletion], event: TaskCompletedEvent, **kwargs: object
) -> None:
    grant_completion_reward(event)


@receiver(
    task_completion_reopened, sender=TaskCompletion, dispatch_uid="progression.reverse_reward"
)
def reverse_reward_on_reopen(
    sender: type[TaskCompletion], event: TaskCompletionReopenedEvent, **kwargs: object
) -> None:
    reverse_completion_reward(event)
