"""Reward ledger behaviour through the real completion/reopen services."""

from datetime import timedelta
from unittest import mock

import pytest
from django.db import IntegrityError, transaction
from django.db.models import Sum

from apps.progression import ledger
from apps.progression.catalog import Skill
from apps.progression.config import RULESET_V2
from apps.progression.exceptions import RewardAlreadySpentError
from apps.progression.models import (
    CategorySkill,
    Character,
    RewardGrant,
    RewardKind,
    RewardSkillXp,
    RewardSource,
    SkillProgress,
)
from apps.tasks.completion import CompletionRequest, complete_occurrence, reopen_occurrence
from apps.tasks.events import TaskCompletedEvent, TaskCompletionReopenedEvent
from apps.tasks.models import CompletionSource, TaskCompletion
from tests.conftest import NOW, TODAY
from tests.factories import TaskCategoryFactory, daily, make_character, make_task, occurrence_of

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("frozen_time")]

MEDIUM = RULESET_V2.task_rewards_by_difficulty[3]


@pytest.fixture
def character(user):
    return make_character(user)


@pytest.fixture
def occurrence(user):
    task = make_task(user, difficulty=3, recurrence=daily(TODAY - timedelta(days=2)))
    return occurrence_of(task, TODAY)


def complete(user, occurrence, **kwargs):
    return complete_occurrence(user, CompletionRequest(occurrence.id, **kwargs))


def assert_balances_match_ledger(character):
    """Stored balances must always equal the sum of the character's ledger entries."""
    character.refresh_from_db()
    totals = RewardGrant.objects.filter(character=character).aggregate(
        xp=Sum("character_xp"), gold=Sum("gold")
    )
    assert character.total_xp == (totals["xp"] or 0)
    assert character.gold == (totals["gold"] or 0)
    assert character.level == RULESET_V2.character_curve.level_for(character.total_xp)
    for progress in SkillProgress.objects.filter(character=character):
        lines = RewardSkillXp.objects.filter(grant__character=character, skill=progress.skill)
        assert progress.total_xp == lines.aggregate(total=Sum("skill_xp"))["total"]


class TestGrant:
    def test_completion_grants_xp_gold_and_skill_xp(self, user, character, occurrence):
        result = complete(user, occurrence)

        grant = RewardGrant.objects.get()
        assert grant.kind == RewardKind.GRANT
        assert grant.source_type == RewardSource.TASK_COMPLETION
        assert grant.task_completion_id == result.completion.id
        assert grant.ruleset_version == RULESET_V2.version
        assert (grant.character_xp, grant.gold) == (MEDIUM.character_xp, MEDIUM.gold)
        assert {line.skill: line.skill_xp for line in grant.skill_xp.all()} == {
            RULESET_V2.default_skill: MEDIUM.skill_xp
        }
        assert_balances_match_ledger(character)

    def test_retried_completion_does_not_duplicate_rewards(self, user, character, occurrence):
        complete(user, occurrence)
        complete(user, occurrence)
        complete(user, occurrence, source=CompletionSource.OFFLINE_SYNC)

        assert RewardGrant.objects.count() == 1
        character.refresh_from_db()
        assert character.total_xp == MEDIUM.character_xp

    def test_repeated_event_processing_returns_the_same_grant(self, user, character, occurrence):
        completion = complete(user, occurrence).completion
        event = TaskCompletedEvent(
            completion_id=completion.id,
            occurrence_key=occurrence.id,
            schedule_id=completion.schedule_id,
            task_id=occurrence.task.id,
            user_id=user.id,
            category_id=None,
            difficulty=3,
            scheduled_for=TODAY,
            completed_at=completion.completed_at,
        )

        again = ledger.grant_completion_reward(event)

        assert again == RewardGrant.objects.get()
        assert_balances_match_ledger(character)

    def test_user_without_character_completes_normally_without_rewards(self, user, occurrence):
        result = complete(user, occurrence)

        assert result.created
        assert not RewardGrant.objects.exists()

    def test_completion_made_before_the_character_existed_earns_nothing(
        self, user, occurrence, frozen_time
    ):
        # Completed offline an hour ago; the character was created in between, then sync.
        make_character(user)
        complete(user, occurrence, completed_at=NOW - timedelta(hours=1))

        assert TaskCompletion.objects.filter(
            task=occurrence.task, occurrence_key=occurrence.instance
        ).exists()
        assert not RewardGrant.objects.exists()

    def test_category_skills_receive_the_split_skill_xp(self, user, character):
        category = TaskCategoryFactory(user=user)
        CategorySkill.objects.create(category=category, skill=Skill.HISTORY)
        CategorySkill.objects.create(category=category, skill=Skill.PERFORMANCE)
        task = make_task(user, difficulty=3, category=category, due_date=TODAY)

        complete(user, occurrence_of(task))

        lines = {line.skill: line.skill_xp for line in RewardSkillXp.objects.all()}
        assert lines == {Skill.HISTORY: 13, Skill.PERFORMANCE: 12}  # history first in catalog
        assert_balances_match_ledger(character)

    def test_reaching_a_level_awards_attribute_points(self, user, character):
        task = make_task(user, difficulty=5, due_date=TODAY)  # 100 XP: exactly level 2

        complete(user, occurrence_of(task))

        character.refresh_from_db()
        grant = RewardGrant.objects.get()
        assert (grant.level_before, grant.level_after) == (1, 2)
        assert grant.attribute_points_awarded == RULESET_V2.attribute_points_per_level
        assert character.level == character.highest_level == 2
        assert character.unspent_attribute_points == RULESET_V2.attribute_points_per_level

    def test_failure_while_granting_rolls_back_the_completion(self, user, character, occurrence):
        with (
            mock.patch.object(ledger, "_apply_skill_xp", side_effect=RuntimeError("boom")),
            pytest.raises(RuntimeError),
        ):
            complete(user, occurrence)

        assert not TaskCompletion.objects.exists()
        assert not RewardGrant.objects.exists()
        character.refresh_from_db()
        assert character.total_xp == 0


class TestReversal:
    def test_reopen_reverses_exact_amounts_and_keeps_history(self, user, character, occurrence):
        complete(user, occurrence)

        reopen_occurrence(user, occurrence.id)

        grant = RewardGrant.objects.get(kind=RewardKind.GRANT)
        reversal = RewardGrant.objects.get(kind=RewardKind.REVERSAL)
        assert reversal.reverses == grant
        assert reversal.task_completion_id == grant.task_completion_id
        assert (reversal.character_xp, reversal.gold) == (-grant.character_xp, -grant.gold)
        assert {line.skill: line.skill_xp for line in reversal.skill_xp.all()} == {
            RULESET_V2.default_skill: -MEDIUM.skill_xp
        }
        character.refresh_from_db()
        assert (character.total_xp, character.gold) == (0, 0)
        assert_balances_match_ledger(character)

    def test_complete_reopen_complete_nets_exactly_one_reward(self, user, character, occurrence):
        complete(user, occurrence)
        reopen_occurrence(user, occurrence.id)
        complete(user, occurrence)

        kinds = sorted(RewardGrant.objects.values_list("kind", flat=True))
        assert kinds == [RewardKind.GRANT, RewardKind.GRANT, RewardKind.REVERSAL]
        character.refresh_from_db()
        assert character.total_xp == MEDIUM.character_xp
        assert_balances_match_ledger(character)

    def test_repeated_reversal_processing_is_idempotent(self, user, character, occurrence):
        completion = complete(user, occurrence).completion
        reopen_occurrence(user, occurrence.id)
        event = TaskCompletionReopenedEvent(
            completion_id=completion.id,
            occurrence_key=occurrence.id,
            task_id=occurrence.task.id,
            user_id=user.id,
            reopened_at=NOW,
        )

        again = ledger.reverse_completion_reward(event)

        assert again == RewardGrant.objects.get(kind=RewardKind.REVERSAL)
        assert_balances_match_ledger(character)

    def test_reopening_an_unrewarded_completion_is_a_no_op(self, user, occurrence):
        complete(user, occurrence)
        make_character(user)  # created after the completion

        reopen_occurrence(user, occurrence.id)

        assert not RewardGrant.objects.exists()

    def test_reversal_lowers_level_but_keeps_attribute_points(self, user, character):
        task = make_task(user, difficulty=5, due_date=TODAY)
        complete(user, occurrence_of(task))

        reopen_occurrence(user, occurrence_of(task).id)

        character.refresh_from_db()
        assert character.level == 1
        assert character.highest_level == 2
        assert character.unspent_attribute_points == RULESET_V2.attribute_points_per_level
        reversal = RewardGrant.objects.get(kind=RewardKind.REVERSAL)
        assert (reversal.level_before, reversal.level_after) == (2, 1)
        assert reversal.attribute_points_awarded == 0

    def test_regaining_the_level_does_not_award_points_twice(self, user, character):
        task = make_task(user, difficulty=5, due_date=TODAY)
        occurrence = occurrence_of(task)
        complete(user, occurrence)
        reopen_occurrence(user, occurrence.id)

        complete(user, occurrence)

        character.refresh_from_db()
        assert character.level == 2
        assert character.unspent_attribute_points == RULESET_V2.attribute_points_per_level

    def test_spent_gold_blocks_reopening_and_keeps_the_completion(
        self, user, character, occurrence
    ):
        completion = complete(user, occurrence).completion
        # Simulates a future purchase: no Phase 2 code path spends gold.
        Character.objects.filter(pk=character.pk).update(gold=0)

        with pytest.raises(RewardAlreadySpentError):
            reopen_occurrence(user, occurrence.id)

        completion.refresh_from_db()
        assert completion.reopened_at is None
        assert not RewardGrant.objects.filter(kind=RewardKind.REVERSAL).exists()


class TestLedgerConstraints:
    def test_second_grant_for_a_completion_is_rejected_by_the_database(
        self, user, character, occurrence
    ):
        grant = RewardGrant.objects.get(task_completion=complete(user, occurrence).completion)

        with pytest.raises(IntegrityError), transaction.atomic():
            RewardGrant.objects.create(
                character=character,
                kind=RewardKind.GRANT,
                source_type=RewardSource.TASK_COMPLETION,
                task_completion=grant.task_completion,
                ruleset_version=RULESET_V2.version,
                character_xp=1,
                gold=1,
                level_before=1,
                level_after=1,
            )

    def test_grant_with_negative_amount_is_rejected(self, user, character, occurrence):
        completion = TaskCompletion.objects.create(
            task=occurrence.task,
            schedule=occurrence.task.schedules.get(),
            occurrence_key=occurrence.instance,
            scheduled_for=TODAY,
            completed_at=NOW,
            source=CompletionSource.ONLINE,
        )

        with pytest.raises(IntegrityError), transaction.atomic():
            RewardGrant.objects.create(
                character=character,
                kind=RewardKind.GRANT,
                source_type=RewardSource.TASK_COMPLETION,
                task_completion=completion,
                ruleset_version=RULESET_V2.version,
                character_xp=-5,
                gold=0,
                level_before=1,
                level_after=1,
            )

    def test_negative_gold_balance_is_rejected(self, character):
        with pytest.raises(IntegrityError), transaction.atomic():
            Character.objects.filter(pk=character.pk).update(gold=-1)

    def test_account_deletion_removes_ledger_and_completions(self, user, character, occurrence):
        complete(user, occurrence)

        user.delete()

        assert not RewardGrant.objects.exists()
        assert not TaskCompletion.objects.exists()
