import { create } from 'zustand';

import type { SyncNotice } from './syncResults';

interface SyncState {
  isSyncing: boolean;
  isOffline: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  notices: SyncNotice[];
  /** Installed by useSyncCoordinator while signed in; resolves when the run finishes. */
  runner: (() => Promise<void>) | null;
  update: (changes: Partial<Omit<SyncState, 'update' | 'dismissNotices' | 'reset'>>) => void;
  dismissNotices: () => void;
  /** Sign-out: forget the previous account's notices. */
  reset: () => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  isSyncing: false,
  isOffline: false,
  pendingCount: 0,
  lastSyncedAt: null,
  notices: [],
  runner: null,
  update: (changes) => set(changes),
  dismissNotices: () => set({ notices: [] }),
  reset: () => set({ notices: [], pendingCount: 0, lastSyncedAt: null }),
}));

/** Sync as soon as possible (after local changes). Safe to call while a sync runs. */
export function syncNow(): Promise<void> {
  return useSyncStore.getState().runner?.() ?? Promise.resolve();
}
