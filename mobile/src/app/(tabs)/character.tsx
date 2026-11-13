import { router } from 'expo-router';
import { RefreshControl } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import { ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import { CharacterCreationForm } from '@/features/character/components/CharacterCreationForm';
import { CharacterDashboard } from '@/features/character/components/CharacterDashboard';
import { useCatalog, useCharacter, useCreateCharacter } from '@/features/character/hooks';

export default function CharacterScreen() {
  const character = useCharacter();
  const catalog = useCatalog();
  const create = useCreateCharacter();

  if (character.isLoading) return <LoadingState />;
  if (!character.data) {
    return <ErrorMessage error={character.error} onRetry={() => void character.refetch()} />;
  }

  const refresh = (
    <RefreshControl
      refreshing={character.isRefetching}
      onRefresh={() => void character.refetch()}
    />
  );

  if (character.data.status === 'none') {
    // Creating a character needs the server (classes, validation, the new ID).
    if (catalog.isLoading) return <LoadingState />;
    if (!catalog.data) {
      return <ErrorMessage error={catalog.error} onRetry={() => void catalog.refetch()} />;
    }
    return (
      <Screen refreshControl={refresh}>
        <CharacterCreationForm
          catalog={catalog.data}
          submitting={create.isPending}
          serverError={create.error ? userFacingMessage(create.error) : undefined}
          onSubmit={(input) => create.mutate(input)}
        />
      </Screen>
    );
  }

  const { sheet, fetchedAt, fromCache } = character.data;
  const className =
    catalog.data?.classes.find((definition) => definition.key === sheet.character_class)?.name ??
    sheet.character_class;
  return (
    <Screen refreshControl={refresh}>
      <CharacterDashboard
        sheet={sheet}
        className={className}
        attributeDefinitions={catalog.data?.attributes ?? []}
        fetchedAt={fetchedAt}
        fromCache={fromCache}
        onAllocate={() => router.push('/character/allocate')}
        onOpenRewards={() => router.push('/character/rewards')}
      />
    </Screen>
  );
}
