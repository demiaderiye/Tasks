import { useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { NetworkError, userFacingMessage } from '@/api/errors';
import { refreshReminders } from '@/features/reminders/reminderScheduler';
import { LOCAL_QUERY_KEY, queryKeys } from '@/features/tasks/queryKeys';
import { getMeta } from '@/storage/database';

import { countPendingOperations, resetInFlight } from './outboxRepository';
import { LAST_SYNCED_KEY, synchronize } from './syncEngine';
import { useSyncStore } from './syncStore';

/**
 * Runs sync on sign-in, when the app returns to the foreground, when connectivity
 * returns, and whenever a local change requests it. Only one sync runs at a time;
 * requests during a run schedule exactly one follow-up run.
 */
export function useSyncCoordinator(): void {
  const db = useSQLiteContext();
  const queryClient = useQueryClient();

  useEffect(() => {
    const store = useSyncStore.getState();
    let current: Promise<void> | null = null;
    let rerunRequested = false;

    const runOnce = async () => {
      store.update({ isSyncing: true });
      try {
        const { notices, confirmedRewards } = await synchronize(db);
        const current = useSyncStore.getState();
        store.update({
          isOffline: false,
          notices: [...current.notices, ...notices],
          rewards: [...current.rewards, ...confirmedRewards],
        });
        if (confirmedRewards.length > 0) {
          // XP, gold, levels and streaks changed on the server; refresh the cached copies.
          await queryClient.invalidateQueries({ queryKey: queryKeys.character() });
          await queryClient.invalidateQueries({ queryKey: queryKeys.rewardHistory() });
          await queryClient.invalidateQueries({ queryKey: queryKeys.streaks() });
        }
      } catch (error) {
        if (!(error instanceof NetworkError)) {
          store.update({
            notices: [
              ...useSyncStore.getState().notices,
              { kind: 'rejected', message: userFacingMessage(error) },
            ],
          });
        }
        store.update({ isOffline: error instanceof NetworkError });
      } finally {
        store.update({
          isSyncing: false,
          pendingCount: await countPendingOperations(db),
          lastSyncedAt: await getMeta(db, LAST_SYNCED_KEY),
        });
        await queryClient.invalidateQueries({ queryKey: [LOCAL_QUERY_KEY] });
        // Pulled changes (other devices, completions, reminder edits) reshape the plan.
        refreshReminders();
      }
    };

    const run = (): Promise<void> => {
      if (current) {
        rerunRequested = true;
        return current;
      }
      current = (async () => {
        do {
          rerunRequested = false;
          await runOnce();
        } while (rerunRequested);
      })().finally(() => {
        current = null;
      });
      return current;
    };

    store.update({ runner: run });
    void resetInFlight(db).then(run);

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run();
    });
    const networkSubscription = Network.addNetworkStateListener((state) => {
      if (state.isInternetReachable ?? state.isConnected) void run();
    });

    return () => {
      appStateSubscription.remove();
      networkSubscription.remove();
      store.update({ runner: null });
    };
  }, [db, queryClient]);
}
