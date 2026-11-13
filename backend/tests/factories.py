from dataclasses import dataclass, replace
from datetime import date

import factory

from apps.accounts.models import User, UserSettings
from apps.progression.classes import CharacterClass
from apps.progression.models import Character
from apps.progression.services import CharacterCreation, create_character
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


def make_character(
    user: User, character_class: CharacterClass = CharacterClass.FIGHTER, name: str = "Aria"
) -> Character:
    """Create a character through the real service (attributes from the class)."""
    return create_character(user, CharacterCreation(name, character_class)).character


def occurrence_key(task: Task, day: date | None = None, *, segment: int = 1) -> str:
    """The stable occurrence key of ``task``'s instance on ``day`` (undated if None)."""
    instance = day.isoformat() if day is not None else f"undated:{segment}"
    return f"{task.id}:{instance}"


@dataclass(frozen=True)
class OccurrenceRef:
    """Test handle for a virtual occurrence: what clients address by key."""

    task: Task
    scheduled_for: date | None

    @property
    def id(self) -> str:
        return occurrence_key(self.task, self.scheduled_for)

    @property
    def instance(self) -> str:
        return self.id.split(":", 1)[1]


def occurrence_of(task: Task, day: date | None = None) -> OccurrenceRef:
    """The occurrence of ``task`` on ``day``; for a one-time task, its due date."""
    if day is None:
        day = Task.objects.prefetch_related("schedules").get(pk=task.pk).due_date
    return OccurrenceRef(task, day)
