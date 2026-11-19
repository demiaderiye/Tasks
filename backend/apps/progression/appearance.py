"""Character appearance: one choice of bundled base art per layer, plus a shared hair color.

Stored as JSON on ``Character.appearance`` (one key per layer, never one column per
layer) and validated here against ``appearance_assets``, the manifest generated from the
same art the app bundles (mobile/scripts/generate-character-assets.mjs). Appearance is
cosmetic only: nothing here touches progression. Only base-set options are accepted:
outfit-set art is drawn by equipped items (items.py), so editing the appearance can never
put on, or unlock, equipment.

Compatibility rules come from the art (docs/architecture.md §10):
- the hair layers share one color (structural: ``hair_color`` is a single field);
- a dress replaces the top, and replaces the bottom unless it is a bodysuit.
"""

from collections.abc import Mapping
from typing import Any

from apps.progression.appearance_assets import (
    BODYSUIT_DRESSES,
    DEFAULT_APPEARANCE,
    HAIR_COLORS,
    LAYER_OPTIONS,
    REQUIRED_LAYERS,
)
from apps.progression.exceptions import InvalidAppearanceError

# Stored with every character. Version 1 was the Phase 3 placeholder portrait (feature ->
# option names); progression migration 0008 mapped it to these art layers.
APPEARANCE_VERSION = 2

HAIR_COLOR_FIELD = "hair_color"

Appearance = dict[str, str | None]


def default_appearance() -> Appearance:
    """The fallback look. A class's outfit is equipment worn over it, not part of it."""
    return dict(DEFAULT_APPEARANCE)


def validated_appearance(choices: Mapping[str, Any], base: Mapping[str, str | None]) -> Appearance:
    """``base`` with ``choices`` applied, after checking every choice against the art.

    Partial choices are fine (the rest comes from ``base``). Unknown layers or options,
    a missing required layer and incompatible combinations are rejected, never stored.
    """
    appearance = dict(base)
    errors: dict[str, str] = {}
    for field, value in choices.items():
        error = _choice_error(field, value)
        if error is None:
            appearance[field] = value
        else:
            errors[field] = error
    if not errors:
        errors = _conflicts(appearance)
    if errors:
        raise InvalidAppearanceError("Invalid appearance.", details=errors)
    return appearance


def _choice_error(field: str, value: object) -> str | None:
    match field, value:
        case (str() as name, _) if name == HAIR_COLOR_FIELD:
            return None if value in HAIR_COLORS else "Unknown hair color."
        case (str() as layer, _) if layer not in LAYER_OPTIONS:
            return "Unknown appearance layer."
        case (str() as layer, None):
            return "This layer cannot be empty." if layer in REQUIRED_LAYERS else None
        case _:
            return None if value in LAYER_OPTIONS[field] else f"Unknown {field} option."


def _conflicts(appearance: Mapping[str, str | None]) -> dict[str, str]:
    dress = appearance.get("dress")
    if dress is None:
        return {}
    conflicts: dict[str, str] = {}
    if appearance.get("top") is not None:
        conflicts["top"] = "A dress replaces the top: choose one."
    if dress not in BODYSUIT_DRESSES and appearance.get("bottom") is not None:
        conflicts["bottom"] = "This dress replaces the bottom: choose one."
    return conflicts
