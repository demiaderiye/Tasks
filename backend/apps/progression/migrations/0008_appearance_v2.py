"""Map placeholder-portrait appearances (version 1) onto the bundled chibi art (version 2).

Version 1 stored named features (skin_tone, hairstyle, ...) drawn as placeholder shapes;
version 2 stores one art option per layer plus a shared hair color. Every mapping below
is frozen here (later changes to the art or class outfits must not change history) and
was chosen by comparing colors and shapes with the art:
- skin tone and eye color: the nearest body / pupil color in the pack;
- hair color: the nearest of the pack's eight hair colors (azure has no blue counterpart
  and becomes the default dark brown);
- hairstyle: the closest front hair plus back hair or extras where needed (mohawk has no
  counterpart: the spiky style is used; bald has no hair);
- outfit: "class" takes the class's starting outfit, the others the closest garments;
- build and accessory have no counterpart in the art and are dropped.
Progression is untouched. The reverse step restores the version 1 defaults (the
original choices cannot be recovered from the art layers).
"""

from typing import Any

from django.apps.registry import Apps
from django.db import migrations, models
from django.db.backends.base.schema import BaseDatabaseSchemaEditor

BASE = {
    "hair_color": "dark_brown",
    "hair_back": None,
    "body": "16",
    "pupils": "3",
    "eyelashes": "3",
    "eyebrows": "3",
    "beard": None,
    "mouth": "1",
    "shoes": "2",
    "dress": None,
    "bottom": "1",
    "top": "12",
    "gloves": None,
    "hair_bonus": None,
    "hair": "1",
    "bangs": None,
}
SKIN = {"porcelain": "17", "sand": "16", "honey": "14", "bronze": "12", "umber": "13", "ebony": "8"}
HAIR_COLOR = {
    "black": "black",
    "brown": "dark_brown",
    "auburn": "red",
    "blonde": "blonde",
    "silver": "gray",
    "azure": "dark_brown",
}
HAIRSTYLE: dict[str, dict[str, str | None]] = {
    "short": {"hair": "1", "hair_back": None, "hair_bonus": None},
    "long": {"hair": "1", "hair_back": "11", "hair_bonus": None},
    "curly": {"hair": "7", "hair_back": None, "hair_bonus": None},
    "ponytail": {"hair": "1", "hair_back": None, "hair_bonus": "2"},
    "mohawk": {"hair": "7", "hair_back": None, "hair_bonus": None},
    "bald": {"hair": None, "hair_back": None, "hair_bonus": None},
}
EYES = {"brown": "3", "hazel": "2", "green": "5", "blue": "4", "gray": "1", "violet": "11"}


def _outfit(
    top: str | None, bottom: str | None, dress: str | None, gloves: str | None, shoes: str | None
) -> dict[str, str | None]:
    return {"top": top, "bottom": bottom, "dress": dress, "gloves": gloves, "shoes": shoes}


CLASS_OUTFITS = {
    "fighter": _outfit("7", "8", None, "2", "3"),
    "ranger": _outfit("10", "3", None, "5", "3"),
    "rogue": _outfit("6", "8", None, "4", "2"),
    "mage": _outfit(None, None, "5", None, "1"),
    "summoner": _outfit(None, None, "1", None, "4"),
    "monk": _outfit("3", "4", None, "3", "4"),
}
OUTFITS = {
    "tunic": _outfit("10", "3", None, None, "3"),
    "robe": _outfit(None, None, "7", None, "1"),
    "leather": _outfit("7", "8", None, None, "3"),
    "plate": _outfit("6", "4", None, None, "2"),
}
V1_DEFAULT = {
    "build": "slim",
    "skin_tone": "sand",
    "hairstyle": "short",
    "hair_color": "brown",
    "eye_color": "brown",
    "outfit": "class",
    "accessory": "none",
}


def to_version_2(old: dict[str, Any], character_class: str) -> dict[str, str | None]:
    old = {**V1_DEFAULT, **old}
    appearance: dict[str, str | None] = dict(BASE)
    appearance["body"] = SKIN.get(old["skin_tone"], BASE["body"])
    appearance["hair_color"] = HAIR_COLOR.get(old["hair_color"], BASE["hair_color"])
    appearance.update(HAIRSTYLE.get(old["hairstyle"], HAIRSTYLE["short"]))
    appearance["pupils"] = EYES.get(old["eye_color"], BASE["pupils"])
    outfit = OUTFITS.get(old["outfit"]) or CLASS_OUTFITS[character_class]
    appearance.update(outfit)
    return appearance


def forwards(apps: Apps, schema_editor: BaseDatabaseSchemaEditor) -> None:
    character_model = apps.get_model("progression", "Character")
    for character in character_model.objects.filter(appearance_version=1):
        character.appearance = to_version_2(character.appearance, character.character_class)
        character.appearance_version = 2
        character.save(update_fields=["appearance", "appearance_version"])


def backwards(apps: Apps, schema_editor: BaseDatabaseSchemaEditor) -> None:
    character_model = apps.get_model("progression", "Character")
    character_model.objects.filter(appearance_version=2).update(
        appearance=V1_DEFAULT, appearance_version=1
    )


class Migration(migrations.Migration):
    dependencies = [("progression", "0007_retired_skill_constraints")]

    operations = [
        migrations.AlterField(
            model_name="character",
            name="appearance_version",
            field=models.PositiveSmallIntegerField(default=2),
        ),
        migrations.RunPython(forwards, backwards),
    ]
