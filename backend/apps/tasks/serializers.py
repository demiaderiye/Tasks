from typing import Any

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.accounts.models import User
from apps.accounts.request_user import authenticated_user
from apps.tasks import config
from apps.tasks.models import (
    Task,
    TaskCategory,
    TaskCompletion,
    TaskOccurrence,
    TaskPriority,
    TaskRecurrenceRule,
)
from apps.tasks.occurrence_state import OccurrenceState, resolve_state
from apps.tasks.recurrence import Frequency
from apps.tasks.selectors import occurrence_facts, owned_categories
from apps.tasks.services import (
    ClientIdentifiers,
    RecurrenceInput,
    TaskInput,
    recurrence_input_from_rule,
)


def _context_user(serializer: serializers.Field[Any, Any, Any, Any]) -> User:
    return authenticated_user(serializer.context["request"])


class CategorySerializer(serializers.ModelSerializer[TaskCategory]):
    class Meta:
        model = TaskCategory
        fields = ("id", "name", "color", "created_at", "updated_at")
        read_only_fields = ("id", "created_at", "updated_at")
        extra_kwargs = {"color": {"help_text": "Hex color, e.g. #22C55E"}}

    def validate_name(self, value: str) -> str:
        name = value.strip()
        if not name:
            raise serializers.ValidationError("Name cannot be blank.")
        duplicates = owned_categories(_context_user(self)).filter(name__iexact=name)
        if self.instance is not None:
            duplicates = duplicates.exclude(pk=self.instance.pk)
        if duplicates.exists():
            raise serializers.ValidationError("You already have a category with this name.")
        return name


class RecurrenceSerializer(serializers.Serializer[TaskRecurrenceRule]):
    frequency = serializers.ChoiceField(choices=[f.value for f in Frequency])
    interval = serializers.IntegerField(
        min_value=1, max_value=config.MAX_RECURRENCE_INTERVAL, default=1
    )
    weekdays = serializers.ListField(
        child=serializers.IntegerField(min_value=0, max_value=6),
        required=False,
        default=list,
        help_text="Monday=0 .. Sunday=6. Required for weekly recurrence.",
    )
    month_day = serializers.IntegerField(min_value=1, max_value=31, required=False, allow_null=True)
    start_date = serializers.DateField()
    end_date = serializers.DateField(required=False, allow_null=True)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        frequency = Frequency(attrs["frequency"])
        weekdays = sorted(set(attrs.get("weekdays") or []))
        month_day = attrs.get("month_day")
        errors: dict[str, str] = {}

        if frequency is Frequency.WEEKLY and not weekdays:
            errors["weekdays"] = "Choose at least one weekday for weekly recurrence."
        if frequency is not Frequency.WEEKLY and weekdays:
            errors["weekdays"] = "Weekdays only apply to weekly recurrence."
        if frequency is Frequency.MONTHLY and month_day is None:
            errors["month_day"] = "Choose a day of the month for monthly recurrence."
        if frequency is not Frequency.MONTHLY and month_day is not None:
            errors["month_day"] = "Day of month only applies to monthly recurrence."
        end_date = attrs.get("end_date")
        if end_date is not None and end_date < attrs["start_date"]:
            errors["end_date"] = "End date must be on or after the start date."
        if errors:
            raise serializers.ValidationError(errors)
        return {**attrs, "weekdays": weekdays}

    def to_recurrence_input(self) -> RecurrenceInput:
        attrs = self.validated_data
        return RecurrenceInput(
            frequency=Frequency(attrs["frequency"]),
            start_date=attrs["start_date"],
            interval=attrs["interval"],
            weekdays=tuple(attrs["weekdays"]),
            month_day=attrs.get("month_day"),
            end_date=attrs.get("end_date"),
        )


@extend_schema_field(RecurrenceSerializer)
# Value type is Any: it is a TaskRecurrenceRule when reading and a RecurrenceInput when
# writing, which the stubs' single value parameter cannot express.
class RecurrenceField(serializers.Field[Any, Any, dict[str, Any], Task]):
    """Recurrence is always validated as a whole object, even inside a PATCH, because its
    fields are interdependent (e.g. weekly requires weekdays)."""

    def to_representation(self, value: TaskRecurrenceRule) -> dict[str, Any]:
        return dict(RecurrenceSerializer(value).data)

    def to_internal_value(self, data: Any) -> RecurrenceInput:
        serializer = RecurrenceSerializer(data=data)
        serializer.is_valid(raise_exception=True)
        return serializer.to_recurrence_input()


class OwnedCategoryField(serializers.PrimaryKeyRelatedField[TaskCategory]):
    """Only the requesting user's categories are valid targets; others look nonexistent."""

    def get_queryset(self) -> QuerySet[TaskCategory]:
        return owned_categories(_context_user(self))


TASK_CREATE_DEFAULTS: dict[str, Any] = {
    "description": "",
    "category": None,
    "priority": TaskPriority.MEDIUM,
    "difficulty": config.TASK_DIFFICULTY_DEFAULT,
    "due_date": None,
    "due_time": None,
    "recurrence_rule": None,
}


class TaskSerializer(serializers.ModelSerializer[Task]):
    id = serializers.UUIDField(
        required=False, help_text="Optional client-generated ID (create only)."
    )
    category = OwnedCategoryField(required=False, allow_null=True)
    difficulty = serializers.IntegerField(
        min_value=config.TASK_DIFFICULTY_MIN, max_value=config.TASK_DIFFICULTY_MAX, required=False
    )
    recurrence = RecurrenceField(source="recurrence_rule", required=False, allow_null=True)
    occurrence_id = serializers.UUIDField(
        write_only=True,
        required=False,
        help_text="Optional client-generated ID for a one-time task's occurrence (create only).",
    )

    class Meta:
        model = Task
        fields = (
            "id",
            "title",
            "description",
            "category",
            "priority",
            "difficulty",
            "due_date",
            "due_time",
            "timezone",
            "is_active",
            "recurrence",
            "occurrence_id",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("timezone", "is_active", "created_at", "updated_at")

    def validate_title(self, value: str) -> str:
        title = value.strip()
        if not title:
            raise serializers.ValidationError("Title cannot be blank.")
        return title

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if self.instance is not None:
            # IDs are immutable; ignore rather than reject so clients can PATCH full objects.
            attrs.pop("id", None)
            if "occurrence_id" in attrs:
                raise serializers.ValidationError(
                    {"occurrence_id": "Only allowed when creating a task."}
                )

        is_recurring = self._resolved("recurrence_rule", attrs) is not None
        if is_recurring and self._resolved("due_date", attrs) is not None:
            raise serializers.ValidationError(
                {"due_date": "Recurring tasks use recurrence.start_date instead of due_date."}
            )
        if is_recurring and "occurrence_id" in attrs:
            raise serializers.ValidationError(
                {"occurrence_id": "Only one-time tasks accept a client occurrence ID."}
            )
        return attrs

    def to_task_input(self) -> TaskInput:
        attrs = self.validated_data
        recurrence = self._resolved("recurrence_rule", attrs)
        if isinstance(recurrence, TaskRecurrenceRule):
            recurrence = recurrence_input_from_rule(recurrence)
        return TaskInput(
            title=self._resolved("title", attrs),
            description=self._resolved("description", attrs),
            category=self._resolved("category", attrs),
            priority=self._resolved("priority", attrs),
            difficulty=self._resolved("difficulty", attrs),
            due_date=self._resolved("due_date", attrs),
            due_time=self._resolved("due_time", attrs),
            recurrence=recurrence,
        )

    def client_identifiers(self) -> ClientIdentifiers:
        attrs = self.validated_data
        return ClientIdentifiers(task_id=attrs.get("id"), occurrence_id=attrs.get("occurrence_id"))

    def _resolved(self, name: str, attrs: dict[str, Any]) -> Any:
        """Value after this request: submitted value, else current value (PATCH), else
        the create default."""
        if name in attrs:
            return attrs[name]
        if self.instance is not None:
            return getattr(self.instance, name, None)
        return TASK_CREATE_DEFAULTS.get(name)


class TaskSummarySerializer(serializers.ModelSerializer[Task]):
    class Meta:
        model = Task
        fields = ("id", "title", "category", "priority", "difficulty")
        read_only_fields = fields


class OccurrenceSerializer(serializers.ModelSerializer[TaskOccurrence]):
    """Requires an occurrence from ``occurrences_with_state`` and ``today`` in context."""

    state = serializers.SerializerMethodField()
    completion_id = serializers.UUIDField(source="active_completion_id", read_only=True)
    completed_at = serializers.DateTimeField(read_only=True)

    class Meta:
        model = TaskOccurrence
        fields = (
            "id",
            "task",
            "scheduled_for",
            "due_at",
            "is_cancelled",
            "state",
            "completion_id",
            "completed_at",
            "updated_at",
        )
        read_only_fields = fields

    def get_state(self, occurrence: TaskOccurrence) -> OccurrenceState:
        return resolve_state(occurrence_facts(occurrence), self.context["today"])


class TodayOccurrenceSerializer(OccurrenceSerializer):
    task = TaskSummarySerializer(read_only=True)


class TodaySummarySerializer(serializers.Serializer[None]):
    scheduled = serializers.IntegerField()
    completed = serializers.IntegerField()
    overdue = serializers.IntegerField()


class TodaySerializer(serializers.Serializer[dict[str, Any]]):
    date = serializers.DateField()
    due_today = TodayOccurrenceSerializer(many=True)
    overdue = TodayOccurrenceSerializer(many=True)
    summary = TodaySummarySerializer()


class CompletionSerializer(serializers.ModelSerializer[TaskCompletion]):
    scheduled_for = serializers.DateField(source="occurrence.scheduled_for", read_only=True)

    class Meta:
        model = TaskCompletion
        fields = (
            "id",
            "occurrence",
            "scheduled_for",
            "completed_at",
            "source",
            "reopened_at",
            "created_at",
        )
        read_only_fields = fields


class CompleteOccurrenceSerializer(serializers.Serializer[None]):
    completed_at = serializers.DateTimeField(
        required=False, help_text="When it was completed (device time). Defaults to now."
    )


class CompletionResponseSerializer(serializers.Serializer[dict[str, Any]]):
    completion = CompletionSerializer()
    occurrence = OccurrenceSerializer()


class ReopenResponseSerializer(serializers.Serializer[dict[str, Any]]):
    occurrence = OccurrenceSerializer()
