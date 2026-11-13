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
  Uuid,
} from '@/api/types';

import { resolveState, type OccurrenceFacts } from './occurrenceState';

export type LocalOccurrence = Omit<Occurrence, 'state'>;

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
  timezone: string;
  is_active: number;
  recurrence: string | null;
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
  'timezone',
  'is_active',
  'recurrence',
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
    timezone: row.timezone,
    is_active: row.is_active === 1,
    recurrence: row.recurrence ? (JSON.parse(row.recurrence) as Recurrence) : null,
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
     ORDER BY o.scheduled_for, t.priority DESC, t.title`,
    [today],
  );
  const entries = rows.map((row) => toEntry(row, today));
  return {
    dueToday: entries.filter((entry) => entry.occurrence.scheduled_for === today),
    overdue: entries.filter((entry) => entry.state === 'overdue'),
  };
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

export async function getOccurrenceEntry(
  db: SQLiteDatabase,
  occurrenceId: Uuid,
  today: IsoDate,
): Promise<OccurrenceEntry | null> {
  const row = await db.getFirstAsync<JoinedRow>(`${JOINED_SELECT} WHERE o.id = ?`, [occurrenceId]);
  return row ? toEntry(row, today) : null;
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
     ORDER BY t.priority DESC, t.created_at DESC`,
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
    task.timezone,
    task.is_active ? 1 : 0,
    task.recurrence ? JSON.stringify(task.recurrence) : null,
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
