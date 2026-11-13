# Architecture — Phase 1 (Task Management Foundation)

## 1. Overview

```
mobile (Expo/React Native, offline-first)          backend (Django + DRF)
┌───────────────────────────────┐   HTTPS/JSON   ┌────────────────────────────┐
│ Screens (expo-router)         │  /api/v1/...   │ views (thin)               │
│   └ hooks (TanStack Query)    │ ─────────────▶ │   └ serializers (validate) │
│       └ local repository      │                │   └ services (rules, tx)   │
│           (expo-sqlite)       │                │   └ selectors (reads)      │
│       └ sync engine ──────────┼── POST /sync ─▶│ models + PG constraints    │
└───────────────────────────────┘                └────────────────────────────┘
```

Backend apps:

| App | Responsibility |
|---|---|
| `apps.accounts` | Custom `User` (email login), `UserSettings`, registration/JWT auth, profile |
| `apps.tasks` | Categories, tasks, recurrence, occurrences, completion, task history |
| `apps.sync` | Offline operation intake (`SyncOperation` idempotency log) and change feed |
| `apps.core` | Cross-cutting API plumbing only: error envelope, domain exception base, pagination |

`apps.sync` depends on `apps.tasks` services; `apps.tasks` never imports `apps.sync`.
Future RPG apps (`apps.progression`, ...) will depend on `apps.tasks` only through the
completion event contract (§6).

## 2. Key decisions

| Decision | Rationale / tradeoff |
|---|---|
| Django 5.2 LTS, DRF, PostgreSQL 17 | LTS support window to 2028; PG partial unique indexes and array fields used for invariants. |
| Custom `User` (`AbstractUser`, email as login) | Django recommends a custom user from day one; swapping later is a painful migration. |
| JWT via `djangorestframework-simplejwt` with refresh rotation + blacklist | Stateless access tokens suit mobile; rotation + blacklist give real logout and stolen-refresh mitigation. Tokens kept in `expo-secure-store`. |
| UUID primary keys for user-owned domain rows | Clients create tasks offline with stable IDs; no enumerable IDs. |
| Occurrences materialized in a bounded window | Unbounded generation is impossible; virtual-only occurrences give no stable IDs for completion/rewards. |
| No materialization in GET requests | Rule: GET never mutates. Window extension runs on task writes, on `POST /sync/`, and via the `extend_occurrence_windows` management command (cron). |
| Completion state derived from `TaskCompletion`, not stored on the occurrence | One source of truth, no drift. A single selector annotates state; history is append-only. |
| Optimistic concurrency for offline edits | Updates carry `base_updated_at`; stale updates are rejected as conflicts and the server copy wins. Never silently overwrites newer server data. |
| Django signals (`on_commit`) as the completion event contract | Reuses a framework mechanism; no broker. Zero receivers in Phase 1. |
| Categories are online-only to manage | Keeps the offline op set small for the MVP; categories are read offline. |
| Task schedule type is immutable | Switching one-time ⇄ recurring would leave old occurrences with ambiguous meaning; users create a new task instead. Recurrence parameters and due dates remain editable. |
| "Today" = the user's *current* timezone | Today lists, eligibility and window extension follow `UserSettings.timezone`; `Task.timezone` only anchors `due_at`. |
| Mobile UI reads only SQLite | One data path online and offline; TanStack Query wraps local reads (`networkMode: 'always'`) and is invalidated after each sync. |

## 3. Scheduling and recurrence semantics

- Every task has a **schedule**: one-time (no `TaskRecurrenceRule`) or recurring (has one).
- All schedule arithmetic is on **local dates** in the task's IANA `timezone`, captured
  from the user's settings when the task is created or its schedule is changed. Changing
  the user's timezone later does not shift existing tasks (deterministic history).
- `due_time` (optional) is combined with each local date to form `due_at`, an aware UTC
  datetime. DST: local dates are DST-agnostic; for a `due_time` inside a spring-forward
  gap, Python's zoneinfo (PEP 495, `fold=0`) resolves it to the post-transition instant.
- Frequencies:
  - `daily`, every `interval` days from `start_date`.
  - `weekly`, on the selected `weekdays` (Mon=0..Sun=6), every `interval` weeks, weeks
    counted from the week containing `start_date`. "Selected weekdays" = weekly, interval 1.
  - `monthly`, on `month_day` every `interval` months from `start_date`'s month; in months
    shorter than `month_day` the occurrence falls on the last day of the month.
  - `end_date` (inclusive) is optional.
- **Window:** occurrences exist from the task's start up to `today + OCCURRENCE_WINDOW_DAYS`.
  `generated_until` on the rule records progress; extension resumes from the day after it,
  so days the user was away are backfilled and show as *missed* rather than disappearing.
  Generation never starts before the day the schedule was created/changed.
- **Uniqueness:** `(task, scheduled_for)` is unique; generation uses `bulk_create(ignore_conflicts=True)`,
  so concurrent extension cannot duplicate.
- **Rule changes:** past occurrences and completed occurrences are never touched. Pending
  occurrences from today onward that the new rule no longer produces are *cancelled*
  (`is_cancelled=True`, a sync-friendly tombstone); dates the new rule produces are created
  or un-cancelled.
- **One-time tasks** have exactly one live occurrence (`scheduled_for` = due date, or `NULL`
  when undated). Editing the due date moves that occurrence in place, keeping its ID.

### Occurrence states (derived, relative to "today" in the task's timezone)

| State | Rule |
|---|---|
| `completed` | Has an active (not reopened) completion |
| `cancelled` | `is_cancelled` |
| `upcoming` | Pending, `scheduled_for` > today |
| `due_today` | Pending, `scheduled_for` = today |
| `unscheduled` | Pending one-time task with no due date |
| `overdue` | Pending, `scheduled_for` < today, and no later non-cancelled occurrence of the same task is on/before today |
| `missed` | Pending recurring occurrence superseded by a later occurrence on/before today |

**Completion eligibility:** task active, occurrence not cancelled, and either one-time (may
be completed early or late), or recurring with state `due_today`/`overdue` as of the local
date of `completed_at`. Missed occurrences are history and cannot be completed. Offline
completions may be backdated at most `MAX_COMPLETION_BACKDATE`.

**Reopen** is allowed when the occurrence would again be eligible for completion. Reopening
marks the completion `reopened_at`; it is never deleted.

## 4. Offline synchronization (MVP)

- The mobile UI reads **only** from SQLite. Writes go to SQLite immediately and append a
  pending operation (client-generated `operation_id` UUID) to a local outbox.
- `POST /api/v1/sync/` sends `{cursor, operations[]}` and receives
  `{results[], changes, cursor}`. Operations are applied in order, each in its own
  transaction, through the same serializers and services as the REST endpoints.
- **Idempotency:** `SyncOperation(user, operation_id)` is unique. A replayed operation returns
  the stored result without re-applying.
- **Operation types:** `task.create`, `task.update`, `occurrence.complete`,
  `occurrence.reopen`. Archiving travels inside `task.update` as `changes.is_active`, so
  every change to one task coalesces into a single queued operation (an archive followed
  by an edit would otherwise make the device conflict with itself, because the archive
  bumps `updated_at`).
- **Conflict rules:**
  - `task.update` carries `base_updated_at`; if the server row is newer → `conflict`, not
    applied; the client replaces its local row with the server copy and tells the user.
  - Outbox coalescing: offline edits (including archive state) of the same task merge into
    one pending op (or into a pending `task.create`); complete followed by reopen of the
    same occurrence cancels out. Entries already in flight are never merged into; when
    their result arrives, later pending updates are rebased onto the returned
    `updated_at` because they were made on top of that change.
  - Completing an already completed occurrence / reopening an open one → `applied` no-op
    returning current state (idempotent by meaning, not only by operation ID).
  - Business-rule failures → `rejected` with an error code; the client rolls back the
    local change.
- **Change feed:** categories are returned in full (small, bounded set). Tasks and occurrences
  changed since `cursor` (`updated_at`), occurrences limited to `SYNC_OCCURRENCE_LOOKBACK_DAYS`
  of history. The cursor is taken *before* reading, minus a small overlap; upserts are
  idempotent, so overlap is harmless and no committed change is skipped.
- Before building the change feed the server extends the user's occurrence windows
  (a POST, so mutation is allowed).
- Offline-created recurring tasks get occurrences after their first sync; offline-created
  one-time tasks send a client `occurrence_id` so they can be completed offline.
- **No rewards are computed on the client** — not now, not in later phases.

## 5. Testing and quality

- Backend: pytest + pytest-django against PostgreSQL (constraints are part of the contract),
  factory_boy fixtures, time frozen with `time-machine` for date/DST tests. Pure recurrence
  functions tested without the DB. Ruff lint + format, mypy (django-stubs).
- Mobile: TypeScript strict, ESLint, Prettier, Jest (`jest-expo`) + React Native Testing Library.
  Pure logic (occurrence state, outbox coalescing, sync result application) is tested in isolation.
- CI: GitHub Actions jobs for backend (PG service) and mobile.

## 6. Future RPG integration boundary

- **Stable identifiers:** `TaskCompletion.id` (UUID) is the unit of reward. A Phase 2
  `RewardGrant` will have a unique FK/UUID to it, making reward processing idempotent.
- **Event contract** (`apps/tasks/events.py`): `task_completed` and `task_completion_reopened`
  Django signals, sent with frozen dataclasses after commit:
  `TaskCompletedEvent(completion_id, occurrence_id, task_id, user_id, difficulty, category_id, completed_at, scheduled_for)`.
  The progression app subscribes; task code never imports progression code.
- **Reopen semantics:** a reopened completion is an explicit event, so progression can
  reverse or hold rewards — the history row remains.
- **Category → skill mapping** will be a separate configuration table owned by progression,
  keyed by category ID; categories carry no RPG fields.
- **Difficulty** (1–5) is stored on the task; any XP/gold math lives in progression config,
  never in `apps.tasks`.
- **Godot client** uses the same versioned `/api/v1/` endpoints and JWT auth.
- **Gameplay config** lives in `apps/tasks/config.py` (scheduling rules) and future
  `apps/progression/config.py`; environment config lives in `config/settings.py` via env vars.
