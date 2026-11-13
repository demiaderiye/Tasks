import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import type { CharacterSheet } from '@/api/types';
import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { colors, typography } from '@/constants/theme';
import { AttributeList } from '@/features/character/components/AttributeList';
import { CharacterGate } from '@/features/character/components/CharacterGate';
import { useAllocateAttributes, useCatalog } from '@/features/character/hooks';
import {
  EMPTY_ALLOCATION,
  adjustAllocation,
  allocatedPoints,
  canIncrease,
  toAllocationRequest,
  type AllocationLimits,
} from '@/features/character/progression';

export default function AllocateScreen() {
  return (
    <CharacterGate>
      {/* Keyed so the preview resets whenever the server sheet changes. */}
      {({ sheet }) => <AllocationEditor key={sheet.updated_at} sheet={sheet} />}
    </CharacterGate>
  );
}

function AllocationEditor({ sheet }: { sheet: CharacterSheet }) {
  const allocate = useAllocateAttributes();
  const attributeDefinitions = useCatalog().data?.attributes ?? [];
  const [draft, setDraft] = useState(EMPTY_ALLOCATION);
  const limits: AllocationLimits = {
    availablePoints: sheet.unspent_attribute_points,
    current: sheet.attributes,
    maxAttributeValue: sheet.max_attribute_value,
  };
  const remaining = sheet.unspent_attribute_points - allocatedPoints(draft);

  const confirm = () =>
    allocate.mutate(toAllocationRequest(draft), { onSuccess: () => router.back() });

  return (
    <Screen>
      <Text style={styles.heading}>{remaining} point(s) left to allocate</Text>
      <Text style={styles.muted}>Allocation is permanent. Preview your changes, then confirm.</Text>
      <AttributeList
        values={sheet.attributes}
        definitions={attributeDefinitions}
        preview={draft}
        canIncrease={(attribute) => canIncrease(draft, attribute, limits)}
        onAdjust={(attribute, delta) =>
          setDraft((current) => adjustAllocation(current, attribute, delta, limits))
        }
      />
      {allocate.error ? (
        <Text style={styles.error}>{userFacingMessage(allocate.error)}</Text>
      ) : null}
      <Button
        label="Confirm allocation"
        loading={allocate.isPending}
        disabled={allocatedPoints(draft) === 0}
        onPress={confirm}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { ...typography.heading, color: colors.text },
  muted: { color: colors.textMuted },
  error: { color: colors.danger },
});
