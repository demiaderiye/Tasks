# Data Model

All timestamps are timezone-aware (UTC in the database). User-owned domain rows use UUID
primary keys so the mobile client can create them offline with stable identities.

```
User 1─1 UserSettings
User 1─* TaskCategory
User 1─* Task *─0..1 TaskCategory          (SET NULL on category delete)
Task 1─* TaskSchedule                      (ordered versions, exactly one current)
Task 1─* TaskCompletion *─1 TaskSchedule   (append-only; version that generated it)
Task 1─* LegacyTaskOccurrence              (frozen pre-refactor rows, old-ID resolution)
Occurrences are virtual: computed from schedule versions, never stored.
User 1─* SyncOperation                     (idempotency log)

User 1─* Character (≤1 active) 1─1 CharacterAttributes
Character 1─* SkillProgress
Character 1─* RewardGrant 1─* RewardSkillXp  (append-only ledger)
RewardGrant *─0..1 TaskCompletion           (≤1 grant + ≤1 reversal per completion)
RewardGrant (reversal) 1─1 RewardGrant (grant it reverses)
TaskCategory 1─* CategorySkill              (skills a category trains)
```

## accounts

| Model | Key fields | Notes |
|---|---|---|
| `User` (`AbstractUser`) | `email` (unique, login), `display_name` | `username`, `first_name`, `last_name` removed. Emails stored lowercased. |
| `UserSettings` | `user` (PK, 1:1), `timezone` (IANA, validated), `notifications_enabled`, `daily_reminder_time` | Created atomically with the user. |

## tasks

| Model | Key fields | Constraints / indexes |
|---|---|---|
| `TaskCategory` | `user`, `name`, `color` (`#RRGGBB`) | Unique `(user, lower(name))`; check color regex. |
| `Task` | `user`, `category?`, `title`, `description`, `priority` (1–4), `difficulty` (1–5), `reminder_time?`, `reminder_repeat_interval_minutes?`, `is_active` | Checks: difficulty range, priority values, non-empty title, repeat interval only with a reminder time and within 5–240 min. Indexes `(user, is_active)`, `(user, updated_at)`. The API's `due_date`/`due_time`/`timezone`/`recurrence` describe the current schedule version. |
| `TaskSchedule` | `task`, `version`, `kind` (`one_time`/`recurring`), `timezone`, `due_time?`, `due_date?` (one-time), `frequency`/`interval`/`weekdays[]`/`month_day?`/`start_date`/`end_date?` (recurring), `effective_from`, `effective_until?`, `created_at` | Unique `(task, version)`; partial unique `(task) WHERE effective_until IS NULL` (one current); **exclusion constraint**: `daterange(effective_from, effective_until, '[)')` never overlaps per task (btree_gist); fields must match kind; interval 1–99, end ≥ start, weekly weekdays, monthly day. Immutable except `effective_until`. |
| `TaskCompletion` | `task`, `schedule`, `occurrence_key` (`YYYY-MM-DD` or `undated:<segment>`), `scheduled_for?`, `completed_at`, `source` (`online`/`offline_sync`), `reopened_at?`, `legacy_occurrence?` | Partial unique `(task, occurrence_key) WHERE reopened_at IS NULL` — one active completion per logical instance. Indexes `(task, scheduled_for)`, `updated_at`. |
| `LegacyTaskOccurrence` | `task`, `scheduled_for?`, `due_at?`, `is_cancelled` | Frozen rows from before virtual occurrences; resolve IDs older clients still send. Only written by the old-client alias shim. |

## sync

| Model | Key fields | Constraints |
|---|---|---|
| `SyncOperation` | `user`, `operation_id` (client UUID), `operation_type`, `status`, `result` (JSON) | Unique `(user, operation_id)`. |

## progression

| Model | Key fields | Constraints / indexes |
|---|---|---|
| `Character` | `id` (UUID, client may supply), `user`, `name`, `character_class`, `is_active`, `ruleset_version`, `level`, `highest_level`, `total_xp`, `gold`, `unspent_attribute_points`, `appearance` (JSON art layer → option or null, plus `hair_color`; version 2), `appearance_version` | Partial unique `(user) WHERE is_active`; checks: XP ≥ 0, gold ≥ 0, `1 ≤ level ≤ highest_level`, class in catalog, non-empty name. |
| `CharacterAttributes` | `character` (PK, 1:1), `strength`, `dexterity`, `vitality`, `intelligence`, `wisdom`, `charisma` | Each ≥ 1. Base values only; equipment bonuses, effective values and combat stats are derived on read. |
| `SkillProgress` | `character`, `skill`, `total_xp` | Unique `(character, skill)`; XP ≥ 0; skill in catalog. Level derived from XP. Rows created on first reward. |
| `RewardGrant` | `character`, `kind` (`grant`/`reversal`/`spend`), `source_type` (`task_completion`/`streak_milestone`/`chest_opening`), `source_key`, `task_completion?`, `chest_opening?` (1:1), `reverses?` (1:1 self), `ruleset_version`, `character_xp`, `gold` (signed), `bonus_gold`, `return_bonus?`, `level_before`, `level_after`, `attribute_points_awarded`, `created_at` | Partial unique `(task_completion, source_type, source_key, kind)`; task source ⇒ completion set; milestone ⇒ completion + key; chest source ⇒ `spend` with an opening; bonus gold ⇒ bonus set; grant ⇒ amounts ≥ 0; reversal ⇒ amounts ≤ 0 and `reverses` set; spend ⇒ gold < 0, no XP. Index `(character, -created_at)`. FKs to completions use `RESTRICT`. |
| `RewardSkillXp` | `grant`, `skill`, `skill_xp` (signed) | Unique `(grant, skill)`. |
| `CategorySkill` | `category`, `skill` | Unique `(category, skill)`; cascades with the category. Only active skills can be newly mapped (validated by the serializer). |
| `InventoryItem` | `id`, `character`, `item_key`, `quantity`, `stackable` (copied from the item), `equipped_slot` (`""` = not equipped; main_hand, off_hand, head, chest, hands, waist, legs, feet, back, accessory), `source` (`starting_kit`/`chest`). Outfit pieces are ordinary items (no separate entitlement table). | Quantity ≥ 1; non-stackable ⇒ quantity 1; stacks never equipped; partial unique one stack per `(character, item_key)`; partial unique one item per `(character, equipped_slot)`. |
| `ChestOpening` | `id` (client `opening_id`), `character`, `chest_key`, `chest_version`, `gold_cost`, `created_at` | Chest key in catalog. The spend ledger entry points at it 1:1. Index `(character, -created_at)`. |
| `ChestOpeningItem` | `opening`, `item_key`, `quantity` | Audit of what was rolled; quantity ≥ 1. |
| `StreakRecord` | `character`, `kind` (`task`/`daily`), `task?`, `longest`, `longest_reached_on` | Unique `(character, kind, task)` with NULLs not distinct; task set ⇔ kind `task`. Current streaks are derived, never stored. |
| `ReturnBonus` | `character`, `triggered_by` (1:1 completion, `RESTRICT`), `granted_at`, `expires_at`, multiplier numerator/denominator, `completions_total`, `completions_used`, `max_bonus_gold`, `bonus_gold_awarded` | Uses ≤ total; awarded ≤ cap; expires after granted. |

`tasks.Task` gained `archived_at` (set when archived, cleared on restore) so daily streaks
know which days an archived task still counted for.

## Decisions

- **Ownership:** categories and tasks reference `user` directly; schedule versions and
  completions are reached through their task. Every selector filters by
  the requesting user; related objects in input (e.g. `category`) are resolved through
  user-scoped querysets.
- **Deletion:** tasks are archived (`is_active=false`), never deleted, so completion
  history is preserved. Cascades fire only on account deletion. Category deletion detaches
  tasks and bumps their `updated_at` so offline clients see the change.
- **Derived, not stored:** occurrences are computed from schedule versions; completion
  state comes from `TaskCompletion` (single source of truth). A task completed 120 times
  stores one task, its schedule versions and 120 completions, nothing for future dates.
- **Self-describing history:** each completion stores its key, date and schedule
  version, so history never depends on recomputing a current rule.
- **Deliberate denormalization:** each schedule version copies the user's timezone when
  it is created, so `due_at` values stay deterministic if the user later changes it.
- **Migration from materialized occurrences** (tasks 0003-0005): every task got schedule
  version 1 describing its *current* schedule (earlier in-place rule edits were never
  stored and cannot be reconstructed); every completion kept its id, timestamps and
  reopen state and gained its key and date from the occurrence it was recorded against.
- **Ledger-backed balances:** `Character.total_xp`/`gold` and `SkillProgress.total_xp`
  are stored for cheap reads but always equal the sum of the character's `RewardGrant`
  entries; tests assert this after every grant/reversal sequence.
- **Catalog keys, not catalog tables:** items, chests, classes, skills and appearance
  options are versioned code (`catalog.py`, `items.py`, `classes.py`); rows store keys and
  DB check constraints keep them valid. Chest openings store the chest version and cost
  they were bought at.
- **Phase 3 migration (progression 0002–0005, tasks 0006):** schema, data and constraints
  in separate steps; every Phase 2 row is kept. See docs/architecture.md §8 for the class,
  attribute and skill mapping.
- **Appearance is JSON, validated against generated art manifests:** no column per
  layer; `appearance.validated_appearance` checks every choice against
  `appearance_assets.py`, generated from the bundled art. Migration 0008 mapped the
  version 1 placeholder choices onto the art (frozen mapping tables; build and
  accessory had no art and were dropped). Outfit art is never stored in the appearance:
  equipped items draw it at render time.
- **Class outfit backfill:** migration 0009 adds the outfit item keys and the
  hands/waist/back slots (choices only). Granting existing characters their outfit is
  player-data DML, so it is the idempotent `manage.py backfill_class_outfits` command
  (inventory service `grant_missing_class_outfit`): items already owned are skipped and
  pieces are equipped only into empty slots; progression is untouched. (A draft migration
  0010 did this; it was never shared, so it was removed on 2026-11-16 and the dev
  database's applied-migration row deleted.)
- **Data changes in migrations (audit 2026-11-16):** tasks 0004 and progression 0003,
  0006 and 0008 are one-time format changes needed to evolve the schema and stay
  migrations. Progression 0005 grants starting kits to pre-Phase-3 characters (player
  data); it is kept unchanged because it is committed history, and it does nothing on a
  fresh database. No migration seeds reference data: catalogs are code, so there is
  nothing to synchronize into the database.
- **Stored vs derived levels:** `Character.level` is stored (always the ruleset level for
  `total_xp`); skill levels and all XP-within-level figures are derived on read.

## Mobile SQLite cache

Mirrors the API shapes: `categories`, `tasks` (recurrence as JSON), `occurrences`
keyed by occurrence key (`completed_at` set + `completion_id` NULL = completed offline,
not yet synced), `outbox`
(queued operations, `in_flight` flag), `meta` (sync cursor, cached profile, read-only
copies of the character sheet, catalog, inventory and streaks with their fetch time). Schema
migrations use `PRAGMA user_version` (`mobile/src/storage/database.ts`). `tasks.updated_at`
always holds the server's version stamp — the base for conflict detection.
