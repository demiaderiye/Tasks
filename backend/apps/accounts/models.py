from typing import Any, ClassVar

from django.contrib.auth.models import AbstractUser
from django.contrib.auth.models import UserManager as DjangoUserManager
from django.db import models

from apps.accounts.validators import validate_timezone_name
from apps.core.models import TimestampedModel


class UserManager(DjangoUserManager["User"]):
    """Email-based variant of Django's manager; the stock one requires a username."""

    def _create_user_with_email(
        self, email: str, password: str | None, **extra_fields: Any
    ) -> "User":
        if not email:
            raise ValueError("An email address is required.")
        user = self.model(email=self.normalize_email(email).lower(), **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(  # type: ignore[override]
        self, email: str, password: str | None = None, **extra_fields: Any
    ) -> "User":
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user_with_email(email, password, **extra_fields)

    def create_superuser(  # type: ignore[override]
        self, email: str, password: str | None = None, **extra_fields: Any
    ) -> "User":
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        return self._create_user_with_email(email, password, **extra_fields)


class User(AbstractUser):
    # Custom user from day one: swapping AUTH_USER_MODEL after the first migration is
    # notoriously painful, and mobile users sign in with email, not a username.
    username = None  # type: ignore[assignment]
    first_name = None  # type: ignore[assignment]
    last_name = None  # type: ignore[assignment]
    email = models.EmailField(unique=True)
    display_name = models.CharField(max_length=80, blank=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS: ClassVar[list[str]] = []

    objects: ClassVar[UserManager] = UserManager()

    def __str__(self) -> str:
        return self.email


class UserSettings(TimestampedModel):
    user = models.OneToOneField(
        User, on_delete=models.CASCADE, primary_key=True, related_name="settings"
    )
    # IANA name. New tasks capture it so their schedules stay deterministic even if the
    # user later travels and changes this value.
    timezone = models.CharField(max_length=64, default="UTC", validators=[validate_timezone_name])
    # Notification delivery preferences (reminders on/off, daily planning and review) are
    # per device and live on the device; only the task reminder rules are account data.

    class Meta:
        verbose_name_plural = "user settings"

    def __str__(self) -> str:
        return f"Settings for {self.user_id}"
