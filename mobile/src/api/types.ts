/**
 * API data transfer types. Field names deliberately mirror the backend's snake_case wire
 * format: the local SQLite cache stores the same shapes, so no mapping layer is needed.
 */

import { ATTRIBUTES, FREQUENCIES, PRIORITIES } from './generatedDefinitions';

export type Uuid = string;
/** Calendar date, YYYY-MM-DD. */
export type IsoDate = string;
/** ISO 8601 timestamp with offset. */
export type IsoDateTime = string;

// Finite values owned by the backend (generated); re-exported so callers import types here.
export { ATTRIBUTES, FREQUENCIES, PRIORITIES };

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

// --- Progression. Everything here is computed by the server; the client only renders. ---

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

export interface AttributeDefinition extends CatalogEntry {
  key: Attribute;
  /** Short label for compact displays, e.g. "STR". */
  abbreviation: string;
}

export interface ItemCategoryDefinition {
  key: string;
  name: string;
  /** Ionicons name, shown for items without art of their own. */
  icon: string;
}

export interface SkillDefinition extends CatalogEntry {
  /** Governing attribute. */
  attribute: Attribute;
  icon: string;
}

export interface CharacterClassDefinition extends CatalogEntry {
  primary_attributes: Attribute[];
  starting_attributes: AttributeValues;
  proficient_skills: string[];
  preferred_weapons: string[];
  /** Granted and equipped on creation, including the class's starting outfit. */
  starting_items: string[];
  combat_role: string;
  theme_color: string;
}

/**
 * Art layer -> option (null = nothing on that layer), plus `hair_color`. As received from
 * the server or cache; render it through `sanitizeAppearance`, never directly.
 */
export type Appearance = Record<string, string | null>;

export interface ItemDefinition extends CatalogEntry {
  category: string;
  rarity: string;
  slot: string | null;
  weapon_category: string | null;
  stackable: boolean;
  max_stack: number;
  gold_value: number;
  modifiers: Partial<AttributeValues>;
  /**
   * Art while equipped: layer position -> outfit piece or base option, or null to hide
   * that base clothing layer (e.g. {shoes: '3'}, {top: 'high_knight.undershirt', ...}).
   */
  appearance: Record<string, string | null>;
  /** Outfit set the item belongs to (`Catalog.item_sets`), if any. */
  item_set: string | null;
}

export interface ItemSetDefinition extends CatalogEntry {
  /** The class that starts with this set, or null for sets found in chests. */
  character_class: string | null;
}

export interface RarityDefinition {
  key: string;
  name: string;
  color: string;
  rank: number;
}

export interface ChestOdds {
  item: string;
  weight: number;
  /** Chance per roll, rounded to 0.1%. */
  chance_percent: number;
}

export interface ChestDefinition extends CatalogEntry {
  gold_cost: number;
  rolls: number;
  version: number;
  odds: ChestOdds[];
}

export interface StreakMilestone {
  length: number;
  gold: number;
}

export interface ReturnBonusRules {
  inactivity_days: number;
  multiplier: number;
  completions: number;
  duration_hours: number;
  cooldown_days: number;
  max_bonus_gold: number;
}

export interface Catalog {
  classes: CharacterClassDefinition[];
  attributes: AttributeDefinition[];
  skills: SkillDefinition[];
  /** Trained by tasks whose category maps to no skill. */
  default_skill: string;
  proficiency_bonus: number;
  appearance_version: number;
  rarities: RarityDefinition[];
  slots: { key: string; name: string }[];
  items: ItemDefinition[];
  item_categories: ItemCategoryDefinition[];
  item_sets: ItemSetDefinition[];
  chests: ChestDefinition[];
  streak_milestones: { task: StreakMilestone[]; daily: StreakMilestone[] };
  return_bonus: ReturnBonusRules;
}

export interface SkillStanding {
  skill: string;
  name: string;
  attribute: Attribute;
  proficient: boolean;
  /** Effective attribute // 2 + level + proficiency. */
  effective_value: number;
  progress: LevelProgress;
}

export interface ReturnBonus {
  id: Uuid;
  granted_at: IsoDateTime;
  expires_at: IsoDateTime;
  multiplier: number;
  completions_total: number;
  completions_used: number;
  completions_remaining: number;
  max_bonus_gold: number;
  bonus_gold_awarded: number;
}

export interface CharacterSheet {
  id: Uuid;
  name: string;
  character_class: string;
  ruleset_version: number;
  appearance: Appearance;
  appearance_version: number;
  progress: LevelProgress;
  gold: number;
  unspent_attribute_points: number;
  /** Base values (what allocation changes). */
  attributes: AttributeValues;
  equipment_bonuses: AttributeValues;
  effective_attributes: AttributeValues;
  max_attribute_value: number;
  skills: SkillStanding[];
  return_bonus: ReturnBonus | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface InventoryItem {
  id: Uuid;
  item_key: string;
  quantity: number;
  /** '' when not equipped. */
  equipped_slot: string;
  source: string;
  created_at: IsoDateTime;
}

export interface ChestOpening {
  id: Uuid;
  chest_key: string;
  chest_version: number;
  gold_cost: number;
  items: { item_key: string; quantity: number }[];
  created_at: IsoDateTime;
}

export interface ChestPurchaseResult {
  opening: ChestOpening;
  gold: number;
}

export interface StreakStatus {
  current: number;
  longest: number;
  next_milestone: StreakMilestone | null;
}

export interface TaskStreak extends StreakStatus {
  task_id: Uuid;
  task_title: string;
}

export interface StreakSummary {
  daily: StreakStatus;
  tasks: TaskStreak[];
}

export interface RewardSkillXp {
  skill: string;
  skill_xp: number;
}

/** One ledger entry; reversals and spending carry negative amounts. */
export interface RewardSummary {
  id: Uuid;
  kind: 'grant' | 'reversal' | 'spend';
  source_type: 'task_completion' | 'streak_milestone' | 'chest_opening';
  character_xp: number;
  gold: number;
  /** Part of `gold` from a welcome-back bonus. */
  bonus_gold: number;
  skill_xp: RewardSkillXp[];
  level_before: number;
  level_after: number;
  leveled_up: boolean;
  attribute_points_awarded: number;
  created_at: IsoDateTime;
}

export interface RewardHistoryEntry extends RewardSummary {
  source_key: string;
  task_id: Uuid | null;
  task_title: string | null;
  completed_at: IsoDateTime | null;
  chest_key: string | null;
}

export interface CategorySkills {
  category: Uuid;
  skills: string[];
}
