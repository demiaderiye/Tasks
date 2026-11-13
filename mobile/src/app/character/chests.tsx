import { StyleSheet, Text, View } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import type { Catalog } from '@/api/types';
import { ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { colors, radius, spacing, typography } from '@/constants/theme';
import { CharacterGate } from '@/features/character/components/CharacterGate';
import { ChestCard } from '@/features/character/components/ChestCard';
import { ChestReveal } from '@/features/character/components/ChestReveal';
import { useCatalog, useChestHistory, useOpenChest } from '@/features/character/hooks';
import { chestAvailability, chestOddsViews, chestOpeningItems } from '@/features/character/items';

export default function ChestsScreen() {
  const catalog = useCatalog();
  if (catalog.isLoading) return <LoadingState />;
  if (!catalog.data) {
    return <ErrorMessage error={catalog.error} onRetry={() => void catalog.refetch()} />;
  }
  const catalogData = catalog.data;
  return (
    <CharacterGate>
      {({ sheet, fromCache }) => (
        <Chests catalog={catalogData} gold={sheet.gold} offline={fromCache} />
      )}
    </CharacterGate>
  );
}

function Chests({ catalog, gold, offline }: { catalog: Catalog; gold: number; offline: boolean }) {
  const { open, mutation } = useOpenChest();
  const history = useChestHistory();
  const opened = mutation.data?.opening;
  const openingChest = mutation.isPending ? mutation.variables.chest : null;

  return (
    <Screen>
      <Text style={styles.gold}>{gold} gold</Text>
      <Text style={styles.muted}>
        Chests cost earned gold only, never real money. Each item&apos;s chance is shown before you
        open a chest, and the server makes every roll.
      </Text>
      {mutation.error ? (
        <Text style={styles.error}>{userFacingMessage(mutation.error)}</Text>
      ) : null}
      {opened ? (
        <ChestReveal
          key={opened.id}
          chestName={chestName(catalog, opened.chest_key)}
          items={chestOpeningItems(opened, catalog)}
        />
      ) : null}
      {catalog.chests.map((chest) => (
        <ChestCard
          key={chest.key}
          chest={chest}
          odds={chestOddsViews(chest, catalog)}
          availability={chestAvailability(chest, gold, offline)}
          opening={openingChest === chest.key}
          onOpen={() => open(chest.key)}
        />
      ))}
      {history.data && history.data.results.length > 0 ? (
        <View style={styles.history}>
          <Text style={styles.section}>Recent openings</Text>
          {history.data.results.map((entry) => (
            <Text key={entry.id} style={styles.muted}>
              {new Date(entry.created_at).toLocaleDateString()} ·{' '}
              {chestName(catalog, entry.chest_key)} (−{entry.gold_cost} gold):{' '}
              {chestOpeningItems(entry, catalog)
                .map((item) => item.name)
                .join(', ')}
            </Text>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

function chestName(catalog: Catalog, key: string): string {
  return catalog.chests.find((chest) => chest.key === key)?.name ?? key;
}

const styles = StyleSheet.create({
  gold: { ...typography.title, color: colors.text },
  muted: { color: colors.textMuted },
  error: { color: colors.danger },
  section: { ...typography.heading, color: colors.text },
  history: {
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
  },
});
