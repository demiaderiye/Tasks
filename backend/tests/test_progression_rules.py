"""Pure progression rules: level curve, XP changes, reward pricing, ruleset integrity."""

from fractions import Fraction

import pytest

from apps.progression import config
from apps.progression.config import CHARACTER_CLASSES, RULESET_V1, Attribute, Skill
from apps.progression.leveling import CharacterXpState, LevelCurve, apply_xp_change
from apps.progression.rewards import calculate_task_reward
from apps.tasks import config as task_config

CURVE = RULESET_V1.character_curve


class TestLevelCurve:
    @pytest.mark.parametrize(
        ("level", "expected"),
        # floor(100 * L^1.5): 100, 282.84, 519.61, 800, 1118.03
        [(1, 100), (2, 282), (3, 519), (4, 800), (5, 1118)],
    )
    def test_xp_to_advance_floors_the_power_curve(self, level, expected):
        assert CURVE.xp_to_advance(level) == expected

    def test_cumulative_xp_is_the_sum_of_steps(self):
        assert CURVE.cumulative_xp(1) == 0
        assert CURVE.cumulative_xp(2) == 100
        assert CURVE.cumulative_xp(4) == 100 + 282 + 519

    @pytest.mark.parametrize(
        ("total_xp", "level"),
        [(0, 1), (99, 1), (100, 2), (381, 2), (382, 3), (900, 3), (901, 4)],
    )
    def test_level_boundaries(self, total_xp, level):
        assert CURVE.level_for(total_xp) == level

    def test_progress_within_level(self):
        progress = CURVE.progress(150)

        assert progress.level == 2
        assert progress.xp_into_level == 50
        assert progress.xp_required_for_next_level == 282
        assert not progress.is_max_level

    def test_max_level_caps_level_but_keeps_xp(self):
        top = CURVE.cumulative_xp(CURVE.max_level)
        progress = CURVE.progress(top + 5000)

        assert progress.level == CURVE.max_level
        assert progress.is_max_level
        assert progress.xp_required_for_next_level is None
        assert progress.xp_into_level == 5000
        assert progress.total_xp == top + 5000

    def test_rejects_negative_xp_and_out_of_range_levels(self):
        with pytest.raises(ValueError, match="negative"):
            CURVE.level_for(-1)
        with pytest.raises(ValueError, match="No next level"):
            CURVE.xp_to_advance(CURVE.max_level)
        with pytest.raises(ValueError, match="outside"):
            CURVE.cumulative_xp(0)

    def test_rejects_degenerate_curves(self):
        with pytest.raises(ValueError, match="level curve"):
            LevelCurve(base_xp=0, exponent=Fraction(3, 2), max_level=10)

    def test_non_square_root_exponents_use_exact_integer_roots(self):
        curve = LevelCurve(base_xp=10, exponent=Fraction(4, 3), max_level=10)

        # 10 * 8^(4/3) is exactly 160; a float cube root lands just below and would floor
        # to 159.
        assert curve.xp_to_advance(8) == 160
        assert curve.xp_to_advance(4) == 63  # floor(63.49...)

    def test_thresholds_are_strictly_increasing(self):
        starts = [CURVE.cumulative_xp(level) for level in range(1, CURVE.max_level + 1)]

        assert starts == sorted(set(starts))


class TestApplyXpChange:
    def apply(self, total_xp, highest_level, delta):
        return apply_xp_change(
            CURVE,
            RULESET_V1.attribute_points_per_level,
            CharacterXpState(total_xp, highest_level),
            delta,
        )

    def test_gain_within_level_awards_nothing(self):
        change = self.apply(0, 1, 50)

        assert (change.level_before, change.level_after) == (1, 1)
        assert change.attribute_points_awarded == 0
        assert not change.leveled_up

    def test_one_reward_can_cross_several_levels(self):
        change = self.apply(0, 1, 901)  # level 1 -> 4

        assert change.level_after == 4
        assert change.highest_level == 4
        assert change.attribute_points_awarded == 3 * RULESET_V1.attribute_points_per_level

    def test_reversal_lowers_level_but_keeps_highest_level(self):
        change = self.apply(150, 2, -100)

        assert change.level_after == 1
        assert change.highest_level == 2
        assert change.attribute_points_awarded == 0

    def test_regaining_a_level_after_reversal_pays_no_points_again(self):
        change = self.apply(50, 2, 100)

        assert change.level_after == 2
        assert change.leveled_up
        assert change.attribute_points_awarded == 0

    def test_xp_cannot_go_negative(self):
        with pytest.raises(ValueError, match="negative"):
            self.apply(10, 1, -11)


class TestTaskReward:
    @pytest.mark.parametrize(
        ("difficulty", "xp", "gold"),
        [(1, 10, 5), (2, 25, 10), (3, 50, 20), (4, 75, 35), (5, 100, 50)],
    )
    def test_difficulty_table(self, difficulty, xp, gold):
        reward = calculate_task_reward(RULESET_V1, difficulty, [Skill.KNOWLEDGE])

        assert (reward.character_xp, reward.gold) == (xp, gold)

    def test_unmapped_task_trains_the_default_skill(self):
        reward = calculate_task_reward(RULESET_V1, 3, [])

        assert dict(reward.skill_xp) == {RULESET_V1.default_skill: 25}

    def test_skill_xp_is_split_without_losing_remainder(self):
        reward = calculate_task_reward(RULESET_V1, 3, [Skill.PRODUCTIVITY, Skill.KNOWLEDGE])

        # 25 split two ways; the extra point goes to the skill listed first in the catalog.
        assert dict(reward.skill_xp) == {Skill.KNOWLEDGE: 13, Skill.PRODUCTIVITY: 12}

    def test_unknown_difficulty_is_rejected(self):
        with pytest.raises(ValueError, match="difficulty 9"):
            calculate_task_reward(RULESET_V1, 9, [])


class TestRulesetIntegrity:
    def test_every_task_difficulty_has_rates(self):
        difficulties = range(task_config.TASK_DIFFICULTY_MIN, task_config.TASK_DIFFICULTY_MAX + 1)

        assert set(RULESET_V1.task_rewards_by_difficulty) == set(difficulties)

    def test_registry_is_keyed_by_each_rulesets_own_version(self):
        assert all(version == ruleset.version for version, ruleset in config.RULESETS.items())
        assert config.get_ruleset(config.CURRENT_RULESET_VERSION) is RULESET_V1

    def test_unknown_version_fails_loudly(self):
        with pytest.raises(LookupError, match="version 999"):
            config.get_ruleset(999)

    def test_classes_start_balanced_and_within_limits(self):
        for definition in CHARACTER_CLASSES.values():
            assert set(definition.starting_attributes) == set(Attribute)
            assert sum(definition.starting_attributes.values()) == 20
            assert max(definition.starting_attributes.values()) <= RULESET_V1.max_attribute_value
