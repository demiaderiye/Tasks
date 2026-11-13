import type {
  Occurrence,
  OperationType,
  RewardSummary,
  SyncOperationResult,
  Task,
  Uuid,
} from '@/api/types';
import { assertNever } from '@/lib/assertNever';

import type { OutboxEntry } from './outboxPlanner';

export interface SyncNotice {
  kind: 'conflict' | 'rejected';
  message: string;
}

export interface ResultSummary {
  /** Every answered operation leaves the outbox, whatever its status. */
  settledOperationIds: Uuid[];
  serverTasks: Task[];
  serverOccurrences: Occurrence[];
  notices: SyncNotice[];
  /**
   * Rewards (and reversals) the server confirmed for synced completions. Rewards are only
   * ever shown from here, never predicted locally for an offline completion.
   */
  confirmedRewards: RewardSummary[];
  /**
   * A rejected operation leaves the local copy ahead of the server with no server row
   * to restore from, so the next pull re-downloads everything to undo it.
   */
  needsFullResync: boolean;
}

export function summarizeResults(
  results: readonly SyncOperationResult[],
  sentEntries: readonly OutboxEntry[],
): ResultSummary {
  const sentById = new Map(sentEntries.map((entry) => [entry.operationId, entry]));
  const summary: ResultSummary = {
    settledOperationIds: [],
    serverTasks: [],
    serverOccurrences: [],
    notices: [],
    confirmedRewards: [],
    needsFullResync: false,
  };

  for (const result of results) {
    const sent = sentById.get(result.operation_id);
    summary.settledOperationIds.push(result.operation_id);
    collectEntity(summary, sent, result.entity);
    if (result.rewards) summary.confirmedRewards.push(result.rewards);

    switch (result.status) {
      case 'applied':
        break;
      case 'conflict': {
        const title = typeof result.entity?.title === 'string' ? result.entity.title : 'A task';
        summary.notices.push({
          kind: 'conflict',
          message: `"${title}" was changed elsewhere, so your offline edit was replaced.`,
        });
        break;
      }
      case 'rejected':
        summary.needsFullResync = true;
        summary.notices.push({
          kind: 'rejected',
          message: `A change could not be saved: ${result.error?.message ?? 'unknown error'}`,
        });
        break;
      default:
        assertNever(result.status, 'sync result status');
    }
  }
  return summary;
}

// The result does not name the entity type; the operation that produced it does. Keyed by
// every OperationType so a new operation must declare what it returns.
const RESULT_ENTITY_KIND: Record<OperationType, 'task' | 'occurrence'> = {
  'task.create': 'task',
  'task.update': 'task',
  'occurrence.complete': 'occurrence',
  'occurrence.reopen': 'occurrence',
};

function collectEntity(
  summary: ResultSummary,
  sent: OutboxEntry | undefined,
  entity: Record<string, unknown> | null,
): void {
  if (!sent || !entity) return;
  if (RESULT_ENTITY_KIND[sent.type] === 'task') {
    summary.serverTasks.push(entity as unknown as Task);
  } else {
    summary.serverOccurrences.push(entity as unknown as Occurrence);
  }
}
