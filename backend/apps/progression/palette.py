"""Presentation colors for catalog content (class themes, rarities).

Colors are render hints the API sends to clients, not game rules. Keeping every hex value
here keeps the content modules (catalog.py, classes.py, items.py) free of literals and
lets a restyle touch one file. Clients render whatever the catalog sends, so changing a
value here needs no app release.
"""

from enum import StrEnum


class ClassTheme(StrEnum):
    FIGHTER = "#B4472F"
    RANGER = "#3F7D3A"
    ROGUE = "#3D3F4F"
    MAGE = "#3D4FB4"
    SUMMONER = "#7A3DB4"
    MONK = "#C98A1E"


class RarityColor(StrEnum):
    COMMON = "#8A919E"
    UNCOMMON = "#2E9E5B"
    RARE = "#2F6FD6"
    EPIC = "#8A3FD1"
    LEGENDARY = "#D98A0B"
