import { useMutation, useQuery } from '@tanstack/react-query';
import { useSQLiteContext } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import type { Category, Uuid } from '@/api/types';
import { syncNow } from '@/features/sync/syncStore';
import { queryKeys } from '@/features/tasks/queryKeys';
import { listCategories } from '@/features/tasks/taskRepository';

/** Categories as last synced (readable offline). */
export function useCategories() {
  const db = useSQLiteContext();
  return useQuery({ queryKey: queryKeys.categories(), queryFn: () => listCategories(db) });
}

/** Category id -> color, for decorating task cards. */
export function useCategoryColors(): Map<Uuid, string> {
  const categories = useCategories().data ?? [];
  return new Map(categories.map((category) => [category.id, category.color]));
}

export interface CategoryInput {
  name: string;
  color: string;
}

/**
 * Category management is online-only in Phase 1 (docs/architecture.md section 4). After
 * each change a sync refreshes the local copy, which always receives the full list.
 */
export function useCategoryActions() {
  const refreshLocal = () => syncNow();
  return {
    create: useMutation({
      mutationFn: (input: CategoryInput) =>
        apiRequest<Category>('/categories/', { method: 'POST', body: input }),
      onSuccess: refreshLocal,
    }),
    update: useMutation({
      mutationFn: ({ id, ...input }: CategoryInput & { id: Uuid }) =>
        apiRequest<Category>(`/categories/${id}/`, { method: 'PATCH', body: input }),
      onSuccess: refreshLocal,
    }),
    remove: useMutation({
      mutationFn: (id: Uuid) => apiRequest<void>(`/categories/${id}/`, { method: 'DELETE' }),
      onSuccess: refreshLocal,
    }),
  };
}
