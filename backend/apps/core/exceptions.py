"""Domain exception base and the single error envelope.

Every API error response has the shape::

    {"error": {"code": "<machine_code>", "message": "<human text>", "details": {...}}}

so mobile and future clients (e.g. Godot) handle errors uniformly. The sync endpoint
reuses ``describe_exception`` so per-operation errors have the same shape.
"""

import logging
from dataclasses import dataclass, field
from typing import Any

from django.conf import settings
from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.db import IntegrityError
from django.http import Http404
from rest_framework import exceptions as drf_exceptions
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

logger = logging.getLogger(__name__)


class DomainError(Exception):
    """A business-rule violation that services raise and the API maps to a response.

    Services stay HTTP-agnostic: they pick a stable ``code`` and the HTTP status is
    declared once per subclass rather than decided in views.
    """

    status_code: int = status.HTTP_400_BAD_REQUEST
    default_code: str = "domain_error"

    def __init__(
        self, message: str, *, code: str | None = None, details: dict[str, Any] | None = None
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code or self.default_code
        self.details = details or {}


class DomainConflictError(DomainError):
    status_code = status.HTTP_409_CONFLICT
    default_code = "conflict"


@dataclass(frozen=True)
class ErrorDescription:
    status_code: int
    code: str
    message: str
    details: Any = field(default_factory=dict)

    def as_payload(self) -> dict[str, Any]:
        return {"code": self.code, "message": self.message, "details": self.details or {}}

    def as_body(self) -> dict[str, Any]:
        return {"error": self.as_payload()}


def as_drf_exception(exc: Exception) -> Exception:
    """Mirror DRF's own translation so Django's exceptions also get the envelope."""
    if isinstance(exc, Http404):
        return drf_exceptions.NotFound()
    if isinstance(exc, DjangoPermissionDenied):
        return drf_exceptions.PermissionDenied()
    return exc


def describe_exception(exc: Exception) -> ErrorDescription | None:
    """Client-safe description of a known exception, or ``None`` if it is unexpected."""
    # Case order matters: ValidationError is an APIException subclass.
    match as_drf_exception(exc):
        case DomainError() as domain_error:
            return ErrorDescription(
                domain_error.status_code,
                domain_error.code,
                domain_error.message,
                domain_error.details,
            )
        case IntegrityError():
            # Services check invariants first; reaching here means a concurrent request won
            # a race against a DB constraint. Report a conflict, never the SQL error text.
            return ErrorDescription(
                status.HTTP_409_CONFLICT,
                "conflict",
                "The request conflicts with the current state.",
            )
        case drf_exceptions.ValidationError() as invalid:
            return ErrorDescription(
                invalid.status_code, "validation_error", "Invalid input.", invalid.detail
            )
        case drf_exceptions.APIException() as api_error:
            codes = api_error.get_codes()
            code = codes if isinstance(codes, str) else api_error.default_code
            return ErrorDescription(api_error.status_code, code, str(api_error.detail))
        case _:
            # Unexpected errors have no client-safe description; callers log them and
            # answer with a generic 500.
            return None


def api_exception_handler(exc: Exception, context: dict[str, Any]) -> Response | None:
    exc = as_drf_exception(exc)
    description = describe_exception(exc)

    if description is None:
        if settings.DEBUG:
            return None  # Let Django render its debug page locally.
        # Application boundary: log with context and hide internals from the client.
        logger.exception("Unhandled API error in %s", context.get("view"), exc_info=exc)
        return Response(
            {"error": {"code": "server_error", "message": "An unexpected error occurred."}},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    if isinstance(exc, IntegrityError):
        logger.warning("Integrity conflict in %s: %s", context.get("view"), type(exc).__name__)

    # DRF's handler sets protocol headers (WWW-Authenticate, Retry-After); keep them.
    response = drf_exception_handler(exc, context) or Response()
    response.status_code = description.status_code
    response.data = description.as_body()
    return response
