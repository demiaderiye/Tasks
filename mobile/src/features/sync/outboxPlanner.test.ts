import { describe, expect, it } from '@jest/globals';

import { planEnqueue, type NewOperation, type OutboxEntry } from './outboxPlanner';

const TASK = 'task-1';
const OCCURRENCE = 'occ-1';

function entry(overrides: Partial<OutboxEntry> & Pick<OutboxEntry, 'type'>): OutboxEntry {
  return {
    seq: 1,
    operationId: 'op-1',
    entityId: TASK,
    payload: {},
    inFlight: false,
    ...overrides,
  };
}

function update(changes: Record<string, unknown>, base = '2026-11-12T10:00:00Z'): NewOperation {
  return {
    type: 'task.update',
    entityId: TASK,
    payload: { id: TASK, base_updated_at: base, changes },
  };
}

describe('planEnqueue', () => {
  it('appends when nothing is pending for the entity', () => {
    const plan = planEnqueue([entry({ type: 'task.update', entityId: 'other' })], update({}));

    expect(plan.kind).toBe('append');
  });

  it('merges an edit into a pending create', () => {
    const pending = entry({ type: 'task.create', payload: { id: TASK, title: 'Draft' } });

    const plan = planEnqueue([pending], update({ title: 'Final', is_active: false }));

    expect(plan).toEqual({
      kind: 'replacePayload',
      seq: 1,
      payload: { id: TASK, title: 'Final', is_active: false },
    });
  });

  it('merges edits into a pending update and keeps the original base version', () => {
    const pending = entry({
      type: 'task.update',
      payload: { id: TASK, base_updated_at: 'original', changes: { title: 'A', difficulty: 2 } },
    });

    const plan = planEnqueue([pending], update({ title: 'B' }, 'newer'));

    expect(plan).toEqual({
      kind: 'replacePayload',
      seq: 1,
      payload: { id: TASK, base_updated_at: 'original', changes: { title: 'B', difficulty: 2 } },
    });
  });

  it('never merges into an in-flight entry', () => {
    const inFlight = entry({ type: 'task.update', inFlight: true, payload: { changes: {} } });

    expect(planEnqueue([inFlight], update({ title: 'B' })).kind).toBe('append');
  });

  it('cancels out complete followed by reopen', () => {
    const pending = entry({ type: 'occurrence.complete', entityId: OCCURRENCE, seq: 7 });

    const plan = planEnqueue([pending], {
      type: 'occurrence.reopen',
      entityId: OCCURRENCE,
      payload: { occurrence_key: OCCURRENCE },
    });

    expect(plan).toEqual({ kind: 'remove', seq: 7 });
  });

  it('skips a duplicate completion', () => {
    const pending = entry({ type: 'occurrence.complete', entityId: OCCURRENCE });

    const plan = planEnqueue([pending], {
      type: 'occurrence.complete',
      entityId: OCCURRENCE,
      payload: {},
    });

    expect(plan).toEqual({ kind: 'skip' });
  });

  it('appends a reopen when the matching completion is already in flight', () => {
    const inFlight = entry({ type: 'occurrence.complete', entityId: OCCURRENCE, inFlight: true });

    const plan = planEnqueue([inFlight], {
      type: 'occurrence.reopen',
      entityId: OCCURRENCE,
      payload: {},
    });

    expect(plan.kind).toBe('append');
  });
});
