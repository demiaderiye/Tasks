# Data Model — Phase 1

All timestamps are timezone-aware (UTC in the database). User-owned domain rows use UUID
primary keys so the mobile client can create them offline with stable identities.

```
User 1─1 UserSettings
User 1─* TaskCategory
User 1─* Task *─0..1 TaskCategory          (SET NULL on category delete)
Task 1─0..1 TaskRecurrenceRule             (absent = one-time task)
Task 1─* TaskOccurrence 1─* TaskCompletion (append-only history)
User 1─* SyncOperation                     (idempotency log)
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
| `Task` | `user`, `category?`, `title`, `description`, `priority` (1–4), `difficulty` (1–5), `due_date?` (one-time only), `due_time?`, `timezone`, `is_active` | Checks: difficulty range, priority values, non-empty title. Indexes `(user, is_active)`, `(user, updated_at)`. |
| `TaskRecurrenceRule` | `task` (PK, 1:1), `frequency`, `interval`, `weekdays[]`, `month_day?`, `start_date`, `end_date?`, `generated_until` | Checks: interval 1–99, end ≥ start, weekly ⇒ weekdays ⊆ 0..6 and non-empty, monthly ⇒ month_day 1–31. |
| `TaskOccurrence` | `task`, `scheduled_for?` (local date; NULL = undated one-time), `due_at?`, `is_cancelled` | Partial unique `(task, scheduled_for) WHERE NOT is_cancelled` with `NULLS NOT DISTINCT`. Indexes on `scheduled_for`, `updated_at`. |
| `TaskCompletion` | `occurrence`, `completed_at`, `source` (`online`/`offline_sync`), `reopened_at?` | Partial unique `(occurrence) WHERE reopened_at IS NULL` — one active completion. |

## sync

| Model | Key fields | Constraints |
|---|---|---|
| `SyncOperation` | `user`, `operation_id` (client UUID), `operation_type`, `status`, `result` (JSON) | Unique `(user, operation_id)`. |

## Decisions

- **Ownership:** categories and tasks reference `user` directly; recurrence rules,
  occurrences and completions are reached through their task. Every selector filters by
  the requesting user; related objects in input (e.g. `category`) are resolved through
  user-scoped querysets.
- **Deletion:** tasks are archived (`is_active=false`), never deleted, so completion
  history is preserved. Cascades fire only on account deletion. Category deletion detaches
  tasks and bumps their `updated_at` so offline clients see the change.
- **Derived, not stored:** completion state is derived from `TaskCompletion` (single source
  of truth). The occurrence's `updated_at` is touched on complete/reopen solely so the
  sync change feed includes it.
- **Deliberate denormalization:** `Task.timezone` copies the user's timezone when the
  schedule is set, so `due_at` values stay deterministic if the user later changes it.
  `TaskRecurrenceRule.generated_until` is materialization bookkeeping.
- **Tombstones:** rule changes cancel occurrences rather than deleting them, so offline
  clients learn about removals through the change feed.
- **No RPG tables in Phase 1.** `TaskCompletion.id` is the stable key a future
  `RewardGrant` will reference.

## Mobile SQLite cache

Mirrors the API shapes: `categories`, `tasks` (recurrence as JSON), `occurrences`
(`completed_at` set + `completion_id` NULL = completed offline, not yet synced), `outbox`
(queued operations, `in_flight` flag), `meta` (sync cursor, cached profile). Schema
migrations use `PRAGMA user_version` (`mobile/src/storage/database.ts`). `tasks.updated_at`
always holds the server's version stamp — the base for conflict detection.
