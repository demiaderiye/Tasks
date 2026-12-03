from dataclasses import dataclass, replace
from datetime import date, datetime

import factory

from apps.accounts.models import User, UserSettings
from apps.tasks.completion import CompletionRequest, CompletionResult, complete_occurrence
from apps.tasks.models import Task, TaskCategory, TaskPriority
from apps.tasks.recurrence import Frequency
from apps.tasks.services import (
    RecurrenceInput,
    TaskInput,
    create_task,
    recurrence_input_from_schedule,
)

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


def make_task(user: User, **overrides: object) -> Task:
    """Create a task through the real service (first schedule version included)."""
    return create_task(user, replace(BASE_TASK_INPUT, **overrides))


def fresh(task: Task) -> Task:
    """Reloaded with its schedule versions, the way selectors load tasks."""
    return Task.objects.prefetch_related("schedules").get(pk=task.pk)


def task_input_for(task: Task, **overrides: object) -> TaskInput:
    """The task's current editable state with ``overrides``, for ``update_task``."""
    current = fresh(task).current_schedule
    base = replace(
        BASE_TASK_INPUT,
        title=task.title,
        due_date=current.due_date,
        due_time=current.due_time,
        recurrence=recurrence_input_from_schedule(current),
    )
    return replace(base, **overrides)


def complete(
    user: User, task: Task, day: date | None = None, completed_at: datetime | None = None
) -> CompletionResult:
    """Complete ``task``'s instance on ``day`` through the real service."""
    request = CompletionRequest(occurrence_key(task, day), completed_at=completed_at)
    return complete_occurrence(user, request)


def daily(start: date, **overrides: object) -> RecurrenceInput:
    return replace(RecurrenceInput(Frequency.DAILY, start_date=start), **overrides)


def weekly(start: date, weekdays: tuple[int, ...], **overrides: object) -> RecurrenceInput:
    pattern = RecurrenceInput(Frequency.WEEKLY, start_date=start, weekdays=weekdays)
    return replace(pattern, **overrides)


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
