/**
 * API data transfer types. Field names deliberately mirror the backend's snake_case wire
 * format: the local SQLite cache stores the same shapes, so no mapping layer is needed.
 */

import { FREQUENCIES, PRIORITIES } from './generatedDefinitions';

export type Uuid = string;
/** Calendar date, YYYY-MM-DD. */
export type IsoDate = string;
/** ISO 8601 timestamp with offset. */
export type IsoDateTime = string;

// Finite values owned by the backend (generated); re-exported so callers import types here.
export { FREQUENCIES, PRIORITIES };

export type Frequency = (typeof FREQUENCIES)[number];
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

/**
 * One reminder rule (backend TaskReminder). Exactly one anchor is set: minutes before the
 * occurrence's due time (0 = at the due time), or a local time of day on its date.
 */
export interface TaskReminder {
  /** Client-generated, kept when the rule is edited. */
  id: Uuid;
  minutes_before: number | null;
  /** HH:MM (the API returns HH:MM:SS). */
  time_of_day: string | null;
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
  /** The task's reminder rules, applied to each of its dated occurrences. */
  reminders: TaskReminder[];
  timezone: string;
  is_active: boolean;
  recurrence: Recurrence | null;
  /** Current schedule version; editing the schedule (even its type) adds a version. */
  schedule_version: number;
  created_at: IsoDateTime;
  /** Server version stamp; local edits never change it (used for conflict detection). */
  updated_at: IsoDateTime;
}

export type OccurrenceState =
  'completed' | 'cancelled' | 'upcoming' | 'due_today' | 'unscheduled' | 'overdue' | 'missed';

/** A virtual occurrence. `id` is its stable key: "<task id>:<YYYY-MM-DD | undated:n>". */
export interface Occurrence {
  id: string;
  task: Uuid;
  scheduled_for: IsoDate | null;
  due_at: IsoDateTime | null;
  /** Always false from current servers (dropped dates are simply not generated). */
  is_cancelled: boolean;
  state: OccurrenceState;
  schedule_version: number;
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

/** Account settings. Notification preferences are per device (features/reminders). */
export interface UserSettings {
  timezone: string;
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
    /** Drop non-pending local occurrences of these tasks before upserting `occurrences`. */
    replaced_occurrence_tasks: Uuid[];
  };
  cursor: IsoDateTime;
}

// --- Streaks. Computed by the server from completion history; the client only renders. ---

export interface StreakStatus {
  current: number;
  longest: number;
}

export interface TaskStreak extends StreakStatus {
  task_id: Uuid;
  task_title: string;
}

export interface StreakSummary {
  daily: StreakStatus;
  tasks: TaskStreak[];
}

// --- Weekly completion. Computed by the server (rules: docs/architecture.md §3b). ---

export interface DayCompletion {
  date: IsoDate;
  scheduled: number;
  completed: number;
}

export interface WeeklyCompletion {
  week_start: IsoDate;
  week_end: IsoDate;
  /** Last day counted: today in the current week; later days are not due yet. */
  counted_through: IsoDate;
  scheduled: number;
  completed: number;
  /** Whole percent, rounded down; null when nothing was scheduled (no data). */
  completion_percent: number | null;
  /** Each day from week_start through counted_through. */
  days: DayCompletion[];
}
