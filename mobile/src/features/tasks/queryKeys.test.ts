import { describe, expect, it } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';

import { DEFAULT_UPCOMING_FILTERS } from './upcoming';
import { LOCAL_QUERY_KEY, SERVER_COMPUTED_QUERY_KEY, queryKeys } from './queryKeys';

const TODAY = '2026-11-12';
const UPCOMING = { start: '2026-11-13', end: '2026-11-19', ...DEFAULT_UPCOMING_FILTERS };

function clientWith(keys: readonly (readonly unknown[])[]) {
  // No garbage-collection timers, which would outlive the test and keep its worker alive.
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  for (const key of keys) client.setQueryData(key, 'cached');
  return client;
}

const isInvalidated = (client: QueryClient, key: readonly unknown[]) =>
  client.getQueryState(key)?.isInvalidated;

describe('query keys', () => {
  it('refreshes Today and Upcoming after a local write (complete, reopen, edit)', async () => {
    const client = clientWith([queryKeys.today(TODAY), queryKeys.upcoming(UPCOMING)]);

    await client.invalidateQueries({ queryKey: [LOCAL_QUERY_KEY] });

    expect(isInvalidated(client, queryKeys.today(TODAY))).toBe(true);
    expect(isInvalidated(client, queryKeys.upcoming(UPCOMING))).toBe(true);
  });

  it('refetches streaks and the weekly rate after a sync, not after a local write', async () => {
    const computed = [queryKeys.streaks(), queryKeys.weeklyCompletion(TODAY)];
    const client = clientWith(computed);

    await client.invalidateQueries({ queryKey: [LOCAL_QUERY_KEY] });
    expect(computed.map((key) => isInvalidated(client, key))).toEqual([false, false]);

    await client.invalidateQueries({ queryKey: [SERVER_COMPUTED_QUERY_KEY] });
    expect(computed.map((key) => isInvalidated(client, key))).toEqual([true, true]);
  });

  it('gives each upcoming range and filter its own cache entry', () => {
    expect(queryKeys.upcoming(UPCOMING)).not.toEqual(
      queryKeys.upcoming({ ...UPCOMING, status: 'all' }),
    );
    expect(queryKeys.weeklyCompletion(TODAY)).not.toEqual(queryKeys.weeklyCompletion('2026-11-16'));
  });
});
