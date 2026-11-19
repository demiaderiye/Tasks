import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ApiError, userFacingMessage } from '@/api/errors';
import type { Category } from '@/api/types';
import { Button } from '@/components/Button';
import { ChoiceChips } from '@/components/ChoiceChips';
import { confirmAction } from '@/components/confirmAction';
import { EmptyState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import {
  borderWidths,
  CATEGORY_COLORS,
  colors,
  fontSizes,
  fontWeights,
  radius,
  spacing,
  typography,
} from '@/constants/theme';
import { useCategories, useCategoryActions } from '@/features/categories/hooks';
import { useCatalog, useCategorySkills, useSetCategorySkills } from '@/features/character/hooks';

interface Draft {
  id: string | null;
  name: string;
  color: string;
  /** RPG skills the category trains (owned by progression, not by the category). */
  skills: string[];
}

const EMPTY_DRAFT: Draft = { id: null, name: '', color: CATEGORY_COLORS[0], skills: [] };

export default function CategoriesScreen() {
  const categories = useCategories().data ?? [];
  const actions = useCategoryActions();
  const setSkills = useSetCategorySkills();
  const catalog = useCatalog().data;
  const skillsByCategory = new Map(
    (useCategorySkills().data ?? []).map((row) => [row.category, row.skills]),
  );
  const skillNames = new Map((catalog?.skills ?? []).map((skill) => [skill.key, skill.name]));
  const defaultSkill = catalog ? (skillNames.get(catalog.default_skill) ?? '') : '';
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const saving = actions.create.isPending || actions.update.isPending || setSkills.isPending;

  const save = () => {
    setError(null);
    const input = { name: draft.name.trim(), color: draft.color };
    if (!input.name) {
      setError('Enter a name.');
      return;
    }
    const callbacks = {
      onSuccess: (category: Category) => {
        setSkills.mutate({ category: category.id, skills: draft.skills }, { onError: showError });
        setDraft(EMPTY_DRAFT);
      },
      onError: showError,
    };
    if (draft.id) actions.update.mutate({ id: draft.id, ...input }, callbacks);
    else actions.create.mutate(input, callbacks);
  };

  const showError = (failure: unknown) => {
    const fieldErrors = failure instanceof ApiError ? failure.fieldErrors() : {};
    setError(fieldErrors.name ?? fieldErrors.color ?? userFacingMessage(failure));
  };

  const remove = async (category: Category) => {
    const confirmed = await confirmAction({
      title: `Delete "${category.name}"?`,
      message: 'Tasks in this category are kept and become uncategorized.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (confirmed) actions.remove.mutate(category.id, { onError: showError });
  };

  return (
    <Screen>
      <Text style={styles.hint}>Managing categories requires a connection.</Text>
      <View style={styles.editor}>
        <TextField
          label={draft.id ? 'Rename category' : 'New category'}
          value={draft.name}
          onChangeText={(name) => setDraft({ ...draft, name })}
          maxLength={50}
          error={error ?? undefined}
        />
        <View style={styles.swatches}>
          {CATEGORY_COLORS.map((color) => (
            <Pressable
              key={color}
              accessibilityRole="button"
              accessibilityLabel={`Color ${color}`}
              accessibilityState={{ selected: draft.color === color }}
              onPress={() => setDraft({ ...draft, color })}
              style={[
                styles.swatch,
                { backgroundColor: color },
                draft.color === color && styles.swatchSelected,
              ]}
            />
          ))}
        </View>
        {catalog ? (
          <ChoiceChips
            label={`Trains skills (none selected: guessed from the name, else ${defaultSkill})`}
            options={catalog.skills.map((skill) => ({ value: skill.key, label: skill.name }))}
            isSelected={(skill) => draft.skills.includes(skill)}
            onPress={(skill) =>
              setDraft({
                ...draft,
                skills: draft.skills.includes(skill)
                  ? draft.skills.filter((selected) => selected !== skill)
                  : [...draft.skills, skill],
              })
            }
          />
        ) : null}
        <Button label={draft.id ? 'Save' : 'Add category'} loading={saving} onPress={save} />
        {draft.id ? (
          <Button label="Cancel" variant="secondary" onPress={() => setDraft(EMPTY_DRAFT)} />
        ) : null}
      </View>

      <Text style={styles.section}>Your categories</Text>
      {categories.length === 0 ? (
        <EmptyState title="No categories yet" message="Try Work, Fitness, or Learning." />
      ) : null}
      {categories.map((category) => (
        <View key={category.id} style={styles.row}>
          <View style={[styles.dot, { backgroundColor: category.color }]} />
          <View style={styles.label}>
            <Text style={styles.name}>{category.name}</Text>
            {catalog ? (
              <Text style={styles.hint}>
                Trains:{' '}
                {(skillsByCategory.get(category.id) ?? [])
                  .map((skill) => skillNames.get(skill) ?? skill)
                  .join(', ') || `guessed from the name, else ${defaultSkill}`}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              setDraft({
                id: category.id,
                name: category.name,
                color: category.color,
                skills: skillsByCategory.get(category.id) ?? [],
              })
            }
          >
            <Text style={styles.action}>Edit</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => void remove(category)}>
            <Text style={[styles.action, styles.danger]}>Delete</Text>
          </Pressable>
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hint: { color: colors.textMuted },
  editor: {
    gap: spacing.md,
    backgroundColor: colors.surface,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
  },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  swatch: { width: 32, height: 32, borderRadius: radius.pill },
  swatchSelected: { borderWidth: borderWidths.thick, borderColor: colors.text },
  section: { ...typography.heading, color: colors.text, marginTop: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    padding: spacing.md,
    borderRadius: radius.md,
  },
  dot: { width: 14, height: 14, borderRadius: radius.pill },
  label: { flex: 1 },
  name: { color: colors.text, fontSize: fontSizes.lg },
  action: { color: colors.primary, fontWeight: fontWeights.semibold },
  danger: { color: colors.danger },
});
