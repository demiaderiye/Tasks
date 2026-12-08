import { useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { ApiError, NetworkError, userFacingMessage } from '@/api/errors';
import { refreshReminders } from '@/features/reminders/reminderScheduler';
import { LOCAL_QUERY_KEY, SERVER_COMPUTED_QUERY_KEY } from '@/features/tasks/queryKeys';
import { createSerialRunner } from '@/lib/serialRunner';
import { getMeta, LAST_SYNCED_KEY } from '@/storage/database';

import { countPendingOperations, resetInFlight } from './outboxRepository';
import { synchronize } from './syncEngine';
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
    // Disposed on unmount. The root remounts when Android recreates the activity (e.g.
    // after a font size change), and SQLiteProvider then closes this database under a run
    // still in flight. That run's failure is not a sync failure: it must not surface a
    // notice or touch the closed database again. The remounted coordinator syncs on its own.
    const runner = createSerialRunner(() => runOnce());
    const disposed = () => runner.isDisposed;

    const publishFailure = (error: unknown) => {
      // Server and network errors carry their own message. Anything else (SQLite, a bug)
      // only shows "Something went wrong", so it is logged: name and message, which never
      // include tokens or request bodies.
      if (!(error instanceof ApiError || error instanceof NetworkError)) {
        console.warn('Sync failed unexpectedly', error);
      }
      if (!(error instanceof NetworkError)) {
        store.update({
          notices: [
            ...useSyncStore.getState().notices,
            { kind: 'rejected', message: userFacingMessage(error) },
          ],
        });
      }
      store.update({ isOffline: error instanceof NetworkError });
    };

    const runOnce = async () => {
      store.update({ isSyncing: true });
      try {
        const { notices } = await synchronize(db);
        store.update({
          isOffline: false,
          notices: [...useSyncStore.getState().notices, ...notices],
        });
        // Synced completions (this device's or another's) change the server-computed values
        // (streaks, weekly completion rate).
        await queryClient.invalidateQueries({ queryKey: [SERVER_COMPUTED_QUERY_KEY] });
      } catch (error) {
        if (!disposed()) publishFailure(error);
      }
      store.update({ isSyncing: false });
      if (disposed()) return;
      store.update({
        pendingCount: await countPendingOperations(db),
        lastSyncedAt: await getMeta(db, LAST_SYNCED_KEY),
      });
      await queryClient.invalidateQueries({ queryKey: [LOCAL_QUERY_KEY] });
      // Pulled changes (other devices, completions, reminder edits) reshape the plan. Runs
      // after every sync attempt, so foregrounding and startup also reconcile reminders
      // (permission or time zone changes) without a second app-state listener.
      refreshReminders();
    };

    const run = runner.run;
    store.update({ runner: run });
    void resetInFlight(db).then(() => (disposed() ? undefined : run()));

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run();
    });
    const networkSubscription = Network.addNetworkStateListener((state) => {
      if (state.isInternetReachable ?? state.isConnected) void run();
    });

    return () => {
      runner.dispose();
      appStateSubscription.remove();
      networkSubscription.remove();
      store.update({ runner: null });
    };
  }, [db, queryClient]);
}
