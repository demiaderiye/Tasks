# Data Model

All timestamps are timezone-aware (UTC in the database). User-owned domain rows use UUID
primary keys so the mobile client can create them offline with stable identities.

```
User 1─1 UserSettings
User 1─* TaskCategory
User 1─* Task *─0..1 TaskCategory          (SET NULL on category delete)
Task 1─* TaskSchedule                      (ordered versions, exactly one current)
Task 1─* TaskReminder                      (reminder rules; replaced as a set)
Task 1─* TaskCompletion *─1 TaskSchedule   (append-only; version that generated it)
Occurrences are virtual: computed from schedule versions, never stored.
User 1─* StreakRecord *─0..1 Task          (longest run per streak; current is derived)
User 1─* SyncOperation                     (idempotency log)
```

## accounts

| Model | Key fields | Notes |
|---|---|---|
| `User` (`AbstractUser`) | `email` (unique, login), `display_name` | `username`, `first_name`, `last_name` removed. Emails stored lowercased. |
| `UserSettings` | `user` (PK, 1:1), `timezone` (IANA, validated) | Created atomically with the user. Notification preferences are device-local (architecture §4a). |

## tasks

| Model | Key fields | Constraints / indexes |
|---|---|---|
| `TaskCategory` | `user`, `name`, `color` (`#RRGGBB`) | Unique `(user, lower(name))`; check color regex. |
| `Task` | `user`, `category?`, `title`, `description`, `priority` (1–4), `difficulty` (1–5), `is_active` | Checks: difficulty range, priority values, non-empty title. Indexes `(user, is_active)`, `(user, updated_at)`. The API's `due_date`/`due_time`/`timezone`/`recurrence` describe the current schedule version. |
| `TaskReminder` | `id` (UUID, client-suppliable), `task`, `minutes_before?` (0–10080), `time_of_day?` | Exactly one anchor (check); offset range (check); unique `(task, minutes_before)` and `(task, time_of_day)`. Ordered offsets first (largest first), then times. Replaced as a set with the task. |
| `TaskSchedule` | `task`, `version`, `kind` (`one_time`/`recurring`), `timezone`, `due_time?`, `due_date?` (one-time), `frequency`/`interval`/`weekdays[]`/`month_day?`/`start_date`/`end_date?` (recurring), `effective_from`, `effective_until?`, `created_at` | Unique `(task, version)`; partial unique `(task) WHERE effective_until IS NULL` (one current); **exclusion constraint**: `daterange(effective_from, effective_until, '[)')` never overlaps per task (btree_gist); fields must match kind; interval 1–99, end ≥ start, weekly weekdays, monthly day. Immutable except `effective_until`. |
| `TaskCompletion` | `task`, `schedule`, `occurrence_key` (`YYYY-MM-DD` or `undated:<segment>`), `scheduled_for?`, `completed_at`, `source` (`online`/`offline_sync`), `reopened_at?` | Partial unique `(task, occurrence_key) WHERE reopened_at IS NULL` — one active completion per logical instance. Indexes `(task, scheduled_for)`, `updated_at`. |
| `StreakRecord` | `user`, `kind` (`task`/`daily`), `task?`, `longest`, `longest_reached_on?`, `updated_at` | Unique `(user, kind, task)` with NULLs not distinct; task set ⇔ kind `task`. Raised (never lowered) in the completion transaction; current streaks are derived, never stored. |

`Task.archived_at` (set when archived, cleared on restore) tells daily streaks which days
an archived task still counted for.

## sync

| Model | Key fields | Constraints |
|---|---|---|
| `SyncOperation` | `user`, `operation_id` (client UUID), `operation_type`, `status`, `result` (JSON) | Unique `(user, operation_id)`. |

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
  Upcoming lists and the weekly completion rate are computed the same way; no table holds
  them.
- **Self-describing history:** each completion stores its key, date and schedule
  version, so history never depends on recomputing a current rule.
- **Deliberate denormalization:** each schedule version copies the user's timezone when
  it is created, so `due_at` values stay deterministic if the user later changes it.
- **Migration from materialized occurrences** (tasks 0003-0005): every task got schedule
  version 1 describing its *current* schedule (earlier in-place rule edits were never
  stored and cannot be reconstructed); every completion kept its id, timestamps and
  reopen state and gained its key and date from the occurrence it was recorded against.
- **Retiring the RPG schema (tasks 0007–0008, 2026-12-02):** 0007 adds the user-keyed
  `StreakRecord` (constraint names differ from the RPG table's, which can still exist on
  a copied database). 0008 is a one-time format change for databases copied from the RPG
  project: it carries each user's best longest-streak values over from the
  character-keyed records and drops every `progression_*` table. On a fresh database it
  does nothing. Irreversible on a copied database (unapplying is a no-op).
- **Retiring legacy occurrences (tasks 0009, 2026-12-03):** drops
  `TaskCompletion.legacy_occurrence` and the `LegacyTaskOccurrence` table (the frozen
  materialized rows 0005 kept for resolving old clients' IDs). Completions already carry
  their key, date and version, so no history is lost; tasks, schedules, completions,
  streak records and sync records are untouched. Reversing recreates the empty table only.
- **Data changes in migrations:** tasks 0004 and 0008 are one-time format changes needed
  to evolve the schema. No migration seeds reference data, and nothing writes data at
  startup.

## Mobile SQLite cache

Mirrors the API shapes: `categories`, `tasks` (recurrence and reminder rules as JSON), `occurrences`
keyed by occurrence key (`completed_at` set + `completion_id` NULL = completed offline,
not yet synced), `outbox`
(queued operations, `in_flight` flag), `meta` (sync cursor, cached profile, read-only
copy of the streak summary with its fetch time). The database file is `task-app.db`. Schema
migrations use `PRAGMA user_version` (`mobile/src/storage/database.ts`). `tasks.updated_at`
always holds the server's version stamp — the base for conflict detection. Schema v4
(Phase 3) moved each task's `reminder_time` into a `reminders` rule list, dropped the
repeat interval, and rewrote queued task operations the same way. Notification
identifiers and delivery preferences are not in SQLite: the OS holds pending
notifications and the preferences live in the secure store.
