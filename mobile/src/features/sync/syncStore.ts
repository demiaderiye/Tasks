import { create } from 'zustand';

import type { RewardSummary } from '@/api/types';

import type { SyncNotice } from './syncResults';

interface SyncState {
  isSyncing: boolean;
  isOffline: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  notices: SyncNotice[];
  /** Server-confirmed rewards from recent syncs, newest last, until dismissed. */
  rewards: RewardSummary[];
  /** Installed by useSyncCoordinator while signed in; resolves when the run finishes. */
  runner: (() => Promise<void>) | null;
  update: (changes: Partial<Omit<SyncState, 'update' | 'dismissNotices' | 'reset'>>) => void;
  dismissNotices: () => void;
  /** Sign-out: forget the previous account's notices and rewards. */
  reset: () => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  isSyncing: false,
  isOffline: false,
  pendingCount: 0,
  lastSyncedAt: null,
  notices: [],
  rewards: [],
  runner: null,
  update: (changes) => set(changes),
  dismissNotices: () => set({ notices: [] }),
  reset: () => set({ notices: [], rewards: [], pendingCount: 0, lastSyncedAt: null }),
}));

/** Sync as soon as possible (after local changes). Safe to call while a sync runs. */
export function syncNow(): Promise<void> {
  return useSyncStore.getState().runner?.() ?? Promise.resolve();
}
