"""Virtual occurrences for the API: timeline instances merged with stored completions.

Read-only: nothing here writes, so GET endpoints can call it freely. Completions for a
whole batch of tasks are loaded with one query, never per occurrence.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import Q

from apps.tasks import config
from apps.tasks.exceptions import InvalidOccurrenceKeyError
from apps.tasks.models import Task, TaskCompletion
from apps.tasks.occurrence_state import OccurrenceFacts, OccurrenceState, resolve_state
from apps.tasks.scheduling import compute_due_at, timeline_for
from apps.tasks.timeline import Instance, ScheduleKind, TaskTimeline, parse_instance_key


@dataclass(frozen=True)
class OccurrenceKey:
    """Stable identity of one logical scheduled instance: ``"<task id>:<instance>"``,
    where the instance part is ``YYYY-MM-DD`` or ``undated:<segment>``."""

    task_id: UUID
    instance: str

    @classmethod
    def parse(cls, raw: str) -> "OccurrenceKey":
        task_part, separator, instance = raw.partition(":")
        if separator:
            try:
                parse_instance_key(instance)  # validates the instance part
                return cls(UUID(task_part), instance)
            except ValueError:
                pass
        raise InvalidOccurrenceKeyError(
            "Expected an occurrence key: '<task id>:<YYYY-MM-DD>' or '<task id>:undated:<n>'."
        )

    def __str__(self) -> str:
        return f"{self.task_id}:{self.instance}"


@dataclass(frozen=True)
class VirtualOccurrence:
    task: Task
    instance: Instance
    completion: TaskCompletion | None
    # Next instance of the same task on or before "today", for overdue vs missed.
    next_scheduled_for: date | None

    @property
    def key(self) -> OccurrenceKey:
        return OccurrenceKey(self.task.id, self.instance.key)

    @property
    def id(self) -> str:
        return str(self.key)

    @property
    def scheduled_for(self) -> date | None:
        return self.instance.scheduled_for

    @property
    def schedule_version(self) -> int:
        return self.instance.schedule.version

    @property
    def due_at(self) -> datetime | None:
        schedule = self.instance.schedule
        return compute_due_at(self.instance.scheduled_for, schedule.due_time, schedule.timezone)

    @property
    def completion_id(self) -> UUID | None:
        return None if self.completion is None else self.completion.id

    @property
    def completed_at(self) -> datetime | None:
        return None if self.completion is None else self.completion.completed_at

    @property
    def updated_at(self) -> datetime:
        if self.completion is not None and self.completion.updated_at > self.task.updated_at:
            return self.completion.updated_at
        return self.task.updated_at

    @property
    def facts(self) -> OccurrenceFacts:
        return OccurrenceFacts(
            is_cancelled=False,
            is_completed=self.completion is not None,
            is_recurring=self.instance.is_recurring,
            scheduled_for=self.instance.scheduled_for,
            next_scheduled_for=self.next_scheduled_for,
        )

    def state(self, today: date) -> OccurrenceState:
        return resolve_state(self.facts, today)

    def in_day_plan(self, zone: ZoneInfo) -> bool:
        """Whether this dated occurrence was part of its day's plan (``zone`` is the
        user's timezone). A task archived on or after that day still counts for it, so
        archiving an unfinished task cannot improve a day's daily streak or completion
        rate."""
        day = self.instance.scheduled_for
        if day is None:
            return False
        if self.task.is_active:
            return True
        archived_at = self.task.archived_at
        return archived_at is not None and archived_at.astimezone(zone).date() >= day


class CompletionIndex:
    """Active completions of some tasks, looked up the way instances are identified."""

    def __init__(self, completions: Iterable[TaskCompletion]) -> None:
        self._by_key: dict[tuple[UUID, str], TaskCompletion] = {}
        self._by_version: dict[tuple[UUID, int], TaskCompletion] = {}
        for completion in completions:
            self._by_key[(completion.task_id, completion.occurrence_key)] = completion
            self._by_version[(completion.task_id, completion.schedule.version)] = completion

    def for_instance(
        self, task_id: UUID, instance: Instance, timeline: TaskTimeline
    ) -> TaskCompletion | None:
        found = self._by_key.get((task_id, instance.key))
        if found is not None or instance.segment is None:
            return found
        # A one-time task keeps one logical instance while it stays one-time: a
        # completion made before its date moved still counts (no re-completing it).
        for version in sorted(timeline.segment_versions(instance.segment)):
            carried = self._by_version.get((task_id, version))
            if carried is not None:
                return carried
        return None

    def all(self) -> list[TaskCompletion]:
        return list(self._by_key.values())


def load_completion_index(
    tasks: Sequence[Task], first: date, last: date, extra_keys: Iterable[OccurrenceKey] = ()
) -> CompletionIndex:
    """One query: active completions in ``[first, last]``, undated ones, every one made
    under a one-time version (for carry-over), and any explicitly requested keys."""
    if not tasks:
        return CompletionIndex([])
    condition = Q(scheduled_for__range=(first, last)) | Q(scheduled_for__isnull=True)
    for task in tasks:
        one_time_versions = [
            s.version for s in task.schedules.all() if s.kind == ScheduleKind.ONE_TIME
        ]
        if one_time_versions:
            condition |= Q(task_id=task.id, schedule__version__in=one_time_versions)
    for key in extra_keys:
        condition |= Q(task_id=key.task_id, occurrence_key=key.instance)
    completions = (
        TaskCompletion.objects.filter(task__in=tasks, reopened_at__isnull=True)
        .filter(condition)
        .select_related("schedule")
    )
    return CompletionIndex(completions)


def occurrences_between(
    tasks: Sequence[Task], first: date, last: date, today: date
) -> list[VirtualOccurrence]:
    """Every instance of ``tasks`` dated in ``[first, last]`` plus each current undated
    one, merged with completion state. Completed instances that the schedule no longer
    generates (history from earlier versions) are included too."""
    return _assemble(tasks, first, last, today, include_outside_one_time=False)


def scheduled_occurrences(
    tasks: Sequence[Task], first: date, last: date, today: date
) -> list[VirtualOccurrence]:
    """``occurrences_between`` without the undated instance: what is scheduled on a date
    in ``[first, last]``. Today, Upcoming, streaks and the weekly completion rate all
    count these; an undated one-time task is never scheduled on any day."""
    return [o for o in occurrences_between(tasks, first, last, today) if o.scheduled_for]


def sync_occurrences(
    tasks: Sequence[Task], first: date, last: date, today: date
) -> list[VirtualOccurrence]:
    """What devices store offline: ``occurrences_between`` plus every one-time instance
    outside the range (at most one per one-time version), so a long-overdue one-time
    task stays visible offline."""
    return _assemble(tasks, first, last, today, include_outside_one_time=True)


def _assemble(
    tasks: Sequence[Task], first: date, last: date, today: date, *, include_outside_one_time: bool
) -> list[VirtualOccurrence]:
    timelines = {task.id: timeline_for(task) for task in tasks}
    outside = [
        (task, instance)
        for task in tasks
        if include_outside_one_time
        for instance in timelines[task.id].dated_one_time_instances()
        if instance.scheduled_for is not None and not first <= instance.scheduled_for <= last
    ]
    index = load_completion_index(
        tasks,
        first,
        last,
        extra_keys=[OccurrenceKey(task.id, instance.key) for task, instance in outside],
    )
    found: list[VirtualOccurrence] = []
    for task in tasks:
        found.extend(
            _task_occurrences(task, timelines[task.id], index, first=first, last=last, today=today)
        )
    for task, instance in outside:
        timeline = timelines[task.id]
        found.append(
            VirtualOccurrence(
                task,
                instance,
                index.for_instance(task.id, instance, timeline),
                _next_after(timeline, instance, today),
            )
        )
    return found


def overdue_occurrences(tasks: Sequence[Task], today: date) -> list[VirtualOccurrence]:
    """Pending instances before ``today`` that are still overdue (not superseded)."""
    floor = today - timedelta(days=config.OVERDUE_LOOKBACK_DAYS)
    candidates: list[tuple[Task, TaskTimeline, Instance]] = []
    for task in tasks:
        timeline = timeline_for(task)
        latest = timeline.latest_before(today, floor)
        if latest is not None:
            candidates.append((task, timeline, latest))
        # One-time instances are never superseded, so an overdue one from an earlier
        # version stays overdue until resolved, wherever it sits in time.
        candidates.extend(
            (task, timeline, instance)
            for instance in timeline.dated_one_time_instances()
            if instance.scheduled_for is not None
            and instance.scheduled_for < today
            and instance != latest
        )
    index = load_completion_index(
        tasks,
        today,
        today,
        extra_keys=[OccurrenceKey(task.id, instance.key) for task, _, instance in candidates],
    )
    overdue: list[VirtualOccurrence] = []
    for task, timeline, instance in candidates:
        occurrence = VirtualOccurrence(
            task,
            instance,
            index.for_instance(task.id, instance, timeline),
            _next_after(timeline, instance, today),
        )
        if occurrence.state(today) is OccurrenceState.OVERDUE:
            overdue.append(occurrence)
    return overdue


def occurrence_for_key(task: Task, key: OccurrenceKey, today: date) -> VirtualOccurrence | None:
    """The occurrence with this key, including a completed historical instance."""
    scheduled_for, _ = parse_instance_key(key.instance)
    day = scheduled_for or today
    for occurrence in occurrences_between([task], day, day, today):
        if occurrence.instance.key == key.instance:
            return occurrence
    return None


def _task_occurrences(
    task: Task,
    timeline: TaskTimeline,
    index: CompletionIndex,
    *,
    first: date,
    last: date,
    today: date,
) -> list[VirtualOccurrence]:
    dated = timeline.instances_between(first, last)
    # The successor decides overdue vs missed; inside the range it is simply the next
    # instance, otherwise the timeline is asked (bounded by today).
    successors = [
        dated[position + 1].scheduled_for
        if position + 1 < len(dated)
        else _next_after(timeline, instance, today)
        for position, instance in enumerate(dated)
    ]
    paired: list[tuple[Instance, date | None]] = list(zip(dated, successors, strict=True))
    undated = timeline.undated_instance()
    if undated is not None:
        paired.append((undated, None))

    occurrences: list[VirtualOccurrence] = []
    shown_completions: set[UUID] = set()
    for instance, next_date in paired:
        completion = index.for_instance(task.id, instance, timeline)
        if completion is not None:
            shown_completions.add(completion.id)
        occurrences.append(VirtualOccurrence(task, instance, completion, next_date))

    occurrences.extend(
        _historical(task, timeline, completion)
        for completion in index.all()
        if completion.task_id == task.id
        and completion.id not in shown_completions
        and completion.scheduled_for is not None
        and first <= completion.scheduled_for <= last
    )
    return sorted(occurrences, key=_sort_key)


def _historical(
    task: Task, timeline: TaskTimeline, completion: TaskCompletion
) -> VirtualOccurrence:
    """A completed instance the current schedule no longer generates."""
    version = next(v for v in timeline.versions if v.schedule_id == completion.schedule_id)
    instance = Instance(
        completion.occurrence_key,
        completion.scheduled_for,
        version,
        timeline.segment_of(version),
    )
    return VirtualOccurrence(task, instance, completion, None)


def _next_after(timeline: TaskTimeline, instance: Instance, today: date) -> date | None:
    if instance.scheduled_for is None:
        return None
    return timeline.next_after(instance.scheduled_for, today)


def _sort_key(occurrence: VirtualOccurrence) -> tuple[date, str]:
    return (occurrence.scheduled_for or date.max, occurrence.instance.key)
