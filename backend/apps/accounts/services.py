from dataclasses import dataclass, field
from typing import Any

from django.db import transaction

from apps.accounts.models import User, UserSettings


@dataclass(frozen=True)
class RegistrationData:
    email: str
    password: str
    display_name: str = ""
    timezone: str = "UTC"


@dataclass(frozen=True)
class ProfileUpdate:
    """Partial update: only keys present in ``user_fields`` / ``settings_fields`` change."""

    user_fields: dict[str, Any] = field(default_factory=dict)
    settings_fields: dict[str, Any] = field(default_factory=dict)


@transaction.atomic
def register_user(registration: RegistrationData) -> User:
    # User and settings are created together so every account always has settings;
    # task scheduling relies on the user's timezone being present.
    user = User.objects.create_user(
        email=registration.email,
        password=registration.password,
        display_name=registration.display_name,
    )
    UserSettings.objects.create(user=user, timezone=registration.timezone)
    return user


@transaction.atomic
def update_profile(user: User, update: ProfileUpdate) -> User:
    if update.user_fields:
        for name, value in update.user_fields.items():
            setattr(user, name, value)
        user.save(update_fields=list(update.user_fields))

    if update.settings_fields:
        user_settings = user.settings
        for name, value in update.settings_fields.items():
            setattr(user_settings, name, value)
        user_settings.save(update_fields=[*update.settings_fields, "updated_at"])
    return user
