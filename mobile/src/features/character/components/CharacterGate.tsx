import type { ReactNode } from 'react';

import { EmptyState, ErrorMessage, LoadingState } from '@/components/StatusViews';

import type { CharacterState } from '../characterSource';
import { useCharacter } from '../hooks';

type ReadyCharacter = Extract<CharacterState, { status: 'ready' }>;

/** Loading, error and "no hero yet" states shared by every screen under /character. */
export function CharacterGate({
  children,
}: {
  children: (character: ReadyCharacter) => ReactNode;
}) {
  const character = useCharacter();
  if (character.isLoading) return <LoadingState />;
  if (!character.data) {
    return <ErrorMessage error={character.error} onRetry={() => void character.refetch()} />;
  }
  if (character.data.status === 'none') {
    return <EmptyState title="No hero yet" message="Create your hero on the Hero tab." />;
  }
  return children(character.data);
}
