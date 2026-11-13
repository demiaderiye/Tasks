import pytest
from django.db import IntegrityError
from django.urls import reverse

from apps.tasks.models import Task, TaskCategory
from tests.factories import TaskCategoryFactory, make_task

pytestmark = pytest.mark.django_db

LIST_URL = reverse("category-list")


def detail_url(category: TaskCategory) -> str:
    return reverse("category-detail", args=[category.id])


class TestCategoryApi:
    def test_create_and_list_own_categories(self, auth_client, user, other_user):
        TaskCategoryFactory(user=other_user, name="Not mine")

        created = auth_client.post(LIST_URL, {"name": "Fitness", "color": "#22C55E"})
        listed = auth_client.get(LIST_URL)

        assert created.status_code == 201
        assert [c["name"] for c in listed.json()["results"]] == ["Fitness"]

    def test_name_is_unique_per_user_case_insensitively(self, auth_client, user, other_user):
        TaskCategoryFactory(user=user, name="Work")
        TaskCategoryFactory(user=other_user, name="Health")

        duplicate = auth_client.post(LIST_URL, {"name": " work ", "color": "#000000"})
        same_as_other_user = auth_client.post(LIST_URL, {"name": "Health", "color": "#000000"})

        assert duplicate.status_code == 400
        assert same_as_other_user.status_code == 201

    def test_rename_to_own_name_with_different_case_is_allowed(self, auth_client, user):
        category = TaskCategoryFactory(user=user, name="work")

        response = auth_client.patch(detail_url(category), {"name": "Work"})

        assert response.status_code == 200
        assert response.json()["name"] == "Work"

    @pytest.mark.parametrize("color", ["red", "#12345", "#GGGGGG", "22C55E"])
    def test_rejects_invalid_colors(self, auth_client, color):
        response = auth_client.post(LIST_URL, {"name": "X", "color": color})

        assert response.status_code == 400
        assert "color" in response.json()["error"]["details"]

    def test_cannot_read_or_modify_another_users_category(self, auth_client, other_user):
        foreign = TaskCategoryFactory(user=other_user)

        assert auth_client.get(detail_url(foreign)).status_code == 404
        assert auth_client.patch(detail_url(foreign), {"name": "Hijack"}).status_code == 404
        assert auth_client.delete(detail_url(foreign)).status_code == 404

    def test_delete_detaches_tasks_and_bumps_their_updated_at(self, auth_client, user):
        category = TaskCategoryFactory(user=user)
        task = make_task(user, category=category)
        before = task.updated_at

        response = auth_client.delete(detail_url(category))

        task.refresh_from_db()
        assert response.status_code == 204
        assert task.category is None
        assert task.updated_at > before
        assert Task.objects.filter(pk=task.pk).exists()

    def test_put_is_not_allowed(self, auth_client, user):
        category = TaskCategoryFactory(user=user)

        response = auth_client.put(detail_url(category), {"name": "A", "color": "#000000"})

        assert response.status_code == 405


class TestCategoryConstraints:
    def test_database_enforces_case_insensitive_uniqueness(self, user):
        TaskCategoryFactory(user=user, name="Learning")

        with pytest.raises(IntegrityError):
            TaskCategoryFactory(user=user, name="LEARNING")

    def test_database_enforces_hex_color(self, user):
        with pytest.raises(IntegrityError):
            TaskCategoryFactory(user=user, color="blue")
