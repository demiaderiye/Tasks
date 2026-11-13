"""Pure character statistics: effective attributes and skill values.

Base attributes are never mutated by equipment: effective values are always derived as
``base + modifiers``. Future temporary effects (buffs, potions) add another modifier
source to ``effective_attributes`` rather than a new code path. Combat-derived stats
(health, attack, evasion, ...) are deliberately not computed until combat uses them.
"""

from collections.abc import Iterable, Mapping

from apps.progression.catalog import Attribute
from apps.progression.config import ProgressionRuleset
from apps.progression.items import ITEM_DEFINITIONS


def equipment_modifiers(equipped_item_keys: Iterable[str]) -> dict[Attribute, int]:
    """Summed attribute modifiers of the equipped items (unknown keys fail loudly)."""
    totals = dict.fromkeys(Attribute, 0)
    for key in equipped_item_keys:
        for attribute, value in ITEM_DEFINITIONS[key].modifiers.items():
            totals[attribute] += value
    return totals


def effective_attributes(
    base: Mapping[Attribute, int], *modifier_sources: Mapping[Attribute, int]
) -> dict[Attribute, int]:
    return {
        attribute: base[attribute] + sum(source.get(attribute, 0) for source in modifier_sources)
        for attribute in Attribute
    }


def effective_skill_value(
    ruleset: ProgressionRuleset, attribute_value: int, skill_level: int, *, proficient: bool
) -> int:
    """Attribute contribution + trained skill level + class proficiency.

    Skill XP never raises the attribute and the attribute never adds skill XP: the two
    progress independently and only combine here.
    """
    proficiency = ruleset.proficiency_bonus if proficient else 0
    return attribute_value // ruleset.attribute_modifier_divisor + skill_level + proficiency
