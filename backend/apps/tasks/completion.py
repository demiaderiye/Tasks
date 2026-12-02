"""Completing and reopening (virtual) occurrences.

Both operations are idempotent by meaning: completing a completed instance returns the
existing completion, reopening an open one is a no-op. Completing also raises the user's
longest-streak records in the same transaction; reopening never lowers them (they are
historical achievements). With the task row lock and the
partial unique index on ``(task, occurrence_key)``, a retried, concurrent or
other-device request can never create a second active completion for an instance.

Schedule revisions vs. offline completions: a completion is judged against the
schedule *as it stood when the user tapped it* (``completed_at``), so a revision made on
another device before the completion syncs cannot invalidate it. If the instance is not
in that schedule, the current one is tried (this device's own offline edit synced just
before). The completion records the version that generated the instance.
"""

from dataclasses import dataclass
from datetime import date, datetime

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.tasks import config
from apps.tasks.exceptions import InvalidCompletionTimeError, OccurrenceNotCompletableError
from apps.tasks.models import CompletionSource, Task, TaskCompletion
from apps.tasks.occurrence_state import OccurrenceFacts, completion_blocker
from apps.tasks.occurrences import (
    CompletionIndex,
    OccurrenceKey,
    VirtualOccurrence,
    occurrence_for_key,
    resolve_occurrence_key,
)
from apps.tasks.scheduling import local_today, timeline_for
from apps.tasks.streaks import record_longest_streaks
from apps.tasks.timeline import Instance, TaskTimeline


@dataclass(frozen=True)
class CompletionRequest:
    # A stable occurrence key, or a legacy occurrence UUID from an older client.
    occurrence: str
    source: CompletionSource = CompletionSource.ONLINE
    # When the user actually completed it (device time for offline). Defaults to now.
    completed_at: datetime | None = None


@dataclass(frozen=True)
class CompletionResult:
    completion: TaskCompletion
    occurrence: VirtualOccurrence
    created: bool


@dataclass(frozen=True)
class ReopenResult:
    occurrence: VirtualOccurrence
    # The completion this call reopened; None when the instance was already open.
    completion: TaskCompletion | None


def complete_occurrence(user: User, request: CompletionRequest) -> CompletionResult:
    with transaction.atomic():
        key = resolve_occurrence_key(user, request.occurrence)
        task = _lock_owned_task(user, key)
        timeline = timeline_for(task)
        now = timezone.now()
        completed_at = _validated_completed_at(request.completed_at, now)
        existing = _active_completion(task, timeline, key, timeline.find(key.instance))
        if existing is not None:
            return CompletionResult(existing, _occurrence(user, task, key), created=False)

        # Eligibility is judged as of the user's local date at completion time, so a
        # completion made offline yesterday evening is still valid when synced today.
        as_of = local_today(user.settings.timezone, completed_at)
        instance, judged_by = _eligible_instance(task, timeline, key, completed_at, as_of)
        existing = _active_completion(task, timeline, key, instance)
        if existing is not None:  # a moved one-time instance that is already done
            return CompletionResult(existing, _occurrence(user, task, key), created=False)
        _ensure_completable(task, judged_by, instance, as_of)

        completion = TaskCompletion.objects.create(
            task=task,
            schedule_id=instance.schedule.schedule_id,
            occurrence_key=instance.key,
            scheduled_for=instance.scheduled_for,
            completed_at=completed_at,
            source=request.source,
        )
        record_longest_streaks(user, task.id)
    return CompletionResult(completion, _occurrence(user, task, key), created=True)


def reopen_occurrence(user: User, occurrence: str) -> ReopenResult:
    with transaction.atomic():
        key = resolve_occurrence_key(user, occurrence)
        task = _lock_owned_task(user, key)
        timeline = timeline_for(task)
        instance = timeline.find(key.instance)
        completion = _active_completion(task, timeline, key, instance)
        if completion is None:
            return ReopenResult(_occurrence(user, task, key), completion=None)

        # Only reopen what could be completed again under the current schedule;
        # otherwise reopening would strand an instance the user can never resolve.
        today = local_today(user.settings.timezone)
        if instance is None:
            raise OccurrenceNotCompletableError(
                "This occurrence is no longer part of the task's schedule.",
                code="occurrence_cancelled",
            )
        _ensure_completable(task, timeline, instance, today)
        completion.reopened_at = timezone.now()
        completion.save(update_fields=["reopened_at", "updated_at"])
    return ReopenResult(_occurrence(user, task, key), completion=completion)


def _lock_owned_task(user: User, key: OccurrenceKey) -> Task:
    # The task row lock serializes completions of the task's instances with each other
    # and with schedule revisions (services.update_task takes the same lock).
    task = (
        Task.objects.select_for_update(of=("self",))
        .filter(pk=key.task_id, user=user)
        .select_related("user__settings")
        .prefetch_related("schedules")
        .first()
    )
    if task is None:
        # Same response for "missing" and "someone else's" to avoid leaking existence.
        raise NotFound("Occurrence not found.")
    return task


def _eligible_instance(
    task: Task, timeline: TaskTimeline, key: OccurrenceKey, completed_at: datetime, as_of: date
) -> tuple[Instance, TaskTimeline]:
    """The instance and the timeline that judges it: the schedule as of the tap first
    (keeping the user's original context), else the current one."""
    then = timeline.as_of(completed_at)
    for candidate in (then, timeline):
        instance = candidate.find(key.instance)
        if instance is not None:
            return instance, candidate
    raise OccurrenceNotCompletableError(
        "This occurrence is not part of the task's schedule (it is cancelled).",
        code="occurrence_cancelled",
    )


def _active_completion(
    task: Task, timeline: TaskTimeline, key: OccurrenceKey, instance: Instance | None
) -> TaskCompletion | None:
    active = TaskCompletion.objects.filter(task=task, reopened_at__isnull=True).select_related(
        "schedule"
    )
    by_key = active.filter(occurrence_key=key.instance).first()
    if by_key is not None or instance is None or instance.segment is None:
        return by_key
    segment = timeline.segment_versions(instance.segment)
    return CompletionIndex(active.filter(schedule__version__in=segment)).for_instance(
        task.id, instance, timeline
    )


def _validated_completed_at(completed_at: datetime | None, now: datetime) -> datetime:
    if completed_at is None:
        return now
    if completed_at > now + config.COMPLETION_CLOCK_SKEW:
        raise InvalidCompletionTimeError("completed_at cannot be in the future.")
    if completed_at < now - config.MAX_COMPLETION_BACKDATE:
        raise InvalidCompletionTimeError("completed_at is too far in the past to accept.")
    return min(completed_at, now)


def _ensure_completable(
    task: Task, timeline: TaskTimeline, instance: Instance, as_of: date
) -> None:
    if not task.is_active:
        raise OccurrenceNotCompletableError("The task is archived.", code="task_archived")
    facts = OccurrenceFacts(
        is_cancelled=False,
        is_completed=False,
        is_recurring=instance.is_recurring,
        scheduled_for=instance.scheduled_for,
        next_scheduled_for=(
            None
            if instance.scheduled_for is None
            else timeline.next_after(instance.scheduled_for, as_of)
        ),
    )
    blocker = completion_blocker(facts, as_of)
    if blocker is not None:
        raise OccurrenceNotCompletableError(
            f"This occurrence cannot be completed (it is {blocker.value}).",
            code=f"occurrence_{blocker.value}",
        )


def _occurrence(user: User, task: Task, key: OccurrenceKey) -> VirtualOccurrence:
    today = local_today(user.settings.timezone)
    fresh = Task.objects.prefetch_related("schedules").get(pk=task.pk)
    occurrence = occurrence_for_key(fresh, key, today)
    if occurrence is None:
        raise NotFound("Occurrence not found.")
    return occurrence
