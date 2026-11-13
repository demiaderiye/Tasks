# Give characters created before Phase 3 the starting kit a new character of their
# (mapped) class receives, equipped. Idempotent: only characters without any inventory
# are touched. Item keys and slots are frozen here on purpose.

from django.db import migrations

STARTING_KITS = {
    "fighter": (("iron_sword", "main_hand"), ("wooden_shield", "off_hand")),
    "mage": (("apprentice_staff", "main_hand"),),
    "rogue": (("hunting_knife", "main_hand"), ("leather_leggings", "legs")),
}


def grant_starting_kits(apps, schema_editor):
    Character = apps.get_model("progression", "Character")
    InventoryItem = apps.get_model("progression", "InventoryItem")
    for character in Character.objects.filter(inventory__isnull=True):
        InventoryItem.objects.bulk_create(
            InventoryItem(
                character=character,
                item_key=item_key,
                quantity=1,
                stackable=False,
                equipped_slot=slot,
                source="starting_kit",
            )
            for item_key, slot in STARTING_KITS.get(character.character_class, ())
        )


def remove_starting_kits(apps, schema_editor):
    InventoryItem = apps.get_model("progression", "InventoryItem")
    InventoryItem.objects.filter(source="starting_kit").delete()


class Migration(migrations.Migration):
    dependencies = [
        ("progression", "0004_phase3_constraints"),
    ]

    operations = [migrations.RunPython(grant_starting_kits, remove_starting_kits)]
