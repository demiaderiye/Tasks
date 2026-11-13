from apps.core.exceptions import DomainConflictError, DomainError


class ScheduleTypeChangeError(DomainError):
    default_code = "schedule_type_immutable"


class InvalidCompletionTimeError(DomainError):
    default_code = "invalid_completed_at"


class OccurrenceNotCompletableError(DomainConflictError):
    """Raised with a code naming why: ``occurrence_missed``, ``occurrence_upcoming``,
    ``occurrence_cancelled`` or ``task_archived``."""

    default_code = "occurrence_not_completable"
