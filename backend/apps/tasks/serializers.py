import uuid
from dataclasses import dataclass
from datetime import date, time, timedelta
from typing import Any

from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from apps.accounts.models import User
from apps.accounts.request_user import authenticated_user
from apps.tasks import config
from apps.tasks.filters import OccurrenceStatus
from apps.tasks.models import (
    Task,
    TaskCategory,
    TaskCompletion,
    TaskPriority,
    TaskReminder,
    TaskSchedule,
)
from apps.tasks.occurrence_state import OccurrenceState
from apps.tasks.occurrences import VirtualOccurrence
from apps.tasks.recurrence import Frequency
from apps.tasks.selectors import UpcomingQuery, owned_categories
from apps.tasks.services import (
    RecurrenceInput,
    ReminderInput,
    TaskInput,
    recurrence_input_from_schedule,
    reminder_inputs_of,
)
from apps.tasks.weekly_completion import earliest_week_start, week_start_of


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


@dataclass(frozen=True)
class _FrequencyField:
    frequency: Frequency
    missing: str
    not_applicable: str


_FREQUENCY_FIELDS: dict[str, _FrequencyField] = {
    "weekdays": _FrequencyField(
        Frequency.WEEKLY,
        missing="Choose at least one weekday for weekly recurrence.",
        not_applicable="Weekdays only apply to weekly recurrence.",
    ),
    "month_day": _FrequencyField(
        Frequency.MONTHLY,
        missing="Choose a day of the month for monthly recurrence.",
        not_applicable="Day of month only applies to monthly recurrence.",
    ),
}


class RecurrenceSerializer(serializers.Serializer[TaskSchedule]):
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
        given = {"weekdays": bool(weekdays), "month_day": attrs.get("month_day") is not None}
        errors: dict[str, str] = {}

        # Each frequency-specific field is required by its frequency and refused by others.
        for field_name, rule in _FREQUENCY_FIELDS.items():
            if frequency is rule.frequency and not given[field_name]:
                errors[field_name] = rule.missing
            if frequency is not rule.frequency and given[field_name]:
                errors[field_name] = rule.not_applicable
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
# Value type is Any: it is a TaskSchedule when reading and a RecurrenceInput when writing,
# which the stubs' single value parameter cannot express.
class RecurrenceField(serializers.Field[Any, Any, dict[str, Any], Task]):
    """Recurrence is always validated as a whole object, even inside a PATCH, because its
    fields are interdependent (e.g. weekly requires weekdays)."""

    def to_representation(self, value: TaskSchedule) -> dict[str, Any]:
        return dict(RecurrenceSerializer(value).data)

    def to_internal_value(self, data: Any) -> RecurrenceInput:
        serializer = RecurrenceSerializer(data=data)
        serializer.is_valid(raise_exception=True)
        return serializer.to_recurrence_input()


class OwnedCategoryField(serializers.PrimaryKeyRelatedField[TaskCategory]):
    """Only the requesting user's categories are valid targets; others look nonexistent."""

    def get_queryset(self) -> QuerySet[TaskCategory]:
        return owned_categories(_context_user(self))


class TaskReminderSerializer(serializers.Serializer[TaskReminder]):
    """One reminder rule. Exactly one of ``minutes_before`` and ``time_of_day``."""

    id = serializers.UUIDField(
        required=False, help_text="Client-generated; keep it when editing the rule."
    )
    minutes_before = serializers.IntegerField(
        required=False,
        allow_null=True,
        default=None,
        min_value=0,
        max_value=config.REMINDER_MAX_MINUTES_BEFORE,
        help_text="Minutes before each occurrence's due time (0 = at the due time).",
    )
    time_of_day = serializers.TimeField(
        required=False,
        allow_null=True,
        default=None,
        help_text="Local time on each occurrence's date (for tasks without a due time).",
    )

    def validate_time_of_day(self, value: time | None) -> time | None:
        # Minute precision: "09:00" and "09:00:30" are the same reminder.
        return None if value is None else value.replace(second=0, microsecond=0)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        # .get: inside a PATCH (partial) DRF applies no defaults to nested fields, yet a
        # rule is always sent whole because the list replaces the task's set.
        if (attrs.get("minutes_before") is None) == (attrs.get("time_of_day") is None):
            raise serializers.ValidationError("Set either minutes_before or time_of_day.")
        return attrs


def _reminder_input(attrs: dict[str, Any]) -> ReminderInput:
    return ReminderInput(
        id=attrs.get("id") or uuid.uuid4(),
        minutes_before=attrs.get("minutes_before"),
        time_of_day=attrs.get("time_of_day"),
    )


TASK_CREATE_DEFAULTS: dict[str, Any] = {
    "description": "",
    "category": None,
    "priority": TaskPriority.MEDIUM,
    "difficulty": config.TASK_DIFFICULTY_DEFAULT,
    "due_date": None,
    "due_time": None,
    "recurrence_schedule": None,
    "reminders": (),
}


class TaskSerializer(serializers.ModelSerializer[Task]):
    id = serializers.UUIDField(
        required=False, help_text="Optional client-generated ID (create only)."
    )
    category = OwnedCategoryField(required=False, allow_null=True)
    difficulty = serializers.IntegerField(
        min_value=config.TASK_DIFFICULTY_MIN, max_value=config.TASK_DIFFICULTY_MAX, required=False
    )
    # The schedule fields describe the current schedule version. Changing them (including
    # one-time <-> recurring) appends a new version; history is never rewritten.
    due_date = serializers.DateField(required=False, allow_null=True)
    due_time = serializers.TimeField(required=False, allow_null=True)
    timezone = serializers.CharField(read_only=True)
    recurrence = RecurrenceField(source="recurrence_schedule", required=False, allow_null=True)
    schedule_version = serializers.IntegerField(source="current_schedule.version", read_only=True)
    reminders = TaskReminderSerializer(
        many=True,
        required=False,
        help_text=(
            "The task's complete set of reminder rules (sending it replaces the set; "
            "omit it to keep the current rules)."
        ),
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
            "reminders",
            "timezone",
            "is_active",
            "recurrence",
            "schedule_version",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("is_active", "created_at", "updated_at")

    def validate_title(self, value: str) -> str:
        title = value.strip()
        if not title:
            raise serializers.ValidationError("Title cannot be blank.")
        return title

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if self.instance is not None:
            # IDs are immutable; ignore rather than reject so clients can PATCH full objects.
            attrs.pop("id", None)

        is_recurring = self._resolved("recurrence_schedule", attrs) is not None
        if is_recurring and self._resolved("due_date", attrs) is not None:
            raise serializers.ValidationError(
                {"due_date": "Recurring tasks use recurrence.start_date instead of due_date."}
            )
        self._validate_reminder_anchors(attrs, is_recurring=is_recurring)
        return attrs

    def validate_reminders(self, value: list[dict[str, Any]]) -> tuple[ReminderInput, ...]:
        if len(value) > config.MAX_REMINDERS_PER_TASK:
            raise serializers.ValidationError(
                f"At most {config.MAX_REMINDERS_PER_TASK} reminders per task."
            )
        reminders = tuple(_reminder_input(attrs) for attrs in value)
        offsets = [r.minutes_before for r in reminders if r.minutes_before is not None]
        times = [r.time_of_day for r in reminders if r.time_of_day is not None]
        if len(set(offsets)) != len(offsets) or len(set(times)) != len(times):
            raise serializers.ValidationError("This reminder is already set.")
        if len({r.id for r in reminders}) != len(reminders):
            raise serializers.ValidationError("Each reminder needs its own id.")
        return reminders

    def _validate_reminder_anchors(self, attrs: dict[str, Any], *, is_recurring: bool) -> None:
        """Checked against the task as it will be after this request, so a schedule edit
        that removes a reminder's anchor is refused rather than leaving a rule that can
        never fire."""
        reminders: tuple[ReminderInput, ...] = self._resolved("reminders", attrs)
        if not reminders:
            return
        # A reminder fires on an occurrence's date; an undated task has none.
        if not is_recurring and self._resolved("due_date", attrs) is None:
            raise serializers.ValidationError({"reminders": "Set a due date to get reminders."})
        has_offset = any(r.minutes_before is not None for r in reminders)
        if has_offset and self._resolved("due_time", attrs) is None:
            raise serializers.ValidationError(
                {"reminders": "Reminders before the due time need a due time."}
            )

    def to_task_input(self) -> TaskInput:
        attrs = self.validated_data
        recurrence = self._resolved("recurrence_schedule", attrs)
        if isinstance(recurrence, TaskSchedule):
            recurrence = recurrence_input_from_schedule(recurrence)
        return TaskInput(
            title=self._resolved("title", attrs),
            description=self._resolved("description", attrs),
            category=self._resolved("category", attrs),
            priority=self._resolved("priority", attrs),
            difficulty=self._resolved("difficulty", attrs),
            due_date=self._resolved("due_date", attrs),
            due_time=self._resolved("due_time", attrs),
            recurrence=recurrence,
            reminders=self._resolved("reminders", attrs),
        )

    def _resolved(self, name: str, attrs: dict[str, Any]) -> Any:
        """Value after this request: submitted value, else current value (PATCH), else
        the create default."""
        if name in attrs:
            return attrs[name]
        if self.instance is not None:
            if name == "reminders":  # a related manager on the model, not a value
                return reminder_inputs_of(self.instance)
            return getattr(self.instance, name, None)
        return TASK_CREATE_DEFAULTS.get(name)


class TaskSummarySerializer(serializers.ModelSerializer[Task]):
    class Meta:
        model = Task
        fields = ("id", "title", "category", "priority", "difficulty")
        read_only_fields = fields


class OccurrenceSerializer(serializers.Serializer[VirtualOccurrence]):
    """A virtual occurrence. Requires ``today`` in context for its derived ``state``."""

    id = serializers.CharField(help_text="Stable occurrence key: <task id>:<date | undated:n>.")
    # Declared as a generic Field: OccurrenceWithTaskSerializer nests the task summary.
    task: serializers.Field[Any, Any, Any, Any] = serializers.UUIDField(source="task.id")
    scheduled_for = serializers.DateField(allow_null=True)
    due_at = serializers.DateTimeField(allow_null=True)
    # Always false now: dropped dates simply stop being generated. Kept so pre-virtual
    # clients keep parsing the shape.
    is_cancelled = serializers.SerializerMethodField()
    state = serializers.SerializerMethodField()
    schedule_version = serializers.IntegerField()
    completion_id = serializers.UUIDField(allow_null=True)
    completed_at = serializers.DateTimeField(allow_null=True)
    updated_at = serializers.DateTimeField()

    def get_is_cancelled(self, occurrence: VirtualOccurrence) -> bool:
        return False

    def get_state(self, occurrence: VirtualOccurrence) -> OccurrenceState:
        return occurrence.state(self.context["today"])


class OccurrenceWithTaskSerializer(OccurrenceSerializer):
    """An occurrence with its task's title, category, priority and difficulty, so a list
    (Today, Upcoming) needs no per-row task lookups."""

    task = TaskSummarySerializer(read_only=True)


class TodaySummarySerializer(serializers.Serializer[None]):
    scheduled = serializers.IntegerField()
    completed = serializers.IntegerField()
    overdue = serializers.IntegerField()


class TodaySerializer(serializers.Serializer[dict[str, Any]]):
    date = serializers.DateField()
    due_today = OccurrenceWithTaskSerializer(many=True)
    overdue = OccurrenceWithTaskSerializer(many=True)
    summary = TodaySummarySerializer()


class UpcomingQuerySerializer(serializers.Serializer[None]):
    """Upcoming's query parameters. Needs ``today`` (the user's local date) in context.

    Dates are user-local and inclusive. The range starts today at the earliest (earlier
    dates are overdue or history, which Today and task history show) and ends at the sync
    window's horizon, so the API never lists a date that devices cannot show offline.
    """

    start = serializers.DateField(
        required=False, help_text="First local date (default: tomorrow; today at the earliest)."
    )
    end = serializers.DateField(
        required=False,
        help_text=(
            f"Last local date, inclusive (default: {config.UPCOMING_DEFAULT_DAYS} days from "
            f"start; at most {config.OCCURRENCE_WINDOW_DAYS} days from today)."
        ),
    )
    category = serializers.UUIDField(required=False)
    priority = serializers.ChoiceField(choices=TaskPriority.choices, required=False)
    recurring = serializers.BooleanField(
        required=False,
        allow_null=True,
        default=None,
        help_text="true: recurring occurrences only; false: one-time only; omitted: both.",
    )
    status = serializers.ChoiceField(
        choices=OccurrenceStatus.choices,
        default=OccurrenceStatus.OPEN,
        help_text="open (default): not completed; completed: completed early; all.",
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        today = self.context["today"]
        horizon = today + timedelta(days=config.OCCURRENCE_WINDOW_DAYS)
        first = attrs.get("start") or today + timedelta(days=1)
        last = attrs.get("end") or min(
            first + timedelta(days=config.UPCOMING_DEFAULT_DAYS - 1), horizon
        )
        errors: dict[str, str] = {}
        if first < today:
            errors["start"] = "Upcoming starts today at the earliest."
        if last > horizon:
            errors["end"] = (
                f"Upcoming reaches at most {config.OCCURRENCE_WINDOW_DAYS} days ahead "
                f"({horizon.isoformat()})."
            )
        if not errors and first > last:
            errors["end"] = "Must be on or after start."
        if errors:
            raise serializers.ValidationError(errors)
        return {**attrs, "start": first, "end": last}

    def to_query(self) -> UpcomingQuery:
        attrs = self.validated_data
        return UpcomingQuery(
            first=attrs["start"],
            last=attrs["end"],
            category=attrs.get("category"),
            priority=attrs.get("priority"),
            recurring=attrs["recurring"],
            status=OccurrenceStatus(attrs["status"]),
        )


class CompletionSerializer(serializers.ModelSerializer[TaskCompletion]):
    # Recorded at completion time, so history never depends on today's schedule.
    occurrence = serializers.SerializerMethodField(help_text="Stable occurrence key.")
    schedule_version = serializers.IntegerField(source="schedule.version", read_only=True)

    class Meta:
        model = TaskCompletion
        fields = (
            "id",
            "occurrence",
            "task",
            "scheduled_for",
            "schedule_version",
            "completed_at",
            "source",
            "reopened_at",
            "created_at",
        )
        read_only_fields = fields

    def get_occurrence(self, completion: TaskCompletion) -> str:
        return f"{completion.task_id}:{completion.occurrence_key}"


class CompleteOccurrenceSerializer(serializers.Serializer[None]):
    completed_at = serializers.DateTimeField(
        required=False, help_text="When it was completed (device time). Defaults to now."
    )


class CompletionResponseSerializer(serializers.Serializer[dict[str, Any]]):
    completion = CompletionSerializer()
    occurrence = OccurrenceSerializer()


class ReopenResponseSerializer(serializers.Serializer[dict[str, Any]]):
    occurrence = OccurrenceSerializer()


class StreakStatusSerializer(serializers.Serializer[Any]):
    current = serializers.IntegerField()
    longest = serializers.IntegerField()


class TaskStreakSerializer(serializers.Serializer[Any]):
    task_id = serializers.UUIDField()
    task_title = serializers.CharField()
    current = serializers.IntegerField(source="status.current")
    longest = serializers.IntegerField(source="status.longest")


class StreakSummarySerializer(serializers.Serializer[Any]):
    daily = StreakStatusSerializer()
    tasks = TaskStreakSerializer(many=True)


class WeeklyCompletionQuerySerializer(serializers.Serializer[None]):
    """Needs ``today`` (the user's local date) in context."""

    week_of = serializers.DateField(
        required=False,
        help_text=(
            "Any local date in the week (default: today). Weeks start on Monday; at most "
            f"{config.WEEKLY_COMPLETION_MAX_WEEKS_BACK} weeks back, never a future week."
        ),
    )

    def validate_week_of(self, value: date) -> date:
        today = self.context["today"]
        if week_start_of(value) > today:
            raise serializers.ValidationError("This week has not started yet.")
        if week_start_of(value) < earliest_week_start(today):
            raise serializers.ValidationError(
                f"At most {config.WEEKLY_COMPLETION_MAX_WEEKS_BACK} weeks back."
            )
        return value


class DayCompletionSerializer(serializers.Serializer[Any]):
    date = serializers.DateField(source="day")
    scheduled = serializers.IntegerField()
    completed = serializers.IntegerField()


class WeeklyCompletionSerializer(serializers.Serializer[Any]):
    week_start = serializers.DateField()
    week_end = serializers.DateField()
    counted_through = serializers.DateField(
        help_text="Last day counted: today in the current week (later days are not due yet)."
    )
    scheduled = serializers.IntegerField(help_text="Eligible scheduled occurrences.")
    completed = serializers.IntegerField(help_text="Of those, currently completed.")
    completion_percent = serializers.IntegerField(
        allow_null=True, help_text="Rounded down; null when nothing was scheduled."
    )
    days = DayCompletionSerializer(many=True, help_text="Each day through counted_through.")
