"""Virtual occurrences: a task's scheduled instances computed from its schedule versions.

Pure (no ORM, no clock): callers pass plain ``ScheduleVersion`` values and dates. Nothing
here is persisted; only completions are (see ``TaskCompletion``).

Identity rules (docs/architecture.md §3):

- A logical instance is identified by ``(task, local date)``: the occurrence key's local
  part is ``YYYY-MM-DD``. At most one instance per task per date exists, whichever
  schedule version generates it, so overlapping or replaced versions can never produce
  two completable instances for the same day.
- An undated one-time instance has the key ``undated:<segment>``. A *segment* is a run
  of consecutive one-time versions, numbered by its first version. While a task stays
  one-time it keeps one logical instance even when its date moves, so a completion
  carries over (moving a completed task's date must not make it completable again).
- Versions govern half-open local-date ranges ``[effective_from, effective_until)``.
  Recurring versions only generate dates inside their range (and their own start/end).
  A one-time version may sit before its range (a backdated due date) but never after
  it: once superseded, its future instance is gone.
"""

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta
from enum import StrEnum
from typing import assert_never
from uuid import UUID

from apps.tasks.recurrence import RecurrencePattern

UNDATED_PREFIX = "undated:"


class ScheduleKind(StrEnum):
    ONE_TIME = "one_time"
    RECURRING = "recurring"


@dataclass(frozen=True)
class ScheduleVersion:
    schedule_id: UUID
    version: int
    kind: ScheduleKind
    timezone: str
    due_time: time | None
    # One-time only; None = undated.
    due_date: date | None
    # Recurring only.
    pattern: RecurrencePattern | None
    effective_from: date
    effective_until: date | None
    created_at: datetime

    def governs(self, day: date) -> bool:
        return day >= self.effective_from and (
            self.effective_until is None or day < self.effective_until
        )


@dataclass(frozen=True)
class Instance:
    """One logical scheduled instance (a "virtual occurrence")."""

    key: str
    scheduled_for: date | None
    schedule: ScheduleVersion
    # First version of the one-time segment; None for recurring instances.
    segment: int | None

    @property
    def is_recurring(self) -> bool:
        return self.schedule.kind is ScheduleKind.RECURRING


def instance_key(scheduled_for: date | None, segment: int | None) -> str:
    if scheduled_for is not None:
        return scheduled_for.isoformat()
    return f"{UNDATED_PREFIX}{segment}"


def parse_instance_key(key: str) -> tuple[date | None, int | None]:
    """``(scheduled_for, segment)`` from a key's local part; raises ``ValueError``."""
    if key.startswith(UNDATED_PREFIX):
        segment = int(key.removeprefix(UNDATED_PREFIX))
        if segment < 1:
            raise ValueError("Segment numbers start at 1.")
        return None, segment
    return date.fromisoformat(key), None


class TaskTimeline:
    """The ordered schedule versions of one task, queried for virtual instances."""

    def __init__(self, versions: Sequence[ScheduleVersion]) -> None:
        if not versions:
            raise ValueError("A task always has at least one schedule version.")
        self._versions = sorted(versions, key=lambda version: version.version)
        self._segments = _one_time_segments(self._versions)

    @property
    def current(self) -> ScheduleVersion:
        return self._versions[-1]

    @property
    def versions(self) -> tuple[ScheduleVersion, ...]:
        return tuple(self._versions)

    def segment_of(self, version: ScheduleVersion) -> int | None:
        return self._segments.get(version.version)

    def segment_versions(self, segment: int) -> frozenset[int]:
        return frozenset(v for v, start in self._segments.items() if start == segment)

    def as_of(self, moment: datetime) -> "TaskTimeline":
        """The timeline as it stood at ``moment``: later revisions did not exist yet.

        The first version is always kept: a task created offline reaches the server
        after the user already started completing it.
        """
        known = [v for v in self._versions if v.created_at <= moment or v is self._versions[0]]
        last = known[-1]
        if last.effective_until is not None:
            known[-1] = replace(last, effective_until=None)
        return TaskTimeline(known)

    def instances_between(self, first: date, last: date) -> list[Instance]:
        """Dated instances in ``[first, last]``, ascending; one per date (latest version
        wins, though by construction only a backdated one-time date can collide)."""
        by_date: dict[date, Instance] = {}
        for version in self._versions:
            for day in self._dates_of(version, first, last):
                by_date[day] = Instance(day.isoformat(), day, version, self.segment_of(version))
        return [by_date[day] for day in sorted(by_date)]

    def undated_instance(self) -> Instance | None:
        """The current version's undated one-time instance, if it has one."""
        current = self.current
        if current.kind is not ScheduleKind.ONE_TIME or current.due_date is not None:
            return None
        segment = self.segment_of(current)
        return Instance(instance_key(None, segment), None, current, segment)

    def find(self, key: str) -> Instance | None:
        """The instance with this key, if the timeline generates it."""
        scheduled_for, segment = parse_instance_key(key)
        if scheduled_for is None:
            undated = self.undated_instance()
            return undated if undated is not None and undated.segment == segment else None
        matches = self.instances_between(scheduled_for, scheduled_for)
        return matches[0] if matches else None

    def one_time_instance(self) -> Instance | None:
        """The current one-time instance (dated or undated) when the task is one-time."""
        current = self.current
        if current.kind is not ScheduleKind.ONE_TIME:
            return None
        if current.due_date is None:
            return self.undated_instance()
        return Instance(
            current.due_date.isoformat(), current.due_date, current, self.segment_of(current)
        )

    def dated_one_time_instances(self) -> list[Instance]:
        """Every dated instance that a one-time version still owns, in date order."""
        owned: list[Instance] = []
        for version in self._versions:
            if version.kind is not ScheduleKind.ONE_TIME or version.due_date is None:
                continue
            found = self.find(version.due_date.isoformat())
            if found is not None and found.schedule is version:
                owned.append(found)
        return sorted(owned, key=lambda instance: instance.key)

    def next_after(self, day: date, last: date) -> date | None:
        """First instance date after ``day`` and on or before ``last``."""
        if last <= day:
            return None
        following = self.instances_between(day + timedelta(days=1), last)
        return following[0].scheduled_for if following else None

    def latest_before(self, day: date, floor: date) -> Instance | None:
        """Last instance strictly before ``day``, searching back no further than
        ``floor``. Walks backwards so typical schedules stop after a few days."""
        cursor = day - timedelta(days=1)
        while cursor >= floor:
            found = self.instances_between(cursor, cursor)
            if found:
                return found[0]
            cursor -= timedelta(days=1)
        return None

    def _dates_of(self, version: ScheduleVersion, first: date, last: date) -> list[date]:
        match version.kind:
            case ScheduleKind.ONE_TIME:
                return _one_time_dates(version, first, last)
            case ScheduleKind.RECURRING:
                return _recurring_dates(version, first, last)
            case _:
                assert_never(version.kind)


def _one_time_dates(version: ScheduleVersion, first: date, last: date) -> list[date]:
    """The due date if it is in range and not yet superseded (an undated version has none)."""
    due = version.due_date
    if due is None or not first <= due <= last:
        return []
    superseded = version.effective_until is not None and due >= version.effective_until
    return [] if superseded else [due]


def _recurring_dates(version: ScheduleVersion, first: date, last: date) -> list[date]:
    if version.pattern is None:
        raise ValueError("A recurring schedule version needs a recurrence pattern.")
    start = max(first, version.effective_from)
    end = (
        last
        if version.effective_until is None
        else min(last, version.effective_until - timedelta(days=1))
    )
    return version.pattern.dates_between(start, end) if start <= end else []


def _one_time_segments(versions: Sequence[ScheduleVersion]) -> dict[int, int]:
    """Version number -> first version of its consecutive one-time run."""
    segments: dict[int, int] = {}
    segment_start: int | None = None
    for version in versions:
        if version.kind is ScheduleKind.ONE_TIME:
            segment_start = segment_start or version.version
            segments[version.version] = segment_start
        else:
            segment_start = None
    return segments
