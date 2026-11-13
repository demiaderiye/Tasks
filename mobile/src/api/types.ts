/**
 * API data transfer types. Field names deliberately mirror the backend's snake_case wire
 * format: the local SQLite cache stores the same shapes, so no mapping layer is needed.
 */

export type Uuid = string;
/** Calendar date, YYYY-MM-DD. */
export type IsoDate = string;
/** ISO 8601 timestamp with offset. */
export type IsoDateTime = string;

export type Frequency = 'daily' | 'weekly' | 'monthly';

export const PRIORITIES = [1, 2, 3, 4] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface Recurrence {
  frequency: Frequency;
  interval: number;
  /** Monday=0 .. Sunday=6. */
  weekdays: number[];
  month_day: number | null;
  start_date: IsoDate;
  end_date: IsoDate | null;
}

export interface Task {
  id: Uuid;
  title: string;
  description: string;
  category: Uuid | null;
  priority: Priority;
  difficulty: number;
  due_date: IsoDate | null;
  due_time: string | null;
  timezone: string;
  is_active: boolean;
  recurrence: Recurrence | null;
  created_at: IsoDateTime;
  /** Server version stamp; local edits never change it (used for conflict detection). */
  updated_at: IsoDateTime;
}

export type OccurrenceState =
  'completed' | 'cancelled' | 'upcoming' | 'due_today' | 'unscheduled' | 'overdue' | 'missed';

export interface Occurrence {
  id: Uuid;
  task: Uuid;
  scheduled_for: IsoDate | null;
  due_at: IsoDateTime | null;
  is_cancelled: boolean;
  state: OccurrenceState;
  completion_id: Uuid | null;
  completed_at: IsoDateTime | null;
  updated_at: IsoDateTime;
}

export interface Category {
  id: Uuid;
  name: string;
  color: string;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface UserSettings {
  timezone: string;
  notifications_enabled: boolean;
  daily_reminder_time: string | null;
}

export interface Profile {
  id: number;
  email: string;
  display_name: string;
  date_joined: IsoDateTime;
  settings: UserSettings;
}

export interface Completion {
  id: Uuid;
  occurrence: Uuid;
  scheduled_for: IsoDate | null;
  completed_at: IsoDateTime;
  source: 'online' | 'offline_sync';
  reopened_at: IsoDateTime | null;
  created_at: IsoDateTime;
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface TokenPair {
  access: string;
  refresh: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details: unknown;
}

// Archiving travels inside task.update as `changes.is_active` (see docs/architecture.md).
export type OperationType =
  'task.create' | 'task.update' | 'occurrence.complete' | 'occurrence.reopen';

export interface SyncOperationRequest {
  operation_id: Uuid;
  type: OperationType;
  payload: Record<string, unknown>;
}

export interface SyncOperationResult {
  operation_id: Uuid;
  status: 'applied' | 'conflict' | 'rejected';
  entity: Record<string, unknown> | null;
  error: ApiErrorPayload | null;
  replayed: boolean;
}

export interface SyncResponse {
  results: SyncOperationResult[];
  changes: {
    categories: Category[];
    tasks: Task[];
    occurrences: Occurrence[];
  };
  cursor: IsoDateTime;
}
