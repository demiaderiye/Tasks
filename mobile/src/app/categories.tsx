import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ApiError, userFacingMessage } from '@/api/errors';
import type { Category } from '@/api/types';
import { Button } from '@/components/Button';
import { confirmAction } from '@/components/confirmAction';
import { EmptyState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import {
  borderWidths,
  CATEGORY_COLORS,
  CATEGORY_COLOR_NAMES,
  MIN_TOUCH_SIZE,
  fontSizes,
  fontWeights,
  radius,
  spacing,
  typography,
} from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { useCategories, useCategoryActions } from '@/features/categories/hooks';

interface Draft {
  id: string | null;
  name: string;
  color: string;
}

const SWATCH_SIZE = MIN_TOUCH_SIZE - 2 * spacing.xs;

const EMPTY_DRAFT: Draft = { id: null, name: '', color: CATEGORY_COLORS[0] };

export default function CategoriesScreen() {
  const styles = useStyles();
  const categories = useCategories().data ?? [];
  const actions = useCategoryActions();
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const saving = actions.create.isPending || actions.update.isPending;

  const save = () => {
    setError(null);
    const input = { name: draft.name.trim(), color: draft.color };
    if (!input.name) {
      setError('Enter a name.');
      return;
    }
    const callbacks = { onSuccess: () => setDraft(EMPTY_DRAFT), onError: showError };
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
              accessibilityLabel={`Color: ${CATEGORY_COLOR_NAMES[color]}`}
              // 40 dp swatches, 48 dp to the touch; the 8 dp gaps keep neighbors apart.
              hitSlop={spacing.xs}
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
          <Text style={[styles.name, styles.label]}>{category.name}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Edit ${category.name}`}
            style={styles.actionButton}
            onPress={() =>
              setDraft({ id: category.id, name: category.name, color: category.color })
            }
          >
            <Text style={styles.action}>Edit</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Delete ${category.name}`}
            style={styles.actionButton}
            onPress={() => void remove(category)}
          >
            <Text style={[styles.action, styles.danger]}>Delete</Text>
          </Pressable>
        </View>
      ))}
    </Screen>
  );
}

const useStyles = createThemedStyles((colors) => ({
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
  swatch: { width: SWATCH_SIZE, height: SWATCH_SIZE, borderRadius: radius.pill },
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
  actionButton: {
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  action: { color: colors.primary, fontWeight: fontWeights.semibold },
  danger: { color: colors.danger },
}));
