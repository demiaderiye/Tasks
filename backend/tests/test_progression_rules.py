"""Pure progression rules: level curve, XP changes, reward pricing, catalogs, stats,
streak counting and chest rolls (no database)."""

import random
from collections import Counter
from datetime import date, timedelta
from fractions import Fraction

import pytest

from apps.progression import config
from apps.progression.appearance import default_appearance, validated_appearance
from apps.progression.appearance_assets import (
    CLOTHING_LAYERS,
    LAYER_OPTIONS,
    PIECE_LAYERS,
    RENDER_ORDER,
    REQUIRED_LAYERS,
)
from apps.progression.catalog import (
    ATTRIBUTES,
    SKILL_DEFINITIONS,
    SKILLS,
    Attribute,
    Skill,
)
from apps.progression.chests import roll_chest
from apps.progression.classes import CHARACTER_CLASSES
from apps.progression.config import RULESET_V2, StreakMilestone
from apps.progression.exceptions import InvalidAppearanceError
from apps.progression.items import (
    CHEST_DEFINITIONS,
    CHESTS,
    ITEM_CATEGORIES,
    ITEM_DEFINITIONS,
    ITEM_SET_DEFINITIONS,
    ITEMS,
    ItemCategory,
    Rarity,
)
from apps.progression.leveling import CharacterXpState, LevelCurve, apply_xp_change
from apps.progression.models import RewardSource
from apps.progression.rewards import bonus_gold, calculate_task_reward, suggested_skills
from apps.progression.stats import (
    effective_attributes,
    effective_skill_value,
    equipment_modifiers,
)
from apps.progression.streak_rules import (
    DayOutcome,
    InstanceOutcome,
    current_daily_streak,
    current_task_streak,
    next_milestone,
    reached_milestones,
)
from apps.tasks import config as task_config

CURVE = RULESET_V2.character_curve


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
            RULESET_V2.attribute_points_per_level,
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
        assert change.attribute_points_awarded == 3 * RULESET_V2.attribute_points_per_level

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
        reward = calculate_task_reward(RULESET_V2, difficulty, [Skill.HISTORY])

        assert (reward.character_xp, reward.gold) == (xp, gold)

    def test_unmapped_task_trains_the_default_skill(self):
        reward = calculate_task_reward(RULESET_V2, 3, [])

        assert dict(reward.skill_xp) == {RULESET_V2.default_skill: 25}

    def test_skill_xp_is_split_without_losing_remainder(self):
        reward = calculate_task_reward(RULESET_V2, 3, [Skill.SURVIVAL, Skill.HISTORY])

        # 25 split two ways; the extra point goes to the skill listed first in the catalog.
        assert dict(reward.skill_xp) == {Skill.HISTORY: 13, Skill.SURVIVAL: 12}

    def test_unknown_difficulty_is_rejected(self):
        with pytest.raises(ValueError, match="difficulty 9"):
            calculate_task_reward(RULESET_V2, 9, [])


class TestRulesetIntegrity:
    def test_every_task_difficulty_has_rates(self):
        difficulties = range(task_config.TASK_DIFFICULTY_MIN, task_config.TASK_DIFFICULTY_MAX + 1)

        for ruleset in config.RULESETS.values():
            assert set(ruleset.task_rewards_by_difficulty) == set(difficulties)

    def test_registry_is_keyed_by_each_rulesets_own_version(self):
        assert all(version == ruleset.version for version, ruleset in config.RULESETS.items())
        assert config.get_ruleset(config.CURRENT_RULESET_VERSION) is RULESET_V2

    def test_unknown_version_fails_loudly(self):
        with pytest.raises(LookupError, match="version 999"):
            config.get_ruleset(999)

    def test_default_skill_is_in_the_catalog(self):
        assert RULESET_V2.default_skill in SKILL_DEFINITIONS


class TestCatalog:
    # The exact governing attributes the design specifies.
    EXPECTED_SKILLS = {
        "acrobatics": "strength",
        "animal_handling": "intelligence",
        "arcana": "wisdom",
        "deception": "charisma",
        "history": "intelligence",
        "insight": "wisdom",
        "intimidation": "charisma",
        "investigation": "intelligence",
        "medicine": "wisdom",
        "perception": "intelligence",
        "performance": "dexterity",
        "persuasion": "charisma",
        "sleight_of_hand": "dexterity",
        "stealth": "dexterity",
        "survival": "intelligence",
    }

    def test_six_attributes(self):
        assert {a.value for a in Attribute} == {
            "strength",
            "dexterity",
            "vitality",
            "intelligence",
            "wisdom",
            "charisma",
        }

    def test_fifteen_skills_with_their_governing_attribute(self):
        assert {s.key.value: s.attribute.value for s in SKILLS} == self.EXPECTED_SKILLS
        assert len(SKILLS) == len(Skill) == 15

    @pytest.mark.parametrize(
        ("key", "primary"),
        [
            ("fighter", ("strength", "vitality")),
            ("ranger", ("strength", "dexterity")),
            ("rogue", ("dexterity", "intelligence")),
            ("mage", ("wisdom", "intelligence")),
            ("summoner", ("wisdom", "charisma")),
            ("monk", ("dexterity", "vitality")),
        ],
    )
    def test_classes_have_their_primary_attributes_as_top_values(self, key, primary):
        definition = next(c for c in CHARACTER_CLASSES.values() if c.key == key)

        assert tuple(a.value for a in definition.primary_attributes) == primary
        top_two = sorted(definition.starting_attributes.values(), reverse=True)[:2]
        assert sorted(definition.starting_attributes[a] for a in definition.primary_attributes) == (
            sorted(top_two)
        )

    def test_classes_start_balanced_and_within_limits(self):
        for definition in CHARACTER_CLASSES.values():
            assert set(definition.starting_attributes) == set(Attribute)
            assert sum(definition.starting_attributes.values()) == 30
            assert max(definition.starting_attributes.values()) <= RULESET_V2.max_attribute_value
            assert all(s in SKILL_DEFINITIONS for s in definition.proficient_skills)

    def test_starting_items_exist_fit_distinct_slots_and_match_preferred_weapons(self):
        for definition in CHARACTER_CLASSES.values():
            items = [ITEM_DEFINITIONS[key] for key in definition.starting_items]
            slots = [item.slot for item in items]
            assert None not in slots
            assert len(slots) == len(set(slots))
            weapons = [item.weapon_category for item in items if item.weapon_category]
            assert all(w in definition.preferred_weapons for w in weapons)

    def test_every_item_category_and_attribute_has_display_data(self):
        assert [c.key for c in ITEM_CATEGORIES] == list(ItemCategory)
        abbreviations = [a.abbreviation for a in ATTRIBUTES]
        assert len(set(abbreviations)) == len(Attribute)

    def test_items_are_consistent(self):
        assert len({item.key for item in ITEMS}) == len(ITEMS)
        for item in ITEMS:
            assert not (item.stackable and item.slot is not None)
            assert item.max_stack >= 1
            assert (item.weapon_category is None) or item.slot is not None

    def test_chests_reference_real_items_with_positive_weights(self):
        for chest in CHESTS:
            assert chest.gold_cost > 0
            assert chest.rolls >= 1
            assert all(reward.item in ITEM_DEFINITIONS for reward in chest.rewards)
            assert all(reward.weight > 0 for reward in chest.rewards)

    def test_item_looks_draw_only_art_that_exists(self):
        """Mirrors what the app can draw (appearance.ts withEquipment): a piece at its own
        position, a base option on a clothing layer, or None hiding base clothing."""
        for item in ITEMS:
            for layer, option in item.appearance.items():
                assert layer in RENDER_ORDER, (item.key, layer)
                if option is None:
                    assert layer in CLOTHING_LAYERS
                    assert layer not in REQUIRED_LAYERS
                elif option in PIECE_LAYERS:
                    assert PIECE_LAYERS[option] == layer, (item.key, option)
                else:
                    assert layer in CLOTHING_LAYERS
                    assert option in LAYER_OPTIONS[layer]

    def test_every_outfit_piece_is_worn_by_some_item(self):
        drawn = {option for item in ITEMS for option in item.appearance.values()}
        assert set(PIECE_LAYERS) <= drawn

    def test_outfit_items_belong_to_known_sets_and_draw_that_set(self):
        for item in ITEMS:
            if item.item_set is None:
                continue
            assert item.item_set in ITEM_SET_DEFINITIONS
            assert item.slot is not None
            pieces = [option for option in item.appearance.values() if option in PIECE_LAYERS]
            assert pieces
            assert all(piece.startswith(f"{item.item_set}.") for piece in pieces)

    def test_each_class_starts_with_exactly_its_own_outfit_set(self):
        outfit_sets = [definition.outfit_set for definition in CHARACTER_CLASSES.values()]
        assert len(set(outfit_sets)) == len(outfit_sets)
        for definition in CHARACTER_CLASSES.values():
            outfit = {item.key for item in ITEMS if item.item_set == definition.outfit_set}
            starting_sets = {ITEM_DEFINITIONS[key].item_set for key in definition.starting_items}
            assert outfit
            assert outfit <= set(definition.starting_items)
            assert starting_sets <= {None, definition.outfit_set}

    def test_guard_sets_come_only_from_chests_at_their_rarity(self):
        class_sets = {definition.outfit_set for definition in CHARACTER_CLASSES.values()}
        chest_items = {reward.item for chest in CHESTS for reward in chest.rewards}
        expected = {
            "elven_guard": Rarity.RARE,
            "mountain_guard": Rarity.RARE,
            "high_knight": Rarity.EPIC,
        }
        assert set(ITEM_SET_DEFINITIONS) - class_sets == set(expected)
        for item in ITEMS:
            if item.item_set in expected:
                assert item.rarity == expected[item.item_set]
                assert item.key in chest_items
            elif item.item_set in class_sets:
                assert item.key not in chest_items  # class outfits are never sold

    def test_outfit_pieces_add_no_stats_beyond_the_kit_items_they_replaced(self):
        with_stats = {item.key for item in ITEMS if item.item_set and item.modifiers}
        assert with_stats == {"ranger_boots", "rogue_trousers"}


class TestAppearanceRules:
    BASE = default_appearance()

    def test_outfit_art_cannot_be_chosen_as_appearance(self):
        """Only equipment draws outfit pieces: editing the look never unlocks them."""
        with pytest.raises(InvalidAppearanceError) as error:
            validated_appearance(
                {"top": "high_knight.undershirt", "back": "elven_guard.cape"}, self.BASE
            )
        assert error.value.details == {
            "top": "Unknown top option.",
            "back": "Unknown appearance layer.",
        }

    def test_partial_choices_keep_the_rest(self):
        appearance = validated_appearance({"hair": "5", "hair_color": "red"}, self.BASE)

        assert appearance == {**self.BASE, "hair": "5", "hair_color": "red"}

    def test_optional_layers_can_be_removed_but_required_ones_cannot(self):
        assert validated_appearance({"hair": None, "top": None}, self.BASE)["hair"] is None
        with pytest.raises(InvalidAppearanceError) as error:
            validated_appearance({"mouth": None, "pupils": None}, self.BASE)
        assert set(error.value.details) == {"mouth", "pupils"}

    def test_every_option_in_the_manifest_is_accepted(self):
        for layer, options in LAYER_OPTIONS.items():
            for option in options:
                choice = (
                    {layer: option, "top": None, "bottom": None}
                    if layer == "dress"
                    else {layer: option}
                )
                assert validated_appearance(choice, self.BASE)[layer] == option

    def test_unknown_values_are_reported_per_field(self):
        with pytest.raises(InvalidAppearanceError) as error:
            validated_appearance({"hair": "0", "hair_color": "teal", "wings": "1"}, self.BASE)

        assert error.value.details == {
            "hair": "Unknown hair option.",
            "hair_color": "Unknown hair color.",
            "wings": "Unknown appearance layer.",
        }

    def test_every_reward_source_is_known(self):
        assert {source.value for source in RewardSource} == {
            "task_completion",
            "streak_milestone",
            "chest_opening",
        }


class TestSkillSuggestions:
    @pytest.mark.parametrize(
        ("name", "expected"),
        [
            ("Fitness", [Skill.ACROBATICS]),
            ("Morning workout", [Skill.ACROBATICS]),
            ("Studying", [Skill.HISTORY]),
            ("Reading list", [Skill.PERCEPTION]),
            ("House chores", [Skill.SURVIVAL]),
            ("Taxes", []),
        ],
    )
    def test_keywords_map_categories_to_skills(self, name, expected):
        assert suggested_skills(name) == expected

    def test_unmapped_tasks_train_the_default_skill(self):
        reward = calculate_task_reward(RULESET_V2, 3, [])

        assert dict(reward.skill_xp) == {RULESET_V2.default_skill: 25}


class TestBonusGold:
    def test_multiplier_floors_and_respects_the_cap(self):
        assert bonus_gold(20, Fraction(3, 2), remaining_cap=75) == 10
        assert bonus_gold(25, Fraction(3, 2), remaining_cap=75) == 12  # floor(37.5) - 25
        assert bonus_gold(50, Fraction(3, 2), remaining_cap=5) == 5
        assert bonus_gold(50, Fraction(3, 2), remaining_cap=0) == 0


class TestStats:
    BASE = {
        Attribute.STRENGTH: 8,
        Attribute.DEXTERITY: 4,
        Attribute.VITALITY: 7,
        Attribute.INTELLIGENCE: 3,
        Attribute.WISDOM: 3,
        Attribute.CHARISMA: 5,
    }

    def test_equipment_adds_to_base_without_changing_it(self):
        base = dict(self.BASE)
        bonuses = equipment_modifiers(["iron_sword", "wooden_shield", "lucky_charm"])

        effective = effective_attributes(base, bonuses)

        assert effective[Attribute.STRENGTH] == 10
        assert effective[Attribute.VITALITY] == 9
        assert effective[Attribute.CHARISMA] == 6
        assert base == self.BASE  # base untouched

    def test_effective_skill_value_combines_attribute_level_and_proficiency(self):
        assert effective_skill_value(RULESET_V2, 10, 3, proficient=True) == 5 + 3 + 2
        assert effective_skill_value(RULESET_V2, 11, 1, proficient=False) == 5 + 1


DAY = date(2026, 11, 12)  # Thursday


def outcome(days_ago: int, completed: bool) -> InstanceOutcome:
    return InstanceOutcome(DAY - timedelta(days=days_ago), completed)


class TestTaskStreak:
    def test_counts_consecutive_completed_instances(self):
        run = current_task_streak([outcome(2, True), outcome(1, True), outcome(0, True)], DAY)

        assert (run.length, run.start) == (3, DAY - timedelta(days=2))

    def test_open_instance_today_neither_counts_nor_breaks(self):
        run = current_task_streak([outcome(1, True), outcome(0, False)], DAY)

        assert run.length == 1

    def test_missed_instance_breaks_the_streak(self):
        run = current_task_streak([outcome(3, True), outcome(2, False), outcome(1, True)], DAY)

        assert run.length == 1

    def test_counts_instances_not_calendar_days(self):
        # Mon/Wed/Fri: Tuesday and Thursday are not instances, so nothing is missed.
        monday, wednesday = date(2026, 11, 9), date(2026, 11, 11)
        run = current_task_streak(
            [InstanceOutcome(monday, True), InstanceOutcome(wednesday, True)], DAY
        )

        assert run.length == 2

    def test_future_instances_are_ignored(self):
        run = current_task_streak([outcome(0, True), outcome(-1, False)], DAY)

        assert run.length == 1


class TestDailyStreak:
    def test_perfect_days_count_and_empty_days_are_neutral(self):
        days = [
            DayOutcome(DAY - timedelta(days=3), 2, 2),
            DayOutcome(DAY - timedelta(days=2), 0, 0),  # nothing scheduled
            DayOutcome(DAY - timedelta(days=1), 1, 1),
            DayOutcome(DAY, 3, 1),  # today still open
        ]

        run = current_daily_streak(days, DAY)

        assert (run.length, run.start) == (2, DAY - timedelta(days=3))

    def test_an_imperfect_past_day_breaks_it(self):
        days = [
            DayOutcome(DAY - timedelta(days=2), 2, 2),
            DayOutcome(DAY - timedelta(days=1), 2, 1),
        ]

        assert current_daily_streak(days, DAY).length == 0

    def test_today_counts_once_perfect(self):
        days = [DayOutcome(DAY - timedelta(days=1), 1, 1), DayOutcome(DAY, 2, 2)]

        assert current_daily_streak(days, DAY).length == 2


class TestMilestones:
    MILESTONES = (StreakMilestone(3, 15), StreakMilestone(7, 40))

    def test_reached_and_next(self):
        assert reached_milestones(8, self.MILESTONES) == list(self.MILESTONES)
        assert next_milestone(3, self.MILESTONES) == StreakMilestone(7, 40)
        assert next_milestone(7, self.MILESTONES) is None


class TestChestRolls:
    def test_rolls_follow_the_published_weights(self):
        chest = CHEST_DEFINITIONS["wooden_chest"]
        # Seeded so the test is deterministic; production rolls use secrets.SystemRandom.
        rng = random.Random(42)  # noqa: S311

        counts = Counter(item for _ in range(5000) for item in roll_chest(chest, rng))

        for reward in chest.rewards:
            expected = 5000 * reward.weight / chest.total_weight
            assert abs(counts[reward.item] - expected) < 5 * expected**0.5 + 5

    def test_one_roll_per_configured_draw(self):
        chest = CHEST_DEFINITIONS["golden_chest"]

        assert len(roll_chest(chest, random.Random(1))) == chest.rolls  # noqa: S311 (seeded test)
