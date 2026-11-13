"""Completing and reopening occurrences.

Both operations are idempotent by meaning: completing a completed occurrence returns the
existing completion, reopening an open one is a no-op. Together with the per-occurrence
row lock and the partial unique index, a retried or concurrent request can never create
a second active completion.
"""

from dataclasses import dataclass, replace
from datetime import date, datetime
from uuid import UUID

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.accounts.models import User
from apps.tasks import config
from apps.tasks.events import publish_completed, publish_reopened
from apps.tasks.exceptions import InvalidCompletionTimeError, OccurrenceNotCompletableError
from apps.tasks.models import CompletionSource, TaskCompletion, TaskOccurrence
from apps.tasks.occurrence_state import completion_blocker
from apps.tasks.scheduling import local_today
from apps.tasks.selectors import occurrence_facts, occurrences_with_state


@dataclass(frozen=True)
class CompletionRequest:
    occurrence_id: UUID
    source: CompletionSource = CompletionSource.ONLINE
    # When the user actually completed it (device time for offline). Defaults to now.
    completed_at: datetime | None = None


@dataclass(frozen=True)
class CompletionResult:
    completion: TaskCompletion
    occurrence: TaskOccurrence
    created: bool


@dataclass(frozen=True)
class ReopenResult:
    occurrence: TaskOccurrence
    reopened: bool


def complete_occurrence(user: User, request: CompletionRequest) -> CompletionResult:
    with transaction.atomic():
        occurrence = _lock_owned_occurrence(user, request.occurrence_id)
        existing = _active_completion(occurrence)
        if existing is not None:
            return CompletionResult(existing, occurrence, created=False)

        now = timezone.now()
        completed_at = _validated_completed_at(request.completed_at, now)
        # Eligibility is judged as of the user's local date at completion time, so a
        # completion made offline yesterday evening is still valid when synced today.
        _ensure_completable(occurrence, local_today(user.settings.timezone, completed_at))

        completion = TaskCompletion.objects.create(
            occurrence=occurrence, completed_at=completed_at, source=request.source
        )
        _touch(occurrence, now)
        publish_completed(completion)
    return CompletionResult(completion, _reload(user, occurrence.id), created=True)


def reopen_occurrence(user: User, occurrence_id: UUID) -> ReopenResult:
    with transaction.atomic():
        occurrence = _lock_owned_occurrence(user, occurrence_id)
        completion = _active_completion(occurrence)
        if completion is None:
            return ReopenResult(occurrence, reopened=False)

        # Only reopen what could be completed again; otherwise reopening a missed
        # occurrence would strand it in a state the user can never resolve.
        _ensure_completable(occurrence, local_today(user.settings.timezone), ignore_completion=True)
        now = timezone.now()
        completion.reopened_at = now
        completion.save(update_fields=["reopened_at", "updated_at"])
        _touch(occurrence, now)
        publish_reopened(completion, now)
    return ReopenResult(_reload(user, occurrence.id), reopened=True)


def _lock_owned_occurrence(user: User, occurrence_id: UUID) -> TaskOccurrence:
    # Lock only the occurrence row (not the joined task) to serialize completion of the
    # same occurrence without blocking unrelated edits to the task.
    occurrence = (
        occurrences_with_state(user)
        .select_for_update(of=("self",))
        .select_related("task__user__settings")
        .filter(pk=occurrence_id)
        .first()
    )
    if occurrence is None:
        # Same response for "missing" and "someone else's" to avoid leaking existence.
        raise NotFound("Occurrence not found.")
    return occurrence


def _active_completion(occurrence: TaskOccurrence) -> TaskCompletion | None:
    return occurrence.completions.filter(reopened_at__isnull=True).first()


def _validated_completed_at(completed_at: datetime | None, now: datetime) -> datetime:
    if completed_at is None:
        return now
    if completed_at > now + config.COMPLETION_CLOCK_SKEW:
        raise InvalidCompletionTimeError("completed_at cannot be in the future.")
    if completed_at < now - config.MAX_COMPLETION_BACKDATE:
        raise InvalidCompletionTimeError("completed_at is too far in the past to accept.")
    return min(completed_at, now)


def _ensure_completable(
    occurrence: TaskOccurrence, as_of: date, *, ignore_completion: bool = False
) -> None:
    if not occurrence.task.is_active:
        raise OccurrenceNotCompletableError("The task is archived.", code="task_archived")
    facts = occurrence_facts(occurrence)
    if ignore_completion:
        facts = replace(facts, is_completed=False)
    blocker = completion_blocker(facts, as_of)
    if blocker is not None:
        raise OccurrenceNotCompletableError(
            f"This occurrence cannot be completed (it is {blocker.value}).",
            code=f"occurrence_{blocker.value}",
        )


def _touch(occurrence: TaskOccurrence, now: datetime) -> None:
    # Completion state is derived, but the change feed keys on updated_at.
    TaskOccurrence.objects.filter(pk=occurrence.pk).update(updated_at=now)


def _reload(user: User, occurrence_id: UUID) -> TaskOccurrence:
    return occurrences_with_state(user).get(pk=occurrence_id)
