"""Character progression persistence, split by concern.

Balances (``Character.total_xp``/``gold``, ``SkillProgress.total_xp``) are stored for
cheap reads but are always the sum of the character's ``RewardGrant`` ledger entries:
they only change in the transaction that writes the matching ledger row.
"""

from apps.progression.models.character import (
    CHARACTER_CLASS_CHOICES,
    SKILL_CHOICES,
    SKILL_VALUES,
    CategorySkill,
    Character,
    CharacterAttributes,
    SkillProgress,
)
from apps.progression.models.inventory import (
    ChestOpening,
    ChestOpeningItem,
    InventoryItem,
    ItemSource,
)
from apps.progression.models.ledger import RewardGrant, RewardKind, RewardSkillXp, RewardSource
from apps.progression.models.streaks import ReturnBonus, StreakKind, StreakRecord

__all__ = [
    "CHARACTER_CLASS_CHOICES",
    "SKILL_CHOICES",
    "SKILL_VALUES",
    "CategorySkill",
    "Character",
    "CharacterAttributes",
    "ChestOpening",
    "ChestOpeningItem",
    "InventoryItem",
    "ItemSource",
    "ReturnBonus",
    "RewardGrant",
    "RewardKind",
    "RewardSkillXp",
    "RewardSource",
    "SkillProgress",
    "StreakKind",
    "StreakRecord",
]
