"""Streak evaluation and milestone rewards (rules in streak_rules.py).

Current streaks are computed from virtual occurrences and completions over a bounded
lookback, never from materialized rows. Only what must outlive that window is stored:
each streak's longest run (StreakRecord). Milestone gold goes through the ledger,
referencing the completion that reached it, so reopening that completion reverses it.

Daily-streak policy (documented in docs/architecture.md §8):
- A day counts when every instance scheduled for it was completed by the end of that day
  in the user's timezone; completing an overdue instance later does not repair the day.
- Days with nothing scheduled are neutral; today never breaks the streak while open.
- A task archived on or after a day still counts for that day (archiving an unfinished
  task cannot buy a perfect day); tasks added during a day count for that day.
- Schedule revisions are prospective, so past days keep the instances they had.
"""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from apps.accounts.models import User
from apps.progression.config import STREAK_LOOKBACK_DAYS, ProgressionRuleset, StreakMilestone
from apps.progression.ledger import LedgerEntry, record_entry
from apps.progression.models import (
    Character,
    RewardGrant,
    RewardKind,
    RewardSource,
    StreakKind,
    StreakRecord,
)
from apps.progression.streak_rules import (
    DayOutcome,
    InstanceOutcome,
    StreakRun,
    current_daily_streak,
    current_task_streak,
    next_milestone,
    reached_milestones,
)
from apps.tasks.models import Task
from apps.tasks.occurrences import VirtualOccurrence, occurrences_between
from apps.tasks.scheduling import user_today
from apps.tasks.selectors import owned_tasks


@dataclass(frozen=True)
class StreakStatus:
    current: int
    longest: int
    next_milestone: StreakMilestone | None


@dataclass(frozen=True)
class TaskStreakStatus:
    task_id: UUID
    task_title: str
    status: StreakStatus


def evaluate_streaks(
    character: Character, ruleset: ProgressionRuleset, task_id: UUID, completion_id: UUID
) -> None:
    """After a rewarded completion: update longest records and pay newly reached
    milestones. Caller holds the character lock (inside the completion transaction)."""
    user = character.user
    today = user_today(user)
    tasks = list(owned_tasks(user))
    occurrences = _lookback_occurrences(tasks, today)

    task_run = current_task_streak(_task_outcomes(occurrences, task_id), today)
    _record_longest(character, StreakKind.TASK, task_id, task_run, today)
    _pay_milestones(
        character,
        ruleset,
        task_run,
        milestones=ruleset.task_streak_milestones,
        prefix=f"task:{task_id}",
        completion_id=completion_id,
    )

    daily_run = current_daily_streak(_day_outcomes(occurrences, user), today)
    _record_longest(character, StreakKind.DAILY, None, daily_run, today)
    _pay_milestones(
        character,
        ruleset,
        daily_run,
        milestones=ruleset.daily_streak_milestones,
        prefix="daily",
        completion_id=completion_id,
    )


def streak_summary(
    character: Character, ruleset: ProgressionRuleset
) -> tuple[StreakStatus, list[TaskStreakStatus]]:
    """Read-only: the daily streak and every active recurring task's streak."""
    user = character.user
    today = user_today(user)
    tasks = list(owned_tasks(user))
    occurrences = _lookback_occurrences(tasks, today)
    records = {(record.kind, record.task_id): record.longest for record in character.streaks.all()}

    daily_run = current_daily_streak(_day_outcomes(occurrences, user), today)
    daily = _status(
        daily_run, records.get((StreakKind.DAILY, None), 0), ruleset.daily_streak_milestones
    )
    per_task = [
        TaskStreakStatus(
            task.id,
            task.title,
            _status(
                current_task_streak(_task_outcomes(occurrences, task.id), today),
                records.get((StreakKind.TASK, task.id), 0),
                ruleset.task_streak_milestones,
            ),
        )
        for task in tasks
        if task.is_active and task.is_recurring
    ]
    return daily, per_task


def _lookback_occurrences(tasks: Sequence[Task], today: date) -> list[VirtualOccurrence]:
    first = today - timedelta(days=STREAK_LOOKBACK_DAYS)
    return [o for o in occurrences_between(tasks, first, today, today) if o.scheduled_for]


def _task_outcomes(
    occurrences: Sequence[VirtualOccurrence], task_id: UUID
) -> list[InstanceOutcome]:
    return [
        InstanceOutcome(o.scheduled_for, o.completion is not None)
        for o in occurrences
        if o.task.id == task_id and o.scheduled_for is not None
    ]


def _day_outcomes(occurrences: Sequence[VirtualOccurrence], user: User) -> list[DayOutcome]:
    zone = ZoneInfo(user.settings.timezone)
    required: dict[date, int] = defaultdict(int)
    done: dict[date, int] = defaultdict(int)
    for occurrence in occurrences:
        day = occurrence.scheduled_for
        if day is None or not _counts_on(occurrence.task, day, zone):
            continue
        required[day] += 1
        completion = occurrence.completion
        if completion is not None and completion.completed_at.astimezone(zone).date() <= day:
            done[day] += 1
    return [DayOutcome(day, count, done[day]) for day, count in required.items()]


def _counts_on(task: Task, day: date, zone: ZoneInfo) -> bool:
    if task.is_active:
        return True
    # Archived that day or later: it was still part of that day's plan.
    return task.archived_at is not None and task.archived_at.astimezone(zone).date() >= day


def _status(
    run: StreakRun, recorded_longest: int, milestones: Sequence[StreakMilestone]
) -> StreakStatus:
    return StreakStatus(
        run.length, max(recorded_longest, run.length), next_milestone(run.length, milestones)
    )


def _record_longest(
    character: Character, kind: StreakKind, task_id: UUID | None, run: StreakRun, today: date
) -> None:
    records = StreakRecord.objects.filter(character=character, kind=kind)
    # The daily record has no task (IS NULL); a task record is keyed by its task.
    scoped = (
        records.filter(task__isnull=True) if task_id is None else records.filter(task_id=task_id)
    )
    record = scoped.first() or StreakRecord(character=character, kind=kind, task_id=task_id)
    if run.length <= record.longest:
        return
    record.longest = run.length
    record.longest_reached_on = today
    record.save()


def _pay_milestones(
    character: Character,
    ruleset: ProgressionRuleset,
    run: StreakRun,
    *,
    milestones: Sequence[StreakMilestone],
    prefix: str,
    completion_id: UUID,
) -> None:
    if run.start is None:
        return
    for milestone in reached_milestones(run.length, milestones):
        # Identity = streak + run start + length: paid once per run. A broken and rebuilt
        # streak is a new run and can earn it again; a reversed payment can be re-earned.
        key = f"{prefix}:{run.start.isoformat()}:{milestone.length}"
        already_paid = RewardGrant.objects.filter(
            character=character,
            source_type=RewardSource.STREAK_MILESTONE,
            source_key=key,
            kind=RewardKind.GRANT,
            reversal__isnull=True,
        ).exists()
        if already_paid:
            continue
        record_entry(
            character,
            LedgerEntry(
                kind=RewardKind.GRANT,
                source_type=RewardSource.STREAK_MILESTONE,
                source_key=key,
                completion_id=completion_id,
                ruleset_version=ruleset.version,
                gold=milestone.gold,
            ),
        )
