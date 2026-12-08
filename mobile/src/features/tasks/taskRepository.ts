/**
 * Local SQLite reads and server-data writes for tasks, occurrences and categories.
 * User-initiated writes go through taskCommands.ts so they are always paired with an
 * outbox operation.
 */
import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

import type {
  Category,
  IsoDate,
  Occurrence,
  OccurrenceState,
  Priority,
  Recurrence,
  Task,
  TaskReminder,
  Uuid,
} from '@/api/types';

import type { ReminderCandidate } from '@/features/reminders/reminderPlan';

import type { LocalOccurrenceRow } from './occurrenceKeys';
import { resolveState, type OccurrenceFacts } from './occurrenceState';
import type { ScheduleKindFilter, UpcomingQuery, UpcomingStatusFilter } from './upcoming';

/** What SQLite stores per occurrence (state is derived locally; the version is not needed). */
export type LocalOccurrence = Omit<Occurrence, 'state' | 'schedule_version'>;

export interface OccurrenceEntry {
  occurrence: LocalOccurrence;
  task: Task;
  facts: OccurrenceFacts;
  state: OccurrenceState;
}

export interface TaskListItem extends Task {
  /** One-time tasks only: its single occurrence is completed. */
  isCompleted: boolean;
}

export type TaskStatusFilter = 'open' | 'completed' | 'archived';

export interface TaskListFilters {
  search: string;
  status: TaskStatusFilter;
  categoryId: Uuid | null;
  priority: Priority | null;
}

interface TaskRow {
  id: string;
  title: string;
  description: string;
  category_id: string | null;
  priority: number;
  difficulty: number;
  due_date: string | null;
  due_time: string | null;
  /** JSON array of TaskReminder, as the API sends it. */
  reminders: string;
  timezone: string;
  is_active: number;
  recurrence: string | null;
  schedule_version: number;
  created_at: string;
  updated_at: string;
}

interface OccurrenceRow {
  id: string;
  task_id: string;
  scheduled_for: string | null;
  due_at: string | null;
  is_cancelled: number;
  completion_id: string | null;
  completed_at: string | null;
  updated_at: string;
  next_scheduled_for: string | null;
}

type JoinedRow = OccurrenceRow & { [K in keyof TaskRow as `task_${K}`]: TaskRow[K] };

const TASK_COLUMNS = [
  'id',
  'title',
  'description',
  'category_id',
  'priority',
  'difficulty',
  'due_date',
  'due_time',
  'reminders',
  'timezone',
  'is_active',
  'recurrence',
  'schedule_version',
  'created_at',
  'updated_at',
] as const;

const NEXT_SCHEDULED_FOR = `(
  SELECT MIN(n.scheduled_for) FROM occurrences n
  WHERE n.task_id = o.task_id AND n.is_cancelled = 0 AND n.scheduled_for > o.scheduled_for
) AS next_scheduled_for`;

const JOINED_SELECT = `SELECT o.*, ${NEXT_SCHEDULED_FOR}, ${TASK_COLUMNS.map(
  (column) => `t.${column} AS task_${column}`,
).join(', ')}
  FROM occurrences o JOIN tasks t ON t.id = o.task_id`;

/**
 * Occurrence lists (Today, Upcoming): by date, then higher priority first, due time
 * (untimed last), title, and the occurrence key so equal rows never swap. The server
 * orders its lists the same way (`_display_order` in backend apps/tasks/selectors.py);
 * change both together. `due_at` is a UTC timestamp from the server, so it sorts as text.
 */
const OCCURRENCE_ORDER =
  'ORDER BY o.scheduled_for, t.priority DESC, o.due_at IS NULL, o.due_at, t.title, o.id';

/** All tasks: higher priority first, then newest, as the server's task list. */
const TASK_LIST_ORDER = 'ORDER BY t.priority DESC, t.created_at DESC, t.id DESC';

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    category: row.category_id,
    priority: row.priority as Priority,
    difficulty: row.difficulty,
    due_date: row.due_date,
    due_time: row.due_time,
    reminders: JSON.parse(row.reminders) as TaskReminder[],
    timezone: row.timezone,
    is_active: row.is_active === 1,
    recurrence: row.recurrence ? (JSON.parse(row.recurrence) as Recurrence) : null,
    schedule_version: row.schedule_version,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function taskFromJoined(row: JoinedRow): Task {
  const taskRow = Object.fromEntries(
    TASK_COLUMNS.map((column) => [column, row[`task_${column}`]]),
  ) as unknown as TaskRow;
  return toTask(taskRow);
}

function toEntry(row: JoinedRow, today: IsoDate): OccurrenceEntry {
  const task = taskFromJoined(row);
  const facts: OccurrenceFacts = {
    isCancelled: row.is_cancelled === 1,
    isCompleted: row.completed_at !== null,
    isRecurring: task.recurrence !== null,
    scheduledFor: row.scheduled_for,
    nextScheduledFor: row.next_scheduled_for,
  };
  return {
    task,
    facts,
    state: resolveState(facts, today),
    occurrence: {
      id: row.id,
      task: row.task_id,
      scheduled_for: row.scheduled_for,
      due_at: row.due_at,
      is_cancelled: facts.isCancelled,
      completion_id: row.completion_id,
      completed_at: row.completed_at,
      updated_at: row.updated_at,
    },
  };
}

// ---------------------------------------------------------------------------- reads

export async function getTodayEntries(
  db: SQLiteDatabase,
  today: IsoDate,
): Promise<{ dueToday: OccurrenceEntry[]; overdue: OccurrenceEntry[] }> {
  const rows = await db.getAllAsync<JoinedRow>(
    `${JOINED_SELECT}
     WHERE t.is_active = 1 AND o.is_cancelled = 0 AND o.scheduled_for <= ?
     ${OCCURRENCE_ORDER}`,
    [today],
  );
  const entries = rows.map((row) => toEntry(row, today));
  return {
    dueToday: entries.filter((entry) => entry.occurrence.scheduled_for === today),
    overdue: entries.filter((entry) => entry.state === 'overdue'),
  };
}

// The task's current schedule decides one-time vs recurring: every future occurrence
// comes from the current schedule version (as on the server).
const KIND_CONDITIONS: Record<ScheduleKindFilter, string | null> = {
  all: null,
  one_time: 't.recurrence IS NULL',
  recurring: 't.recurrence IS NOT NULL',
};

const UPCOMING_STATUS_CONDITIONS: Record<UpcomingStatusFilter, string | null> = {
  open: 'o.completed_at IS NULL',
  completed: 'o.completed_at IS NOT NULL',
  all: null,
};

/** Occurrences of active tasks dated in [start, end], filtered like the API's Upcoming. */
export async function getUpcomingEntries(
  db: SQLiteDatabase,
  query: UpcomingQuery,
  today: IsoDate,
): Promise<OccurrenceEntry[]> {
  const conditions = ['t.is_active = 1', 'o.is_cancelled = 0', 'o.scheduled_for BETWEEN ? AND ?'];
  const params: SQLiteBindValue[] = [query.start, query.end];
  if (query.categoryId) {
    conditions.push('t.category_id = ?');
    params.push(query.categoryId);
  }
  if (query.priority) {
    conditions.push('t.priority = ?');
    params.push(query.priority);
  }
  for (const condition of [KIND_CONDITIONS[query.kind], UPCOMING_STATUS_CONDITIONS[query.status]]) {
    if (condition) conditions.push(condition);
  }
  const rows = await db.getAllAsync<JoinedRow>(
    `${JOINED_SELECT} WHERE ${conditions.join(' AND ')} ${OCCURRENCE_ORDER}`,
    params,
  );
  return rows.map((row) => toEntry(row, today));
}

export async function getTaskOccurrences(
  db: SQLiteDatabase,
  taskId: Uuid,
  today: IsoDate,
): Promise<OccurrenceEntry[]> {
  const rows = await db.getAllAsync<JoinedRow>(
    `${JOINED_SELECT} WHERE o.task_id = ? AND o.is_cancelled = 0 ORDER BY o.scheduled_for`,
    [taskId],
  );
  return rows.map((row) => toEntry(row, today));
}

/**
 * Open occurrences of active tasks that have reminder rules, dated in [from, to]: the
 * reminder plan's input. Offline completions already set completed_at, so a completed
 * occurrence drops out at once, before it syncs.
 */
export async function getReminderCandidates(
  db: SQLiteDatabase,
  from: IsoDate,
  to: IsoDate,
): Promise<ReminderCandidate[]> {
  const rows = await db.getAllAsync<{
    task_id: string;
    title: string;
    due_time: string | null;
    timezone: string;
    reminders: string;
    occurrence_key: string;
    scheduled_for: string;
  }>(
    `SELECT t.id AS task_id, t.title, t.due_time, t.timezone, t.reminders,
            o.id AS occurrence_key, o.scheduled_for
       FROM occurrences o JOIN tasks t ON t.id = o.task_id
      WHERE t.is_active = 1 AND t.reminders <> '[]'
        AND o.is_cancelled = 0 AND o.completed_at IS NULL
        AND o.scheduled_for BETWEEN ? AND ?`,
    [from, to],
  );
  return rows.map((row) => ({
    taskId: row.task_id,
    taskTitle: row.title,
    occurrenceKey: row.occurrence_key,
    scheduledFor: row.scheduled_for,
    dueTime: row.due_time,
    timeZone: row.timezone,
    reminders: JSON.parse(row.reminders) as TaskReminder[],
  }));
}

/**
 * Which of `keys` are still open: present, not completed, and of an active task. A key
 * missing locally (an occurrence a schedule revision dropped) is not open.
 */
export async function getOpenOccurrenceKeys(
  db: SQLiteDatabase,
  keys: readonly string[],
): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT o.id FROM occurrences o JOIN tasks t ON t.id = o.task_id
      WHERE o.id IN (${keys.map(() => '?').join(', ')})
        AND o.completed_at IS NULL AND o.is_cancelled = 0 AND t.is_active = 1`,
    [...keys],
  );
  return new Set(rows.map((row) => row.id));
}

export async function getTask(db: SQLiteDatabase, taskId: Uuid): Promise<Task | null> {
  const row = await db.getFirstAsync<TaskRow>('SELECT * FROM tasks WHERE id = ?', [taskId]);
  return row ? toTask(row) : null;
}

// Mirrors the backend TaskFilter: only one-time tasks count as "completed"; recurring
// tasks stay open while active because each occurrence is completed separately.
const COMPLETED_ONE_TIME = `(t.recurrence IS NULL AND EXISTS (
  SELECT 1 FROM occurrences c WHERE c.task_id = t.id AND c.completed_at IS NOT NULL
))`;

const STATUS_CONDITIONS: Record<TaskStatusFilter, readonly string[]> = {
  open: ['t.is_active = 1', `NOT ${COMPLETED_ONE_TIME}`],
  completed: ['t.is_active = 1', COMPLETED_ONE_TIME],
  archived: ['t.is_active = 0'],
};

export async function listTasks(
  db: SQLiteDatabase,
  filters: TaskListFilters,
): Promise<TaskListItem[]> {
  const conditions: string[] = [...STATUS_CONDITIONS[filters.status]];
  const params: SQLiteBindValue[] = [];

  if (filters.search.trim()) {
    conditions.push('(t.title LIKE ? OR t.description LIKE ?)');
    const pattern = `%${filters.search.trim()}%`;
    params.push(pattern, pattern);
  }
  if (filters.categoryId) {
    conditions.push('t.category_id = ?');
    params.push(filters.categoryId);
  }
  if (filters.priority) {
    conditions.push('t.priority = ?');
    params.push(filters.priority);
  }

  const rows = await db.getAllAsync<TaskRow & { is_completed: number }>(
    `SELECT t.*, ${COMPLETED_ONE_TIME} AS is_completed FROM tasks t
     WHERE ${conditions.join(' AND ')}
     ${TASK_LIST_ORDER}`,
    params,
  );
  return rows.map((row) => ({ ...toTask(row), isCompleted: row.is_completed === 1 }));
}

export async function listCategories(db: SQLiteDatabase): Promise<Category[]> {
  return db.getAllAsync<Category>('SELECT * FROM categories ORDER BY name COLLATE NOCASE');
}

// ------------------------------------------------------------ writes of server data

function taskRowValues(task: Task): SQLiteBindValue[] {
  return [
    task.id,
    task.title,
    task.description,
    task.category,
    task.priority,
    task.difficulty,
    task.due_date,
    task.due_time,
    JSON.stringify(task.reminders),
    task.timezone,
    task.is_active ? 1 : 0,
    task.recurrence ? JSON.stringify(task.recurrence) : null,
    task.schedule_version,
    task.created_at,
    task.updated_at,
  ];
}

const UPSERT_TASK = `INSERT OR REPLACE INTO tasks (${TASK_COLUMNS.join(', ')})
  VALUES (${TASK_COLUMNS.map(() => '?').join(', ')})`;

const UPSERT_OCCURRENCE = `INSERT OR REPLACE INTO occurrences
  (id, task_id, scheduled_for, due_at, is_cancelled, completion_id, completed_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

export async function upsertTask(db: SQLiteDatabase, task: Task): Promise<void> {
  await db.runAsync(UPSERT_TASK, taskRowValues(task));
}

export async function upsertOccurrence(db: SQLiteDatabase, occurrence: LocalOccurrence) {
  await db.runAsync(UPSERT_OCCURRENCE, [
    occurrence.id,
    occurrence.task,
    occurrence.scheduled_for,
    occurrence.due_at,
    occurrence.is_cancelled ? 1 : 0,
    occurrence.completion_id,
    occurrence.completed_at,
    occurrence.updated_at,
  ]);
}

/** A task's local occurrence rows, for planning an offline schedule edit. */
export async function getLocalOccurrenceRows(
  db: SQLiteDatabase,
  taskId: Uuid,
): Promise<LocalOccurrenceRow[]> {
  const rows = await db.getAllAsync<{ id: string; scheduled_for: string | null; done: number }>(
    'SELECT id, scheduled_for, completed_at IS NOT NULL AS done FROM occurrences WHERE task_id = ?',
    [taskId],
  );
  return rows.map((row) => ({
    id: row.id,
    scheduled_for: row.scheduled_for,
    completed: row.done === 1,
  }));
}

export async function deleteOccurrences(db: SQLiteDatabase, ids: readonly string[]): Promise<void> {
  for (const id of ids) await db.runAsync('DELETE FROM occurrences WHERE id = ?', [id]);
}

export async function moveOccurrence(
  db: SQLiteDatabase,
  from: string,
  to: string,
  scheduledFor: IsoDate,
): Promise<void> {
  await db.runAsync('UPDATE occurrences SET id = ?, scheduled_for = ? WHERE id = ?', [
    to,
    scheduledFor,
    from,
  ]);
}

/**
 * The server says these tasks' occurrences changed wholesale (schedule revision): drop
 * the local rows except ones with pending operations, before the feed's rows are upserted.
 */
export async function deleteTaskOccurrences(
  db: SQLiteDatabase,
  taskIds: readonly Uuid[],
  keepIds: ReadonlySet<string>,
): Promise<void> {
  for (const taskId of taskIds) {
    const rows = await db.getAllAsync<{ id: string }>(
      'SELECT id FROM occurrences WHERE task_id = ?',
      [taskId],
    );
    await deleteOccurrences(
      db,
      rows.map((row) => row.id).filter((id) => !keepIds.has(id)),
    );
  }
}

export async function replaceCategories(db: SQLiteDatabase, categories: Category[]) {
  await db.runAsync('DELETE FROM categories');
  for (const category of categories) {
    await db.runAsync(
      'INSERT INTO categories (id, name, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [category.id, category.name, category.color, category.created_at, category.updated_at],
    );
  }
}

/**
 * Full resync: drop local rows the server no longer has, except ones with pending edits.
 * `keepTaskIds` protects occurrences belonging to tasks that are still pending creation.
 */
export async function deleteRowsMissingFromServer(
  db: SQLiteDatabase,
  table: 'tasks' | 'occurrences',
  keepIds: Set<Uuid>,
  { keepTaskIds = new Set<Uuid>() }: { keepTaskIds?: Set<Uuid> } = {},
): Promise<void> {
  const taskColumn = table === 'tasks' ? 'id' : 'task_id';
  const rows = await db.getAllAsync<{ id: string; task_id: string }>(
    `SELECT id, ${taskColumn} AS task_id FROM ${table}`,
  );
  for (const row of rows) {
    if (keepIds.has(row.id) || keepTaskIds.has(row.task_id)) continue;
    await db.runAsync(`DELETE FROM ${table} WHERE id = ?`, [row.id]);
  }
}
