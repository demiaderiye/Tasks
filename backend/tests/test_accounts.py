import pytest
from django.urls import reverse
from rest_framework.throttling import ScopedRateThrottle
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.models import User
from tests.factories import TEST_PASSWORD

pytestmark = pytest.mark.django_db

REGISTER_URL = reverse("auth-register")
LOGIN_URL = reverse("auth-login")
REFRESH_URL = reverse("auth-refresh")
LOGOUT_URL = reverse("auth-logout")
PROFILE_URL = reverse("profile")


def register(api_client, **overrides):
    payload = {
        "email": "New.User@Example.com",
        "password": TEST_PASSWORD,
        "display_name": "New",
        "timezone": "America/Chicago",
        **overrides,
    }
    return api_client.post(REGISTER_URL, payload)


class TestRegistration:
    def test_creates_user_with_settings_and_returns_tokens(self, api_client):
        response = register(api_client)

        assert response.status_code == 201
        body = response.json()
        assert body["user"]["email"] == "new.user@example.com"
        assert body["user"]["settings"]["timezone"] == "America/Chicago"
        assert {"access", "refresh"} <= body["tokens"].keys()
        assert User.objects.get(email="new.user@example.com").settings.timezone == (
            "America/Chicago"
        )

    def test_rejects_duplicate_email_case_insensitively(self, api_client, user):
        response = register(api_client, email=user.email.upper())

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "validation_error"
        assert "email" in response.json()["error"]["details"]

    def test_rejects_weak_password(self, api_client):
        response = register(api_client, password="12345678")

        assert response.status_code == 400

    def test_rejects_invalid_timezone(self, api_client):
        response = register(api_client, timezone="Mars/Olympus")

        assert response.status_code == 400
        assert "timezone" in response.json()["error"]["details"]

    def test_never_returns_password(self, api_client):
        response = register(api_client)

        assert "password" not in response.content.decode()


class TestLoginRefreshLogout:
    def test_login_is_case_insensitive_on_email(self, api_client, user):
        response = api_client.post(
            LOGIN_URL, {"email": user.email.upper(), "password": TEST_PASSWORD}
        )

        assert response.status_code == 200
        assert {"access", "refresh"} <= response.json().keys()

    def test_login_with_wrong_password_fails(self, api_client, user):
        response = api_client.post(LOGIN_URL, {"email": user.email, "password": "wrong-pass"})

        assert response.status_code == 401
        assert response.json()["error"]["code"] == "no_active_account"

    def test_refresh_rotates_and_old_token_is_rejected(self, api_client, user):
        refresh = str(RefreshToken.for_user(user))

        first = api_client.post(REFRESH_URL, {"refresh": refresh})
        replay = api_client.post(REFRESH_URL, {"refresh": refresh})

        assert first.status_code == 200
        assert first.json()["refresh"] != refresh
        assert replay.status_code == 401

    def test_logout_blacklists_refresh_token(self, api_client, user):
        refresh = str(RefreshToken.for_user(user))

        logout = api_client.post(LOGOUT_URL, {"refresh": refresh})
        after = api_client.post(REFRESH_URL, {"refresh": refresh})

        assert logout.status_code == 204
        assert after.status_code == 401

    def test_logout_with_garbage_token_returns_error_envelope(self, api_client):
        response = api_client.post(LOGOUT_URL, {"refresh": "not-a-token"})

        assert response.status_code == 400
        assert response.json()["error"]["code"] == "invalid_token"

    def test_login_is_throttled(self, api_client, user, monkeypatch):
        # DRF copies throttle rates onto the class at import time, so patch it there.
        monkeypatch.setattr(ScopedRateThrottle, "THROTTLE_RATES", {"auth": "2/minute"})
        credentials = {"email": user.email, "password": "wrong-pass"}

        statuses = [api_client.post(LOGIN_URL, credentials).status_code for _ in range(3)]

        assert statuses[-1] == 429


class TestProfile:
    def test_requires_authentication(self, api_client):
        response = api_client.get(PROFILE_URL)

        assert response.status_code == 401
        assert response.json()["error"]["code"] == "not_authenticated"

    def test_returns_own_profile(self, auth_client, user):
        response = auth_client.get(PROFILE_URL)

        assert response.status_code == 200
        assert response.json()["email"] == user.email

    def test_partial_update_of_settings_and_name(self, auth_client, user):
        response = auth_client.patch(
            PROFILE_URL,
            {"display_name": "Hero", "settings": {"timezone": "Europe/Berlin"}},
            format="json",
        )

        assert response.status_code == 200
        user.refresh_from_db()
        user.settings.refresh_from_db()
        assert user.display_name == "Hero"
        assert user.settings.timezone == "Europe/Berlin"
        # Notification preferences are per device, not account settings.
        assert set(response.json()["settings"]) == {"timezone"}

    def test_email_is_read_only(self, auth_client, user):
        original = user.email

        auth_client.patch(PROFILE_URL, {"email": "hijack@example.com"}, format="json")

        user.refresh_from_db()
        assert user.email == original

    def test_rejects_invalid_timezone(self, auth_client):
        response = auth_client.patch(
            PROFILE_URL, {"settings": {"timezone": "Nowhere/Land"}}, format="json"
        )

        assert response.status_code == 400
