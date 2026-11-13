import { describe, expect, it } from '@jest/globals';

import type { RewardSummary, SyncOperationResult } from '@/api/types';

import type { OutboxEntry } from './outboxPlanner';
import { summarizeResults } from './syncResults';

function sent(operationId: string, type: OutboxEntry['type']): OutboxEntry {
  return { seq: 1, operationId, type, entityId: 'e', payload: {}, inFlight: true };
}

function result(overrides: Partial<SyncOperationResult>): SyncOperationResult {
  return {
    operation_id: 'op',
    status: 'applied',
    entity: null,
    error: null,
    replayed: false,
    ...overrides,
  };
}

describe('summarizeResults', () => {
  it('settles every answered operation and sorts entities by operation type', () => {
    const summary = summarizeResults(
      [
        result({ operation_id: 'a', entity: { id: 't1', title: 'Task' } }),
        result({ operation_id: 'b', entity: { id: 'o1' } }),
      ],
      [sent('a', 'task.create'), sent('b', 'occurrence.complete')],
    );

    expect(summary.settledOperationIds).toEqual(['a', 'b']);
    expect(summary.serverTasks.map((task) => task.id)).toEqual(['t1']);
    expect(summary.serverOccurrences.map((occurrence) => occurrence.id)).toEqual(['o1']);
    expect(summary.needsFullResync).toBe(false);
    expect(summary.notices).toEqual([]);
  });

  it('reports conflicts with the server copy and does not force a full resync', () => {
    const summary = summarizeResults(
      [result({ operation_id: 'a', status: 'conflict', entity: { id: 't1', title: 'Gym' } })],
      [sent('a', 'task.update')],
    );

    expect(summary.serverTasks).toHaveLength(1);
    expect(summary.notices[0]?.message).toContain('"Gym"');
    expect(summary.needsFullResync).toBe(false);
  });

  it('requests a full resync after a rejection', () => {
    const summary = summarizeResults(
      [
        result({
          operation_id: 'a',
          status: 'rejected',
          error: { code: 'occurrence_missed', message: 'Too late.', details: {} },
        }),
      ],
      [sent('a', 'occurrence.complete')],
    );

    expect(summary.needsFullResync).toBe(true);
    expect(summary.notices[0]).toEqual({
      kind: 'rejected',
      message: 'A change could not be saved: Too late.',
    });
    expect(summary.confirmedRewards).toEqual([]);
  });

  it('collects only rewards the server confirmed, including replays and reversals', () => {
    const grant: RewardSummary = {
      id: 'g1',
      kind: 'grant',
      character_xp: 50,
      gold: 20,
      skill_xp: [{ skill: 'discipline', skill_xp: 25 }],
      level_before: 1,
      level_after: 1,
      leveled_up: false,
      attribute_points_awarded: 0,
      created_at: '2026-11-12T15:00:00Z',
    };
    const reversal: RewardSummary = { ...grant, id: 'r1', kind: 'reversal', character_xp: -50 };

    const summary = summarizeResults(
      [
        result({ operation_id: 'a', entity: { id: 'o1' }, rewards: grant, replayed: true }),
        // A user without a character: applied, but nothing to show.
        result({ operation_id: 'b', entity: { id: 'o2' }, rewards: null }),
        // Results stored before Phase 2 have no rewards key at all.
        result({ operation_id: 'c', entity: { id: 'o3' } }),
        result({ operation_id: 'd', entity: { id: 'o1' }, rewards: reversal }),
      ],
      [
        sent('a', 'occurrence.complete'),
        sent('b', 'occurrence.complete'),
        sent('c', 'occurrence.complete'),
        sent('d', 'occurrence.reopen'),
      ],
    );

    expect(summary.confirmedRewards).toEqual([grant, reversal]);
  });
});
