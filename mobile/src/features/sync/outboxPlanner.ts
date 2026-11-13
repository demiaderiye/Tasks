/**
 * Pure rules for adding an operation to the offline outbox.
 *
 * Coalescing keeps at most one pending task operation per task (edits and archive state
 * merge into a pending create/update), which means a device never conflicts with its own
 * earlier edits. Opposite occurrence operations cancel out (complete then reopen = nothing
 * to send). Entries already in flight are never merged into: their outcome is pending.
 */
import type { OperationType, Uuid } from '@/api/types';

export type OperationPayload = Record<string, unknown>;

export interface OutboxEntry {
  seq: number;
  operationId: Uuid;
  type: OperationType;
  entityId: Uuid;
  payload: OperationPayload;
  inFlight: boolean;
}

export interface NewOperation {
  type: OperationType;
  entityId: Uuid;
  payload: OperationPayload;
}

export type OutboxPlan =
  | { kind: 'append'; operation: NewOperation }
  | { kind: 'replacePayload'; seq: number; payload: OperationPayload }
  | { kind: 'remove'; seq: number }
  | { kind: 'skip' };

const OPPOSITE: Partial<Record<OperationType, OperationType>> = {
  'occurrence.complete': 'occurrence.reopen',
  'occurrence.reopen': 'occurrence.complete',
};

export function planEnqueue(entries: readonly OutboxEntry[], incoming: NewOperation): OutboxPlan {
  const mergeable = entries.filter(
    (entry) => !entry.inFlight && entry.entityId === incoming.entityId,
  );
  const latest = mergeable.at(-1);

  if (incoming.type === 'task.update') {
    return planTaskUpdate(latest, incoming);
  }
  if (incoming.type === 'task.create' || latest === undefined) {
    return { kind: 'append', operation: incoming };
  }
  if (latest.type === incoming.type) return { kind: 'skip' };
  if (OPPOSITE[incoming.type] === latest.type) return { kind: 'remove', seq: latest.seq };
  return { kind: 'append', operation: incoming };
}

function planTaskUpdate(latest: OutboxEntry | undefined, incoming: NewOperation): OutboxPlan {
  const incomingChanges = asRecord(incoming.payload.changes);
  if (latest?.type === 'task.create') {
    return {
      kind: 'replacePayload',
      seq: latest.seq,
      payload: { ...latest.payload, ...incomingChanges },
    };
  }
  if (latest?.type === 'task.update') {
    // Keep the original base_updated_at: it is the server version the edits started from.
    const mergedChanges = { ...asRecord(latest.payload.changes), ...incomingChanges };
    return {
      kind: 'replacePayload',
      seq: latest.seq,
      payload: { ...latest.payload, changes: mergedChanges },
    };
  }
  return { kind: 'append', operation: incoming };
}

function asRecord(value: unknown): OperationPayload {
  return typeof value === 'object' && value !== null ? (value as OperationPayload) : {};
}
