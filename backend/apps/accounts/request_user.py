from rest_framework.exceptions import NotAuthenticated
from rest_framework.request import Request

from apps.accounts.models import User


def authenticated_user(request: Request) -> User:
    """Return the request's user typed as ``User``.

    Views behind ``IsAuthenticated`` never see an anonymous user, but the type is
    ``User | AnonymousUser``; narrowing here keeps ownership filters type-safe and fails
    closed if a view is ever misconfigured without authentication.
    """
    user = request.user
    if not isinstance(user, User):
        raise NotAuthenticated()
    return user
