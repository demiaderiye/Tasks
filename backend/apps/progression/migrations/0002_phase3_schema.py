# Phase 3, step 1 (schema): new tables and columns; old check constraints dropped so
# step 2 can rewrite the values they check. Steps are separate migrations because
# PostgreSQL cannot ALTER a table with row updates still pending in the transaction.

import apps.progression.appearance
import django.db.models.deletion
import uuid
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('progression', '0001_initial'),
        ('tasks', '0006_task_archived_at'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name='ChestOpening',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('chest_key', models.CharField(choices=[('wooden_chest', 'Wooden Chest'), ('iron_chest', 'Iron Chest'), ('golden_chest', 'Golden Chest')], max_length=32)),
                ('chest_version', models.PositiveSmallIntegerField()),
                ('gold_cost', models.PositiveIntegerField()),
                ('created_at', models.DateTimeField(auto_now_add=True)),
            ],
            options={
                'ordering': ('-created_at',),
            },
        ),
        migrations.CreateModel(
            name='ChestOpeningItem',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('item_key', models.CharField(choices=[('iron_sword', 'Iron Sword'), ('steel_axe', 'Steel Axe'), ('dragon_blade', 'Dragon Blade'), ('short_bow', 'Short Bow'), ('longbow', 'Longbow'), ('hunting_knife', 'Hunting Knife'), ('shadow_dagger', 'Shadow Dagger'), ('apprentice_staff', 'Apprentice Staff'), ('summoning_staff', 'Summoning Staff'), ('archmage_staff', 'Archmage Staff'), ('hand_wraps', 'Hand Wraps'), ('iron_knuckles', 'Iron Knuckles'), ('wooden_shield', 'Wooden Shield'), ('leather_cap', 'Leather Cap'), ('sage_hood', "Sage's Hood"), ('padded_tunic', 'Padded Tunic'), ('chainmail', 'Chainmail'), ('mystic_robe', 'Mystic Robe'), ('leather_leggings', 'Leather Leggings'), ('leather_boots', 'Leather Boots'), ('swift_boots', 'Swift Boots'), ('lucky_charm', 'Lucky Charm'), ('silver_ring', 'Silver Ring'), ('amulet_of_command', 'Amulet of Command'), ('minor_potion', 'Minor Potion'), ('iron_ore', 'Iron Ore'), ('ancient_rune', 'Ancient Rune'), ('golden_crown', 'Golden Crown')], max_length=64)),
                ('quantity', models.PositiveIntegerField(default=1)),
            ],
        ),
        migrations.CreateModel(
            name='InventoryItem',
            fields=[
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('item_key', models.CharField(choices=[('iron_sword', 'Iron Sword'), ('steel_axe', 'Steel Axe'), ('dragon_blade', 'Dragon Blade'), ('short_bow', 'Short Bow'), ('longbow', 'Longbow'), ('hunting_knife', 'Hunting Knife'), ('shadow_dagger', 'Shadow Dagger'), ('apprentice_staff', 'Apprentice Staff'), ('summoning_staff', 'Summoning Staff'), ('archmage_staff', 'Archmage Staff'), ('hand_wraps', 'Hand Wraps'), ('iron_knuckles', 'Iron Knuckles'), ('wooden_shield', 'Wooden Shield'), ('leather_cap', 'Leather Cap'), ('sage_hood', "Sage's Hood"), ('padded_tunic', 'Padded Tunic'), ('chainmail', 'Chainmail'), ('mystic_robe', 'Mystic Robe'), ('leather_leggings', 'Leather Leggings'), ('leather_boots', 'Leather Boots'), ('swift_boots', 'Swift Boots'), ('lucky_charm', 'Lucky Charm'), ('silver_ring', 'Silver Ring'), ('amulet_of_command', 'Amulet of Command'), ('minor_potion', 'Minor Potion'), ('iron_ore', 'Iron Ore'), ('ancient_rune', 'Ancient Rune'), ('golden_crown', 'Golden Crown')], max_length=64)),
                ('quantity', models.PositiveIntegerField(default=1)),
                ('stackable', models.BooleanField(default=False)),
                ('equipped_slot', models.CharField(blank=True, choices=[('main_hand', 'Main hand'), ('off_hand', 'Off hand'), ('head', 'Head'), ('chest', 'Chest'), ('legs', 'Legs'), ('feet', 'Feet'), ('accessory', 'Accessory')], default='', max_length=16)),
                ('source', models.CharField(choices=[('starting_kit', 'Starting Kit'), ('chest', 'Chest')], max_length=16)),
            ],
            options={
                'ordering': ('created_at',),
            },
        ),
        migrations.CreateModel(
            name='ReturnBonus',
            fields=[
                ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ('granted_at', models.DateTimeField()),
                ('expires_at', models.DateTimeField()),
                ('multiplier_numerator', models.PositiveSmallIntegerField()),
                ('multiplier_denominator', models.PositiveSmallIntegerField()),
                ('completions_total', models.PositiveSmallIntegerField()),
                ('completions_used', models.PositiveSmallIntegerField(default=0)),
                ('max_bonus_gold', models.PositiveIntegerField()),
                ('bonus_gold_awarded', models.PositiveIntegerField(default=0)),
            ],
            options={
                'ordering': ('-granted_at',),
            },
        ),
        migrations.CreateModel(
            name='StreakRecord',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('kind', models.CharField(choices=[('task', 'Task'), ('daily', 'Daily')], max_length=8)),
                ('longest', models.PositiveIntegerField(default=0)),
                ('longest_reached_on', models.DateField(blank=True, null=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
            ],
        ),
        migrations.RemoveConstraint(
            model_name='categoryskill',
            name='category_skill_valid',
        ),
        migrations.RemoveConstraint(
            model_name='character',
            name='character_class_valid',
        ),
        migrations.RemoveConstraint(
            model_name='rewardgrant',
            name='reward_one_per_completion_and_kind',
        ),
        migrations.RemoveConstraint(
            model_name='rewardgrant',
            name='reward_task_source_has_completion',
        ),
        migrations.RemoveConstraint(
            model_name='rewardgrant',
            name='reward_amount_sign_matches_kind',
        ),
        migrations.RemoveConstraint(
            model_name='rewardskillxp',
            name='reward_skill_valid',
        ),
        migrations.RemoveConstraint(
            model_name='skillprogress',
            name='skill_progress_valid',
        ),
        migrations.AddField(
            model_name='character',
            name='appearance',
            field=models.JSONField(default=apps.progression.appearance.default_appearance),
        ),
        migrations.AddField(
            model_name='character',
            name='appearance_version',
            field=models.PositiveSmallIntegerField(default=1),
        ),
        migrations.AddField(
            model_name='characterattributes',
            name='charisma',
            field=models.PositiveSmallIntegerField(default=1),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name='characterattributes',
            name='wisdom',
            field=models.PositiveSmallIntegerField(default=1),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name='rewardgrant',
            name='bonus_gold',
            field=models.BigIntegerField(default=0),
        ),
        migrations.AddField(
            model_name='rewardgrant',
            name='source_key',
            field=models.CharField(blank=True, default='', max_length=120),
        ),
        migrations.AlterField(
            model_name='categoryskill',
            name='skill',
            field=models.CharField(choices=[('acrobatics', 'Acrobatics'), ('animal_handling', 'Animal Handling'), ('arcana', 'Arcana'), ('deception', 'Deception'), ('history', 'History'), ('insight', 'Insight'), ('intimidation', 'Intimidation'), ('investigation', 'Investigation'), ('medicine', 'Medicine'), ('perception', 'Perception'), ('performance', 'Performance'), ('persuasion', 'Persuasion'), ('sleight_of_hand', 'Sleight of Hand'), ('stealth', 'Stealth'), ('survival', 'Survival'), ('discipline', 'Discipline'), ('productivity', 'Productivity')], max_length=32),
        ),
        migrations.AlterField(
            model_name='character',
            name='character_class',
            field=models.CharField(choices=[('fighter', 'Fighter'), ('ranger', 'Ranger'), ('rogue', 'Rogue'), ('mage', 'Mage'), ('summoner', 'Summoner'), ('monk', 'Monk')], max_length=20),
        ),
        migrations.AlterField(
            model_name='rewardgrant',
            name='kind',
            field=models.CharField(choices=[('grant', 'Grant'), ('reversal', 'Reversal'), ('spend', 'Spend')], max_length=16),
        ),
        migrations.AlterField(
            model_name='rewardgrant',
            name='source_type',
            field=models.CharField(choices=[('task_completion', 'Task Completion'), ('streak_milestone', 'Streak Milestone'), ('chest_opening', 'Chest Opening')], max_length=32),
        ),
        migrations.AlterField(
            model_name='rewardskillxp',
            name='skill',
            field=models.CharField(choices=[('acrobatics', 'Acrobatics'), ('animal_handling', 'Animal Handling'), ('arcana', 'Arcana'), ('deception', 'Deception'), ('history', 'History'), ('insight', 'Insight'), ('intimidation', 'Intimidation'), ('investigation', 'Investigation'), ('medicine', 'Medicine'), ('perception', 'Perception'), ('performance', 'Performance'), ('persuasion', 'Persuasion'), ('sleight_of_hand', 'Sleight of Hand'), ('stealth', 'Stealth'), ('survival', 'Survival'), ('discipline', 'Discipline'), ('productivity', 'Productivity')], max_length=32),
        ),
        migrations.AlterField(
            model_name='skillprogress',
            name='skill',
            field=models.CharField(choices=[('acrobatics', 'Acrobatics'), ('animal_handling', 'Animal Handling'), ('arcana', 'Arcana'), ('deception', 'Deception'), ('history', 'History'), ('insight', 'Insight'), ('intimidation', 'Intimidation'), ('investigation', 'Investigation'), ('medicine', 'Medicine'), ('perception', 'Perception'), ('performance', 'Performance'), ('persuasion', 'Persuasion'), ('sleight_of_hand', 'Sleight of Hand'), ('stealth', 'Stealth'), ('survival', 'Survival'), ('discipline', 'Discipline'), ('productivity', 'Productivity')], max_length=32),
        ),
    ]
