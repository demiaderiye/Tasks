import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import type { Catalog, CharacterSheet } from '@/api/types';
import { Button } from '@/components/Button';
import { ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { colors } from '@/constants/theme';
import { AppearanceEditor } from '@/features/character/components/AppearanceEditor';
import { CharacterGate } from '@/features/character/components/CharacterGate';
import { useCatalog, useUpdateAppearance } from '@/features/character/hooks';

export default function AppearanceScreen() {
  const catalog = useCatalog();
  if (catalog.isLoading) return <LoadingState />;
  if (!catalog.data) {
    return <ErrorMessage error={catalog.error} onRetry={() => void catalog.refetch()} />;
  }
  const catalogData = catalog.data;
  return (
    <CharacterGate>
      {({ sheet, fromCache }) => (
        // Keyed so the draft resets whenever the server sheet changes.
        <AppearanceDraft
          key={sheet.updated_at}
          sheet={sheet}
          catalog={catalogData}
          offline={fromCache}
        />
      )}
    </CharacterGate>
  );
}

function AppearanceDraft({
  sheet,
  catalog,
  offline,
}: {
  sheet: CharacterSheet;
  catalog: Catalog;
  offline: boolean;
}) {
  const update = useUpdateAppearance();
  const [draft, setDraft] = useState(sheet.appearance);
  return (
    <Screen>
      <Text style={styles.muted}>
        Appearance is cosmetic only: it never changes attributes, skills or rewards.
      </Text>
      <AppearanceEditor
        catalog={catalog}
        classKey={sheet.character_class}
        value={draft}
        onChange={setDraft}
        disabled={update.isPending}
      />
      {update.error ? <Text style={styles.error}>{userFacingMessage(update.error)}</Text> : null}
      <Button
        label="Save appearance"
        loading={update.isPending}
        disabled={offline}
        onPress={() => update.mutate(draft, { onSuccess: () => router.back() })}
      />
      {offline ? <Text style={styles.muted}>Connect to save changes.</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.textMuted },
  error: { color: colors.danger },
});
