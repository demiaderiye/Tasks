"""Pure level-curve arithmetic shared by character and skill progression.

No ORM access: these functions take and return plain values, so they are cheap to test
exhaustively and reusable by future clients of the rules (e.g. combat previews).
All XP values are integers; floats never touch stored progression.
"""

import math
from bisect import bisect_right
from dataclasses import dataclass
from fractions import Fraction
from functools import cached_property

# A curve needs at least one level-up for its thresholds to mean anything.
MIN_LEVEL_CAP = 2


@dataclass(frozen=True)
class LevelProgress:
    level: int
    total_xp: int
    # XP earned since reaching the current level.
    xp_into_level: int
    # XP needed to advance from the current level to the next; None at the maximum level.
    xp_required_for_next_level: int | None

    @property
    def is_max_level(self) -> bool:
        return self.xp_required_for_next_level is None


@dataclass(frozen=True)
class LevelCurve:
    """Advancing from level ``L`` to ``L + 1`` costs ``floor(base_xp * L ** exponent)`` XP.

    Rounding policy: always floor, computed with integer arithmetic only (an exact integer
    root rather than float ``**``), so every platform derives identical thresholds.

    Levels run from 1 to ``max_level``. XP beyond the last threshold is still recorded (so
    reversals stay exact) but no longer raises the level.
    """

    base_xp: int
    exponent: Fraction
    max_level: int

    def __post_init__(self) -> None:
        if self.base_xp < 1 or self.exponent <= 0 or self.max_level < MIN_LEVEL_CAP:
            raise ValueError("A level curve needs base_xp >= 1, exponent > 0, max_level >= 2.")

    @cached_property
    def _level_start_xp(self) -> tuple[int, ...]:
        """Cumulative XP needed to reach each level; index 0 is level 1 (0 XP).

        Precomputed once (``max_level`` entries) so level lookups are a binary search
        instead of a walk through every level.
        """
        thresholds = [0]
        for level in range(1, self.max_level):
            thresholds.append(thresholds[-1] + self.xp_to_advance(level))
        return tuple(thresholds)

    def xp_to_advance(self, level: int) -> int:
        """XP required to go from ``level`` to ``level + 1``."""
        if not 1 <= level < self.max_level:
            raise ValueError(f"No next level after level {level}.")
        numerator, denominator = self.exponent.numerator, self.exponent.denominator
        # base * L^(p/q) == (base^q * L^p)^(1/q); the integer root floors exactly.
        return _integer_root(self.base_xp**denominator * level**numerator, denominator)

    def cumulative_xp(self, level: int) -> int:
        """Total XP needed to reach ``level`` from zero."""
        if not 1 <= level <= self.max_level:
            raise ValueError(f"Level {level} is outside 1..{self.max_level}.")
        return self._level_start_xp[level - 1]

    def level_for(self, total_xp: int) -> int:
        if total_xp < 0:
            raise ValueError("Total XP cannot be negative.")
        return bisect_right(self._level_start_xp, total_xp)

    def progress(self, total_xp: int) -> LevelProgress:
        level = self.level_for(total_xp)
        required = None if level == self.max_level else self.xp_to_advance(level)
        return LevelProgress(
            level=level,
            total_xp=total_xp,
            xp_into_level=total_xp - self.cumulative_xp(level),
            xp_required_for_next_level=required,
        )


@dataclass(frozen=True)
class CharacterXpState:
    total_xp: int
    # Attribute points are paid out once per level, the first time it is reached.
    highest_level: int


@dataclass(frozen=True)
class XpChange:
    total_xp: int
    level_before: int
    level_after: int
    highest_level: int
    attribute_points_awarded: int

    @property
    def leveled_up(self) -> bool:
        return self.level_after > self.level_before


def apply_xp_change(
    curve: LevelCurve, attribute_points_per_level: int, state: CharacterXpState, xp_delta: int
) -> XpChange:
    """Apply a grant (positive) or reversal (negative) of character XP.

    Level always follows total XP, so a reversal can lower it. Attribute points follow
    the *highest* level ever reached: they are never taken back (allocations stay valid)
    and re-reaching a level after a reversal pays nothing, so complete/reopen cycles
    cannot farm points.
    """
    total_xp = state.total_xp + xp_delta
    if total_xp < 0:
        raise ValueError("An XP change cannot make total XP negative.")
    level_before = curve.level_for(state.total_xp)
    level_after = curve.level_for(total_xp)
    highest_level = max(state.highest_level, level_after)
    return XpChange(
        total_xp=total_xp,
        level_before=level_before,
        level_after=level_after,
        highest_level=highest_level,
        attribute_points_awarded=(highest_level - state.highest_level) * attribute_points_per_level,
    )


def _integer_root(value: int, degree: int) -> int:
    """Largest ``r`` with ``r ** degree <= value``."""
    match degree:
        case 1:
            return value
        case 2:
            return math.isqrt(value)
        case _:
            root = round(math.pow(value, 1 / degree))  # float estimate, corrected exactly
            while root**degree > value:
                root -= 1
            while (root + 1) ** degree <= value:
                root += 1
            return root
