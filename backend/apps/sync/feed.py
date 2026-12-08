from dataclasses import dataclass
from datetime import date, datetime, timedelta
from uuid import UUID

from django.db.models import QuerySet
from django.utils import timezone

from apps.accounts.models import User
from apps.sync import config
from apps.tasks import config as task_config
from apps.tasks.models import Task, TaskCategory, TaskCompletion
from apps.tasks.occurrences import VirtualOccurrence, sync_occurrences
from apps.tasks.scheduling import local_today, user_today
from apps.tasks.selectors import owned_categories, owned_tasks


@dataclass(frozen=True)
class ChangeFeed:
    categories: QuerySet[TaskCategory]
    tasks: list[Task]
    occurrences: list[VirtualOccurrence]
    # Tasks whose occurrences the device must replace wholesale (schedule may have
    # changed): it drops its non-pending rows for them before upserting ``occurrences``.
    replaced_occurrence_tasks: list[UUID]
    cursor: datetime
    today: date


def build_change_feed(user: User, since: datetime | None) -> ChangeFeed:
    """Rows changed since ``since`` (everything when ``None``).

    Occurrences are virtual, so "changed" is derived: every occurrence of a task edited
    since the cursor (its schedule may differ), dates that entered the device window since
    the last sync, and instances whose completion changed. Categories are always sent in
    full: the set is small, and it lets clients detect deletions without tombstones.
    """
    # Taken before reading so nothing committed during the read can be skipped.
    cursor = timezone.now()
    today = user_today(user)
    window_start = today - timedelta(days=config.SYNC_OCCURRENCE_LOOKBACK_DAYS)
    window_end = today + timedelta(days=task_config.OCCURRENCE_WINDOW_DAYS)
    # Reminder rules travel with each task (TaskSerializer), one extra query in all.
    tasks = list(owned_tasks(user).prefetch_related("reminders"))
    occurrences = sync_occurrences(tasks, window_start, window_end, today)

    if since is None:
        changed_tasks = tasks
        delivered = occurrences
    else:
        threshold = since - config.SYNC_CURSOR_OVERLAP
        changed_tasks = [task for task in tasks if task.updated_at >= threshold]
        delivered = _changed_occurrences(user, occurrences, changed_tasks, threshold)

    return ChangeFeed(
        categories=owned_categories(user),
        tasks=changed_tasks,
        occurrences=delivered,
        replaced_occurrence_tasks=[task.id for task in changed_tasks],
        cursor=cursor,
        today=today,
    )


def _changed_occurrences(
    user: User,
    occurrences: list[VirtualOccurrence],
    changed_tasks: list[Task],
    threshold: datetime,
) -> list[VirtualOccurrence]:
    replaced = {task.id for task in changed_tasks}
    # The window end at the previous sync: later dates are new to the device.
    previous_end = local_today(user.settings.timezone, threshold) + timedelta(
        days=task_config.OCCURRENCE_WINDOW_DAYS
    )
    completion_changes = set(
        TaskCompletion.objects.filter(task__user=user, updated_at__gte=threshold).values_list(
            "task_id", "occurrence_key"
        )
    )
    return [
        occurrence
        for occurrence in occurrences
        if occurrence.task.id in replaced
        or (occurrence.scheduled_for is not None and occurrence.scheduled_for > previous_end)
        or (occurrence.task.id, occurrence.instance.key) in completion_changes
        or _carried_completion_changed(occurrence, threshold)
    ]


def _carried_completion_changed(occurrence: VirtualOccurrence, threshold: datetime) -> bool:
    # A one-time instance whose date moved shows a completion recorded under another key.
    completion = occurrence.completion
    return completion is not None and completion.updated_at >= threshold
