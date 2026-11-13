from datetime import UTC, date, datetime

import pytest
import time_machine
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.accounts.models import User
from tests.factories import UserFactory

# Thursday. All date-sensitive tests run at a fixed instant for determinism.
TODAY = date(2026, 11, 12)
NOW = datetime(2026, 11, 12, 15, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _isolated_throttle_cache():
    # Throttle counters live in the cache; clearing it keeps tests order-independent.
    cache.clear()


@pytest.fixture
def frozen_time():
    with time_machine.travel(NOW, tick=False) as traveller:
        yield traveller


@pytest.fixture
def user(db) -> User:
    return UserFactory()


@pytest.fixture
def api_client() -> APIClient:
    return APIClient()


@pytest.fixture
def auth_client(user: User) -> APIClient:
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def other_user(db) -> User:
    return UserFactory()


@pytest.fixture
def other_client(other_user: User) -> APIClient:
    client = APIClient()
    client.force_authenticate(user=other_user)
    return client
