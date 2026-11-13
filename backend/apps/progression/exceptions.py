from rest_framework import status

from apps.core.exceptions import DomainConflictError, DomainError


class CharacterNotFoundError(DomainError):
    """The user has not created a character yet (a normal state for Phase 1 accounts)."""

    status_code = status.HTTP_404_NOT_FOUND
    default_code = "character_not_found"


class CharacterAlreadyExistsError(DomainConflictError):
    default_code = "character_exists"


class InvalidAllocationError(DomainError):
    default_code = "invalid_allocation"


class InsufficientAttributePointsError(DomainConflictError):
    default_code = "insufficient_attribute_points"


class AttributeLimitExceededError(DomainError):
    default_code = "attribute_limit_exceeded"


class RewardAlreadySpentError(DomainConflictError):
    """Reopening would claw back gold the character no longer has.

    Unreachable while nothing spends gold (Phase 2); it keeps balances non-negative and
    stops complete → spend → reopen → complete from minting gold once spending exists.
    """

    default_code = "reward_already_spent"
