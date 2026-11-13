from typing import Any

from django.contrib.auth import password_validation
from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer

from apps.accounts.models import User, UserSettings
from apps.accounts.validators import validate_timezone_name


class RegistrationSerializer(serializers.Serializer[User]):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, trim_whitespace=False)
    display_name = serializers.CharField(max_length=80, required=False, allow_blank=True)
    timezone = serializers.CharField(max_length=64, required=False, default="UTC")

    def validate_email(self, value: str) -> str:
        normalized = value.strip().lower()
        if User.objects.filter(email=normalized).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return normalized

    def validate_timezone(self, value: str) -> str:
        validate_timezone_name(value)
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        # Run Django's configured password validators against an unsaved user so
        # similarity checks (e.g. password resembling the email) work at registration.
        candidate = User(email=attrs["email"], display_name=attrs.get("display_name", ""))
        password_validation.validate_password(attrs["password"], candidate)
        return attrs


class UserSettingsSerializer(serializers.ModelSerializer[UserSettings]):
    class Meta:
        model = UserSettings
        fields = ("timezone", "notifications_enabled", "daily_reminder_time")


class ProfileSerializer(serializers.ModelSerializer[User]):
    settings = UserSettingsSerializer()

    class Meta:
        model = User
        fields = ("id", "email", "display_name", "date_joined", "settings")
        read_only_fields = ("id", "email", "date_joined")


class EmailTokenObtainPairSerializer(TokenObtainPairSerializer):
    def validate(self, attrs: dict[str, Any]) -> dict[str, str]:
        # Emails are stored lowercased at registration; match that at login.
        attrs[self.username_field] = attrs[self.username_field].strip().lower()
        return super().validate(attrs)


class LogoutSerializer(serializers.Serializer[None]):
    refresh = serializers.CharField()
