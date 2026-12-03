import { beforeEach, describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: renderHook, act and waitFor are async.
import { act, renderHook, waitFor } from '@testing-library/react-native';

import { countPendingOperations, resetInFlight } from './outboxRepository';
import { synchronize } from './syncEngine';
import { useSyncStore } from './syncStore';
import { useSyncCoordinator } from './useSyncCoordinator';

const mockDatabase = {};
const mockQueryClient = { invalidateQueries: async () => undefined };

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDatabase }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }));
jest.mock('expo-network', () => ({
  addNetworkStateListener: () => ({ remove: () => undefined }),
}));
jest.mock('@/features/reminders/reminderScheduler', () => ({ refreshReminders: jest.fn() }));
jest.mock('@/storage/database', () => ({ getMeta: jest.fn(async () => null) }));
jest.mock('./syncEngine', () => ({ LAST_SYNCED_KEY: 'last_synced_at', synchronize: jest.fn() }));
jest.mock('./outboxRepository', () => ({
  countPendingOperations: jest.fn(async () => 0),
  resetInFlight: jest.fn(async () => undefined),
}));

const synchronizeMock = jest.mocked(synchronize);

/** A sync run the test settles by hand. */
function pendingRun() {
  let fail: (error: Error) => void = () => undefined;
  const run = new Promise<never>((_, reject) => {
    fail = reject;
  });
  synchronizeMock.mockReturnValueOnce(run);
  return { fail };
}

describe('useSyncCoordinator', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(resetInFlight).mockResolvedValue(undefined);
    useSyncStore.setState({ isSyncing: false, isOffline: false, notices: [], runner: null });
  });

  it('reports a failed run as a notice', async () => {
    synchronizeMock.mockRejectedValueOnce(new Error('server exploded'));

    await renderHook(() => useSyncCoordinator());

    await waitFor(() => expect(useSyncStore.getState().notices).toHaveLength(1));
    expect(useSyncStore.getState().notices[0]?.kind).toBe('rejected');
    expect(useSyncStore.getState().isSyncing).toBe(false);
  });

  it('drops a run its unmount cut short, without touching the closed database', async () => {
    const run = pendingRun();
    const { unmount } = await renderHook(() => useSyncCoordinator());
    await waitFor(() => expect(synchronizeMock).toHaveBeenCalled());

    await unmount();
    await act(async () => run.fail(new Error('Access to closed resource')));

    expect(useSyncStore.getState().notices).toEqual([]);
    expect(useSyncStore.getState().isSyncing).toBe(false);
    expect(countPendingOperations).not.toHaveBeenCalled();
    expect(useSyncStore.getState().runner).toBeNull();
  });
});
