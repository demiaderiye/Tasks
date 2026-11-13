import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Catalog } from '@/api/types';
import { Button } from '@/components/Button';
import { TextField } from '@/components/TextField';
import { CHARACTER_NAME_MAX_LENGTH } from '@/constants/progression';
import { colors, radius, spacing, typography } from '@/constants/theme';

import type { CharacterCreationInput } from '../hooks';
import { validateCharacterName } from '../progression';
import { AttributeList } from './AttributeList';

interface CharacterCreationFormProps {
  catalog: Catalog;
  submitting: boolean;
  /** Error from the server (e.g. validation or offline), already user-facing. */
  serverError?: string;
  onSubmit: (input: CharacterCreationInput) => void;
}

export function CharacterCreationForm({
  catalog,
  submitting,
  serverError,
  onSubmit,
}: CharacterCreationFormProps) {
  const [name, setName] = useState('');
  const [classKey, setClassKey] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const selected = catalog.classes.find((definition) => definition.key === classKey);
  const nameError = submitted ? validateCharacterName(name) : undefined;

  const submit = () => {
    setSubmitted(true);
    if (validateCharacterName(name) !== undefined || !selected) return;
    onSubmit({ name: name.trim(), character_class: selected.key });
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Create your hero</Text>
      <Text style={styles.muted}>
        From now on, completing tasks earns your hero XP, gold and skill XP. Tasks completed before
        your hero exists are not counted.
      </Text>
      <TextField
        label="Name"
        value={name}
        onChangeText={setName}
        maxLength={CHARACTER_NAME_MAX_LENGTH}
        error={nameError}
      />

      <Text style={styles.label}>Class</Text>
      <View accessibilityRole="radiogroup" style={styles.classes}>
        {catalog.classes.map((definition) => {
          const checked = definition.key === classKey;
          return (
            <Pressable
              key={definition.key}
              accessibilityRole="radio"
              accessibilityLabel={definition.name}
              accessibilityState={{ checked }}
              onPress={() => setClassKey(definition.key)}
              style={[styles.classCard, checked && styles.classSelected]}
            >
              <Text style={styles.className}>{definition.name}</Text>
              <Text style={styles.muted}>{definition.description}</Text>
            </Pressable>
          );
        })}
      </View>
      {submitted && !selected ? <Text style={styles.error}>Choose a class.</Text> : null}

      {selected ? (
        <>
          <Text style={styles.label}>Starting attributes</Text>
          <AttributeList values={selected.starting_attributes} definitions={catalog.attributes} />
        </>
      ) : null}

      {serverError ? <Text style={styles.error}>{serverError}</Text> : null}
      <Button label="Create hero" loading={submitting} onPress={submit} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.md },
  title: { ...typography.title, color: colors.text },
  label: { color: colors.text, fontWeight: '600' },
  muted: { color: colors.textMuted },
  error: { color: colors.danger },
  classes: { gap: spacing.sm },
  classCard: {
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  classSelected: { borderColor: colors.primary, backgroundColor: colors.chip },
  className: { ...typography.heading, color: colors.text },
});
