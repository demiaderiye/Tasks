import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';

import { apiRequest } from '@/api/client';
import { ApiError } from '@/api/errors';
import type {
  AttributeValues,
  Catalog,
  CategorySkills,
  CharacterSheet,
  Paginated,
  RewardHistoryEntry,
  Uuid,
} from '@/api/types';
import { queryKeys } from '@/features/tasks/queryKeys';

import {
  loadCharacter,
  sqliteCharacterCache,
  storeServerSheet,
  type CharacterState,
} from './characterSource';

/** The active character, or `{status: 'none'}`; served from cache when offline. */
export function useCharacter() {
  const db = useSQLiteContext();
  return useQuery({
    queryKey: queryKeys.character(),
    queryFn: () =>
      loadCharacter({
        fetchSheet: () => apiRequest<CharacterSheet>('/characters/me/'),
        cache: sqliteCharacterCache(db),
      }),
  });
}

/** Classes, attributes and skills. Static per server release, so fetched once. */
export function useCatalog() {
  return useQuery({
    queryKey: queryKeys.catalog(),
    queryFn: () => apiRequest<Catalog>('/characters/catalog/'),
    staleTime: Infinity,
  });
}

/** Skill key -> display name, for formatting rewards. */
export function useSkillNames(): Map<string, string> {
  const skills = useCatalog().data?.skills ?? [];
  return new Map(skills.map((skill) => [skill.key, skill.name]));
}

function useStoreSheet() {
  const db = useSQLiteContext();
  const queryClient = useQueryClient();
  return async (sheet: CharacterSheet) => {
    const state = await storeServerSheet(sqliteCharacterCache(db), sheet);
    queryClient.setQueryData<CharacterState>(queryKeys.character(), state);
  };
}

export interface CharacterCreationInput {
  name: string;
  character_class: string;
}

/** Online-only. One client ID per form makes a retried request return the same hero. */
export function useCreateCharacter() {
  const [clientId] = useState(randomUUID);
  const storeSheet = useStoreSheet();
  return useMutation({
    mutationFn: (input: CharacterCreationInput) =>
      apiRequest<CharacterSheet>('/characters/', {
        method: 'POST',
        body: { id: clientId, ...input },
      }),
    onSuccess: storeSheet,
  });
}

/** Online-only; the server validates points, caps and concurrent spending. */
export function useAllocateAttributes() {
  const storeSheet = useStoreSheet();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (allocation: Partial<AttributeValues>) =>
      apiRequest<CharacterSheet>('/characters/me/allocate-attributes/', {
        method: 'POST',
        body: allocation,
      }),
    onSuccess: storeSheet,
    onError: async (error) => {
      // Points changed elsewhere (another device, a reward reversal): show the truth.
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.character() });
      }
    },
  });
}

/** Reward ledger, newest first, one server page at a time. */
export function useRewardHistory() {
  return useInfiniteQuery({
    queryKey: queryKeys.rewardHistory(),
    queryFn: ({ pageParam }) =>
      apiRequest<Paginated<RewardHistoryEntry>>(`/characters/me/rewards/?page=${pageParam}`),
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) => (lastPage.next ? pages.length + 1 : undefined),
  });
}

/** Category -> skills it trains (online-only, like category management). */
export function useCategorySkills() {
  return useQuery({
    queryKey: queryKeys.categorySkills(),
    queryFn: () => apiRequest<CategorySkills[]>('/category-skills/'),
  });
}

export function useSetCategorySkills() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ category, skills }: { category: Uuid; skills: string[] }) =>
      apiRequest<CategorySkills>(`/category-skills/${category}/`, {
        method: 'PUT',
        body: { skills },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.categorySkills() }),
  });
}
