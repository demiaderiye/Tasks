import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import type { CharacterSheet } from '@/api/types';
import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { colors, spacing } from '@/constants/theme';
import { sameAppearance, sanitizeAppearance } from '@/features/character/appearance';
import { CharacterCustomizer } from '@/features/character/components/CharacterCustomizer';
import { CharacterGate } from '@/features/character/components/CharacterGate';
import { useEquippedLooks, useUpdateAppearance } from '@/features/character/hooks';

export default function AppearanceScreen() {
  return (
    <CharacterGate>
      {({ sheet, fromCache }) => (
        // Keyed so the draft restarts from whatever the server last confirmed.
        <AppearanceDraft key={sheet.updated_at} sheet={sheet} offline={fromCache} />
      )}
    </CharacterGate>
  );
}

function AppearanceDraft({ sheet, offline }: { sheet: CharacterSheet; offline: boolean }) {
  const update = useUpdateAppearance();
  const itemLooks = useEquippedLooks();
  const [saved] = useState(() => sanitizeAppearance(sheet.appearance));
  const [draft, setDraft] = useState(saved);
  const changed = !sameAppearance(draft, saved);

  return (
    <Screen>
      <Text style={styles.muted}>
        Appearance is cosmetic only: it never changes attributes, skills, rewards or equipment.
      </Text>
      <CharacterCustomizer
        value={draft}
        onChange={setDraft}
        itemLooks={itemLooks}
        disabled={update.isPending}
      />
      {update.error ? <Text style={styles.error}>{userFacingMessage(update.error)}</Text> : null}
      <Button
        label="Save appearance"
        loading={update.isPending}
        disabled={offline || !changed}
        onPress={() => update.mutate(draft, { onSuccess: () => router.back() })}
      />
      {offline ? <Text style={styles.muted}>Connect to save changes.</Text> : null}
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button
            label="Undo changes"
            variant="secondary"
            disabled={!changed || update.isPending}
            onPress={() => setDraft(saved)}
          />
        </View>
        <View style={styles.flex}>
          <Button label="Cancel" variant="secondary" onPress={() => router.back()} />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.textMuted },
  error: { color: colors.danger },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
});
