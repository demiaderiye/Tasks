# Phase 3, step 3: constraints over the migrated values.

import apps.progression.catalog
import django.db.models.deletion
import uuid
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('progression', '0003_phase3_data'),
    ]

    operations = [
        migrations.AddConstraint(
            model_name='categoryskill',
            constraint=models.CheckConstraint(condition=models.Q(('skill__in', ['acrobatics', 'animal_handling', 'arcana', 'deception', 'history', 'insight', 'intimidation', 'investigation', 'medicine', 'perception', 'performance', 'persuasion', 'sleight_of_hand', 'stealth', 'survival', 'discipline', 'productivity'])), name='category_skill_valid'),
        ),
        migrations.AddConstraint(
            model_name='character',
            constraint=models.CheckConstraint(condition=models.Q(('character_class__in', ['fighter', 'ranger', 'rogue', 'mage', 'summoner', 'monk'])), name='character_class_valid'),
        ),
        migrations.AddConstraint(
            model_name='characterattributes',
            constraint=models.CheckConstraint(condition=models.Q(('wisdom__gte', 1)), name='character_wisdom_positive'),
        ),
        migrations.AddConstraint(
            model_name='characterattributes',
            constraint=models.CheckConstraint(condition=models.Q(('charisma__gte', 1)), name='character_charisma_positive'),
        ),
        migrations.AddConstraint(
            model_name='rewardskillxp',
            constraint=models.CheckConstraint(condition=models.Q(('skill__in', ['acrobatics', 'animal_handling', 'arcana', 'deception', 'history', 'insight', 'intimidation', 'investigation', 'medicine', 'perception', 'performance', 'persuasion', 'sleight_of_hand', 'stealth', 'survival', 'discipline', 'productivity'])), name='reward_skill_valid'),
        ),
        migrations.AddConstraint(
            model_name='skillprogress',
            constraint=models.CheckConstraint(condition=models.Q(('skill__in', ['acrobatics', 'animal_handling', 'arcana', 'deception', 'history', 'insight', 'intimidation', 'investigation', 'medicine', 'perception', 'performance', 'persuasion', 'sleight_of_hand', 'stealth', 'survival', 'discipline', 'productivity'])), name='skill_progress_valid'),
        ),
        migrations.AddField(
            model_name='chestopening',
            name='character',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='chest_openings', to='progression.character'),
        ),
        migrations.AddField(
            model_name='rewardgrant',
            name='chest_opening',
            field=models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.RESTRICT, related_name='ledger_entry', to='progression.chestopening'),
        ),
        migrations.AddField(
            model_name='chestopeningitem',
            name='opening',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='items', to='progression.chestopening'),
        ),
        migrations.AddField(
            model_name='inventoryitem',
            name='character',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='inventory', to='progression.character'),
        ),
        migrations.AddField(
            model_name='returnbonus',
            name='character',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='return_bonuses', to='progression.character'),
        ),
        migrations.AddField(
            model_name='returnbonus',
            name='triggered_by',
            field=models.OneToOneField(on_delete=django.db.models.deletion.RESTRICT, related_name='return_bonus', to='tasks.taskcompletion'),
        ),
        migrations.AddField(
            model_name='rewardgrant',
            name='return_bonus',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.RESTRICT, related_name='ledger_entries', to='progression.returnbonus'),
        ),
        migrations.AddConstraint(
            model_name='rewardgrant',
            constraint=models.UniqueConstraint(condition=models.Q(('task_completion__isnull', False)), fields=('task_completion', 'source_type', 'source_key', 'kind'), name='reward_one_per_completion_source_and_kind'),
        ),
        migrations.AddConstraint(
            model_name='rewardgrant',
            constraint=models.CheckConstraint(condition=models.Q(models.Q(('source_type', 'task_completion'), _negated=True), models.Q(('source_key', ''), ('task_completion__isnull', False)), _connector='OR'), name='reward_task_source_has_completion'),
        ),
        migrations.AddConstraint(
            model_name='rewardgrant',
            constraint=models.CheckConstraint(condition=models.Q(models.Q(('source_type', 'streak_milestone'), _negated=True), models.Q(('task_completion__isnull', False), models.Q(('source_key', ''), _negated=True)), _connector='OR'), name='reward_milestone_has_identity'),
        ),
        migrations.AddConstraint(
            model_name='rewardgrant',
            constraint=models.CheckConstraint(condition=models.Q(models.Q(('source_type', 'chest_opening'), _negated=True), models.Q(('chest_opening__isnull', False), ('kind', 'spend')), _connector='OR'), name='reward_chest_source_is_spend'),
        ),
        migrations.AddConstraint(
            model_name='rewardgrant',
            constraint=models.CheckConstraint(condition=models.Q(('bonus_gold', 0), ('return_bonus__isnull', False), _connector='OR'), name='reward_bonus_gold_has_bonus'),
        ),
        migrations.AddConstraint(
            model_name='rewardgrant',
            constraint=models.CheckConstraint(condition=models.Q(models.Q(('character_xp__gte', 0), ('gold__gte', 0), ('kind', 'grant'), ('reverses__isnull', True)), models.Q(('attribute_points_awarded', 0), ('character_xp__lte', 0), ('gold__lte', 0), ('kind', 'reversal'), ('reverses__isnull', False)), models.Q(('attribute_points_awarded', 0), ('character_xp', 0), ('gold__lt', 0), ('kind', 'spend'), ('reverses__isnull', True)), _connector='OR'), name='reward_amount_sign_matches_kind'),
        ),
        migrations.AddField(
            model_name='streakrecord',
            name='character',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='streaks', to='progression.character'),
        ),
        migrations.AddField(
            model_name='streakrecord',
            name='task',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name='streak_records', to='tasks.task'),
        ),
        migrations.AddIndex(
            model_name='chestopening',
            index=models.Index(fields=['character', '-created_at'], name='chest_character_idx'),
        ),
        migrations.AddConstraint(
            model_name='chestopeningitem',
            constraint=models.CheckConstraint(condition=models.Q(('quantity__gte', 1)), name='chest_item_quantity_positive'),
        ),
        migrations.AddConstraint(
            model_name='inventoryitem',
            constraint=models.CheckConstraint(condition=models.Q(('quantity__gte', 1)), name='inventory_quantity_positive'),
        ),
        migrations.AddConstraint(
            model_name='inventoryitem',
            constraint=models.CheckConstraint(condition=models.Q(('stackable', True), ('quantity', 1), _connector='OR'), name='inventory_equipment_is_single'),
        ),
        migrations.AddConstraint(
            model_name='inventoryitem',
            constraint=models.CheckConstraint(condition=models.Q(('equipped_slot', ''), ('stackable', False), _connector='OR'), name='inventory_stacks_not_equipped'),
        ),
        migrations.AddConstraint(
            model_name='inventoryitem',
            constraint=models.UniqueConstraint(condition=models.Q(('stackable', True)), fields=('character', 'item_key'), name='inventory_one_stack_per_item'),
        ),
        migrations.AddConstraint(
            model_name='inventoryitem',
            constraint=models.UniqueConstraint(condition=models.Q(('equipped_slot', ''), _negated=True), fields=('character', 'equipped_slot'), name='inventory_one_item_per_slot'),
        ),
        migrations.AddConstraint(
            model_name='returnbonus',
            constraint=models.CheckConstraint(condition=models.Q(('completions_used__lte', models.F('completions_total'))), name='return_bonus_uses_bounded'),
        ),
        migrations.AddConstraint(
            model_name='returnbonus',
            constraint=models.CheckConstraint(condition=models.Q(('bonus_gold_awarded__lte', models.F('max_bonus_gold'))), name='return_bonus_gold_capped'),
        ),
        migrations.AddConstraint(
            model_name='returnbonus',
            constraint=models.CheckConstraint(condition=models.Q(('expires_at__gt', models.F('granted_at'))), name='return_bonus_expires_later'),
        ),
        migrations.AddConstraint(
            model_name='streakrecord',
            constraint=models.UniqueConstraint(fields=('character', 'kind', 'task'), name='streak_record_unique', nulls_distinct=False),
        ),
        migrations.AddConstraint(
            model_name='streakrecord',
            constraint=models.CheckConstraint(condition=models.Q(models.Q(('kind', 'task'), ('task__isnull', False)), models.Q(('kind', 'daily'), ('task__isnull', True)), _connector='OR'), name='streak_record_task_matches_kind'),
        ),
    ]
