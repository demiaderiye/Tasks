import { router } from 'expo-router';
import { RefreshControl } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import { ErrorMessage, LoadingState } from '@/components/StatusViews';
import { Screen } from '@/components/Screen';
import {
  CharacterDashboard,
  type CharacterLink,
} from '@/features/character/components/CharacterDashboard';
import { CharacterCreationForm } from '@/features/character/components/CharacterCreationForm';
import {
  useCatalog,
  useCharacter,
  useCreateCharacter,
  useStreaks,
} from '@/features/character/hooks';

const LINK_ROUTES = {
  allocate: '/character/allocate',
  rewards: '/character/rewards',
  skills: '/character/skills',
  inventory: '/character/inventory',
  chests: '/character/chests',
  appearance: '/character/appearance',
} as const satisfies Record<CharacterLink, string>;

export default function CharacterScreen() {
  const character = useCharacter();
  const catalog = useCatalog();
  const create = useCreateCharacter();
  const ready = character.data?.status === 'ready';
  const streaks = useStreaks(ready);

  if (character.isLoading) return <LoadingState />;
  if (!character.data) {
    return <ErrorMessage error={character.error} onRetry={() => void character.refetch()} />;
  }

  const refresh = (
    <RefreshControl
      refreshing={character.isRefetching}
      onRefresh={() => {
        void character.refetch();
        void streaks.refetch();
      }}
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
  return (
    <Screen refreshControl={refresh}>
      <CharacterDashboard
        sheet={sheet}
        catalog={catalog.data}
        dailyStreak={streaks.data?.data.daily}
        fetchedAt={fetchedAt}
        fromCache={fromCache}
        onOpen={(link) => router.push(LINK_ROUTES[link])}
      />
    </Screen>
  );
}
