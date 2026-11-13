from collections.abc import Sequence
from typing import Any

from drf_spectacular.utils import extend_schema
from rest_framework import generics, permissions, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.serializers import BaseSerializer
from rest_framework.throttling import BaseThrottle, ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from apps.accounts.models import User
from apps.accounts.request_user import authenticated_user
from apps.accounts.serializers import (
    EmailTokenObtainPairSerializer,
    LogoutSerializer,
    ProfileSerializer,
    RegistrationSerializer,
)
from apps.accounts.services import ProfileUpdate, RegistrationData, register_user, update_profile
from apps.core.exceptions import DomainError


class AuthThrottleMixin:
    """Rate-limits credential endpoints to slow down password guessing and token abuse."""

    throttle_classes: Sequence[type[BaseThrottle]] = (ScopedRateThrottle,)
    throttle_scope = "auth"


def _issue_tokens(user: User) -> dict[str, str]:
    refresh = RefreshToken.for_user(user)
    return {"refresh": str(refresh), "access": str(refresh.access_token)}


class RegisterView(AuthThrottleMixin, APIView):
    permission_classes = (permissions.AllowAny,)
    authentication_classes = ()

    @extend_schema(request=RegistrationSerializer, responses={201: ProfileSerializer})
    def post(self, request: Request) -> Response:
        serializer = RegistrationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = register_user(RegistrationData(**serializer.validated_data))
        # Return tokens immediately so the app does not need a second login round-trip.
        body = {"user": ProfileSerializer(user).data, "tokens": _issue_tokens(user)}
        return Response(body, status=status.HTTP_201_CREATED)


class LoginView(AuthThrottleMixin, TokenObtainPairView):
    serializer_class = EmailTokenObtainPairSerializer


class RefreshView(AuthThrottleMixin, TokenRefreshView):
    pass


class LogoutView(AuthThrottleMixin, APIView):
    # Possession of the refresh token is the credential here, so logout still works
    # after the short-lived access token has expired.
    permission_classes = (permissions.AllowAny,)
    authentication_classes = ()

    @extend_schema(request=LogoutSerializer, responses={204: None})
    def post(self, request: Request) -> Response:
        serializer = LogoutSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            RefreshToken(serializer.validated_data["refresh"]).blacklist()
        except TokenError as exc:
            raise DomainError("Refresh token is invalid or expired.", code="invalid_token") from exc
        return Response(status=status.HTTP_204_NO_CONTENT)


class ProfileView(generics.RetrieveUpdateAPIView[User]):
    serializer_class = ProfileSerializer
    http_method_names = ("get", "patch", "head", "options")

    def get_object(self) -> User:
        user_id = authenticated_user(self.request).pk
        return User.objects.select_related("settings").get(pk=user_id)

    def perform_update(self, serializer: BaseSerializer[User]) -> None:
        validated: dict[str, Any] = dict(serializer.validated_data)
        settings_fields = validated.pop("settings", {})
        serializer.instance = update_profile(
            authenticated_user(self.request),
            ProfileUpdate(user_fields=validated, settings_fields=settings_fields),
        )
