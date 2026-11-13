from dataclasses import replace
from datetime import date

import factory

from apps.accounts.models import User, UserSettings
from apps.tasks.models import Task, TaskCategory, TaskPriority
from apps.tasks.recurrence import Frequency
from apps.tasks.services import ClientIdentifiers, RecurrenceInput, TaskInput, create_task

TEST_PASSWORD = "correct-horse-battery-staple"


class UserFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = User
        skip_postgeneration_save = True

    email = factory.Sequence(lambda n: f"user{n}@example.com")
    display_name = factory.Faker("first_name")
    password = factory.django.Password(TEST_PASSWORD)
    settings = factory.RelatedFactory(
        "tests.factories.UserSettingsFactory", factory_related_name="user"
    )


class UserSettingsFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = UserSettings

    timezone = "UTC"


class TaskCategoryFactory(factory.django.DjangoModelFactory):
    class Meta:
        model = TaskCategory

    user = factory.SubFactory(UserFactory)
    name = factory.Sequence(lambda n: f"Category {n}")
    color = "#22C55E"


BASE_TASK_INPUT = TaskInput(
    title="Write report",
    description="",
    category=None,
    priority=TaskPriority.MEDIUM,
    difficulty=2,
    due_date=None,
    due_time=None,
    recurrence=None,
)


def make_task(user: User, client_ids: ClientIdentifiers | None = None, **overrides: object) -> Task:
    """Create a task through the real service so occurrences are materialized."""
    return create_task(user, replace(BASE_TASK_INPUT, **overrides), client_ids)


def daily(start: date, **overrides: object) -> RecurrenceInput:
    return replace(RecurrenceInput(Frequency.DAILY, start_date=start), **overrides)


def weekly(start: date, weekdays: tuple[int, ...], **overrides: object) -> RecurrenceInput:
    pattern = RecurrenceInput(Frequency.WEEKLY, start_date=start, weekdays=weekdays)
    return replace(pattern, **overrides)
