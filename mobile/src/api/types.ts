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
  /** Local time of day (HH:MM[:SS]) to remind on each occurrence's date. */
  reminder_time: string | null;
  /** Remind again every N minutes until completed; null = remind once. */
  reminder_repeat_interval_minutes: number | null;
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
  /** Server-confirmed reward (complete) or reversal (reopen); absent before Phase 2. */
  rewards?: RewardSummary | null;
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

// --- Progression (Phase 2). Everything here is computed by the server. ---

export const ATTRIBUTES = ['strength', 'intelligence', 'dexterity', 'vitality'] as const;
export type Attribute = (typeof ATTRIBUTES)[number];
export type AttributeValues = Record<Attribute, number>;

export interface LevelProgress {
  level: number;
  total_xp: number;
  /** XP earned since reaching the current level. */
  xp_into_level: number;
  /** XP needed to advance from the current level; null at the maximum level. */
  xp_required_for_next_level: number | null;
  is_max_level: boolean;
}

export interface CatalogEntry {
  key: string;
  name: string;
  description: string;
}

export interface CharacterClassDefinition extends CatalogEntry {
  focus: Attribute[];
  starting_attributes: AttributeValues;
}

export interface Catalog {
  classes: CharacterClassDefinition[];
  attributes: CatalogEntry[];
  skills: CatalogEntry[];
  /** Trained by tasks whose category maps to no skill. */
  default_skill: string;
}

export interface SkillStanding {
  skill: string;
  name: string;
  progress: LevelProgress;
}

export interface CharacterSheet {
  id: Uuid;
  name: string;
  character_class: string;
  ruleset_version: number;
  progress: LevelProgress;
  gold: number;
  unspent_attribute_points: number;
  attributes: AttributeValues;
  max_attribute_value: number;
  skills: SkillStanding[];
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface RewardSkillXp {
  skill: string;
  skill_xp: number;
}

/** One reward ledger entry; reversals carry negative amounts. */
export interface RewardSummary {
  id: Uuid;
  kind: 'grant' | 'reversal';
  character_xp: number;
  gold: number;
  skill_xp: RewardSkillXp[];
  level_before: number;
  level_after: number;
  leveled_up: boolean;
  attribute_points_awarded: number;
  created_at: IsoDateTime;
}

export interface RewardHistoryEntry extends RewardSummary {
  task_id: Uuid | null;
  task_title: string | null;
  completed_at: IsoDateTime | null;
}

export interface CategorySkills {
  category: Uuid;
  skills: string[];
}
