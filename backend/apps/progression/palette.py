"""Presentation colors for catalog content (portrait layers, class themes, rarities).

Colors are render hints the API sends to clients, not game rules. Keeping every hex value
here keeps the content modules (catalog.py, classes.py, items.py) free of literals and
lets a restyle touch one file. Clients render whatever the catalog sends, so changing a
value here needs no app release.
"""

from enum import StrEnum


class SkinTone(StrEnum):
    PORCELAIN = "#F6D7C3"
    SAND = "#E8B998"
    HONEY = "#C98E5E"
    BRONZE = "#A26B44"
    UMBER = "#7A4B2E"
    EBONY = "#4E2F1D"


class HairColor(StrEnum):
    BLACK = "#1F1A17"
    BROWN = "#5A3825"
    AUBURN = "#8E3B22"
    BLONDE = "#D9B45A"
    SILVER = "#BFC4CC"
    AZURE = "#3A7BD5"


class EyeColor(StrEnum):
    BROWN = "#5B3A1E"
    HAZEL = "#8A6E3B"
    GREEN = "#3E8E5A"
    BLUE = "#3C6FB4"
    GRAY = "#7D8794"
    VIOLET = "#7A4FB5"


class OutfitColor(StrEnum):
    TUNIC = "#4F7A3A"
    ROBE = "#3D3F8F"
    LEATHER = "#7A5230"
    PLATE = "#8A929C"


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
