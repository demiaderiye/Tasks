from dataclasses import dataclass
from datetime import date, datetime, timedelta

from django.db.models import Q, QuerySet
from django.utils import timezone

from apps.accounts.models import User
from apps.sync import config
from apps.tasks.models import Task, TaskCategory, TaskOccurrence
from apps.tasks.scheduling import user_today
from apps.tasks.selectors import occurrences_with_state, owned_categories, owned_tasks


@dataclass(frozen=True)
class ChangeFeed:
    categories: QuerySet[TaskCategory]
    tasks: QuerySet[Task]
    occurrences: QuerySet[TaskOccurrence]
    cursor: datetime
    today: date


def build_change_feed(user: User, since: datetime | None) -> ChangeFeed:
    """Rows changed since ``since`` (everything when ``None``).

    Categories are always sent in full: the set is small, and it lets clients detect
    deletions without category tombstones.
    """
    # Taken before reading so nothing committed during the read can be skipped.
    cursor = timezone.now()
    today = user_today(user)
    lookback_start = today - timedelta(days=config.SYNC_OCCURRENCE_LOOKBACK_DAYS)

    tasks = owned_tasks(user)
    occurrences = occurrences_with_state(user).filter(
        Q(scheduled_for__gte=lookback_start)
        | Q(scheduled_for__isnull=True)
        # One-time occurrences are one per task, so always sending them is bounded and
        # keeps long-overdue one-time tasks visible offline.
        | Q(task__recurrence_rule__isnull=True)
    )
    if since is not None:
        threshold = since - config.SYNC_CURSOR_OVERLAP
        tasks = tasks.filter(updated_at__gte=threshold)
        occurrences = occurrences.filter(updated_at__gte=threshold)

    return ChangeFeed(
        categories=owned_categories(user),
        tasks=tasks,
        occurrences=occurrences.order_by("scheduled_for"),
        cursor=cursor,
        today=today,
    )
