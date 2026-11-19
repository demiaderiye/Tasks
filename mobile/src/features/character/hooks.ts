import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { useSQLiteContext } from 'expo-sqlite';
import { useMemo, useRef, useState } from 'react';

import { apiRequest } from '@/api/client';
import { ApiError } from '@/api/errors';
import type {
  AttributeValues,
  Catalog,
  CategorySkills,
  CharacterSheet,
  ChestOpening,
  ChestPurchaseResult,
  InventoryItem,
  Paginated,
  RewardHistoryEntry,
  StreakSummary,
  Uuid,
} from '@/api/types';
import { queryKeys } from '@/features/tasks/queryKeys';
import { fetchWithOfflineCache, metaJsonCache, type CachedEntry } from '@/storage/jsonCache';

import type { CharacterAppearance, ItemLook } from './appearance';
import {
  loadCharacter,
  sqliteCharacterCache,
  storeServerSheet,
  type CharacterState,
} from './characterSource';
import { equippedItemLooks } from './equipment';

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

/**
 * Classes (with their starting look), attributes, skills, items and chests: everything the RPG
 * screens render from. Cached offline so names and portraits still work without a network.
 */
export function useCatalog() {
  const db = useSQLiteContext();
  return useQuery({
    queryKey: queryKeys.catalog(),
    queryFn: async () =>
      (
        await fetchWithOfflineCache(metaJsonCache<CachedEntry<Catalog>>(db, 'catalog'), () =>
          apiRequest<Catalog>('/characters/catalog/'),
        )
      ).data,
    staleTime: Infinity,
  });
}

/** Owned items (read-only offline copy when disconnected). Disabled while there is no
 * character: the endpoint answers 404 until then. */
export function useInventory(enabled = true) {
  const db = useSQLiteContext();
  return useQuery({
    queryKey: queryKeys.inventory(),
    enabled,
    queryFn: () =>
      fetchWithOfflineCache(
        metaJsonCache<CachedEntry<InventoryItem[]>>(db, 'inventory'),
        async () =>
          // An inventory is small; one large page keeps the client simple.
          (await apiRequest<Paginated<InventoryItem>>('/characters/me/inventory/?page_size=200'))
            .results,
      ),
  });
}

/**
 * Art of the equipped items, from the cached inventory and catalog (offline too). Empty
 * until both have loaded, so the bare appearance shows meanwhile.
 */
export function useEquippedLooks(enabled = true): ItemLook[] {
  const inventory = useInventory(enabled);
  const catalog = useCatalog();
  const items = inventory.data?.data;
  return useMemo(
    () => (items && catalog.data ? equippedItemLooks(items, catalog.data) : []),
    [items, catalog.data],
  );
}

/**
 * Daily and per-task streaks (read-only offline copy when disconnected). Pass
 * `enabled = false` while there is no character: the endpoint answers 404 until then.
 */
export function useStreaks(enabled = true) {
  const db = useSQLiteContext();
  return useQuery({
    queryKey: queryKeys.streaks(),
    enabled,
    queryFn: () =>
      fetchWithOfflineCache(metaJsonCache<CachedEntry<StreakSummary>>(db, 'streaks'), () =>
        apiRequest<StreakSummary>('/characters/me/streaks/'),
      ),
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
  appearance: CharacterAppearance;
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

/** Equip or unequip (online-only); the server returns the updated sheet. */
export function useEquipment() {
  const storeSheet = useStoreSheet();
  const queryClient = useQueryClient();
  const afterChange = async (sheet: CharacterSheet) => {
    await storeSheet(sheet);
    await queryClient.invalidateQueries({ queryKey: queryKeys.inventory() });
  };
  return {
    equip: useMutation({
      mutationFn: (itemId: Uuid) =>
        apiRequest<CharacterSheet>(`/characters/me/inventory/${itemId}/equip/`, { method: 'POST' }),
      onSuccess: afterChange,
    }),
    unequip: useMutation({
      mutationFn: (itemId: Uuid) =>
        apiRequest<CharacterSheet>(`/characters/me/inventory/${itemId}/unequip/`, {
          method: 'POST',
        }),
      onSuccess: afterChange,
    }),
  };
}

/** Cosmetic only (online-only); progression is never touched. */
export function useUpdateAppearance() {
  const storeSheet = useStoreSheet();
  return useMutation({
    mutationFn: (appearance: CharacterAppearance) =>
      apiRequest<CharacterSheet>('/characters/me/appearance/', {
        method: 'PATCH',
        body: { appearance },
      }),
    onSuccess: storeSheet,
  });
}

interface ChestPurchaseRequest {
  openingId: Uuid;
  chest: string;
}

/**
 * Buy and open a chest with earned gold (online-only; the server rolls the items).
 * One opening ID per purchase is kept until the server confirms it, so retrying after a
 * lost response returns the original result instead of buying a second chest.
 */
export function useOpenChest() {
  const queryClient = useQueryClient();
  const pendingIds = useRef(new Map<string, Uuid>());
  const mutation = useMutation({
    mutationFn: ({ openingId, chest }: ChestPurchaseRequest) =>
      apiRequest<ChestPurchaseResult>('/characters/me/chests/', {
        method: 'POST',
        body: { opening_id: openingId, chest },
      }),
    onSuccess: async (_result, { chest }) => {
      pendingIds.current.delete(chest);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.character() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.inventory() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.chestHistory() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rewardHistory() }),
      ]);
    },
  });
  const open = (chest: string) => {
    const openingId = pendingIds.current.get(chest) ?? randomUUID();
    pendingIds.current.set(chest, openingId);
    mutation.mutate({ openingId, chest });
  };
  return { open, mutation };
}

/** Chest purchases, newest first. */
export function useChestHistory() {
  return useQuery({
    queryKey: queryKeys.chestHistory(),
    queryFn: () => apiRequest<Paginated<ChestOpening>>('/characters/me/chests/'),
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
