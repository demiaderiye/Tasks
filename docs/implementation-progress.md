# Implementation Progress

Resume here. Keep this file short: what exists, how it was verified, what is next.

## Phase 1 status (2026-11-12)

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Backend scaffold, settings via env, Docker PostgreSQL 17, error envelope, pagination | Done | Tests, ruff, mypy strict |
| 2 | Auth: custom email `User`, `UserSettings`, register/login/refresh/logout (JWT rotation + blacklist), throttling, profile | Done | `tests/test_accounts.py` |
| 3 | Categories, task CRUD/archive, filters, pagination | Done | `test_categories.py`, `test_tasks_api.py` |
| 4 | Recurrence (pure), occurrence materialization window, rule-change semantics, DST/timezone handling | Done | `test_recurrence.py`, `test_scheduling.py` |
| 5 | Completion/reopen service, idempotency, eligibility, events, history, Today endpoint | Done | `test_completion.py`, `test_today.py`, `test_occurrence_state.py` |
| 6 | Sync: idempotent operation log, conflicts, change feed with cursor | Done | `test_sync.py` |
| 7 | Mobile: Expo SDK 58 app, auth, SQLite cache, outbox, sync engine, all Phase 1 screens | Done | Jest (pure logic + components), tsc, ESLint, Prettier, expo-doctor; manual run on Android emulator |
| 8 | CI (GitHub Actions backend + mobile), docs | Done | Workflows written; not yet run on GitHub |

Latest local results: backend **135 tests pass**, ruff/format/mypy clean, OpenAPI schema
validates with zero warnings, no missing migrations. Mobile **40 tests pass**, tsc/ESLint
(0 warnings)/Prettier clean, expo-doctor 20/20. A scripted HTTP smoke test against a real
`runserver` (register → recurring task → today → complete → retry → sync → logout →
refresh rejected) passed.

Android emulator run (API 36 debug build against local `runserver`, 2026-11-12), each step
checked in the UI and in the database: register (device timezone captured) → create daily
task (30-day window synced) → complete → go offline → reopen + create task offline (banner
shows 2 queued changes) → reconnect (auto-sync, all 4 sync operations `applied`, completion
row kept with `reopened_at`) → details + history → edit → archive → Archived filter →
restore → create category → sign out (refresh token blacklisted) → sign in (data restored
from server). Found and fixed: `Button` lacked an accessibility label, so Android kept a
stale "busy" description after loading ended.

## Key decisions made during implementation

- Backend dependencies: `pyproject.toml` holds the ranges; `requirements.txt` (runtime) and
  `requirements-dev.txt` (runtime + tools) are hashed pins generated with `pip-tools`. CI
  and local setup install from the pins (docs/development.md → Dependencies).

- Conditional-logic rules (user-level coding practices §10) applied: single-value dispatch uses `match` /
  `switch` closed with `assert_never` / `assertNever` (`src/lib/assertNever.ts`), plain
  mappings use lookup tables keyed by the full union, and unexpected values fail loudly
  (e.g. a monthly `RecurrencePattern` without `month_day` raises instead of matching
  nothing).

- Archive state travels inside `task.update` sync operations (`changes.is_active`) so a
  device can never conflict with its own queued edits. REST keeps `/archive/` and
  `/unarchive/`.
- Task schedule type (one-time vs recurring) is immutable after creation.
- "Today" uses the user's current timezone; `Task.timezone` only anchors `due_at`.
- Docker PostgreSQL is exposed on **5433** (a native PostgreSQL may already own 5432).
- `django-stubs-ext` is a runtime dependency so Django generics (e.g. `ModelAdmin[Task]`)
  are subscriptable for strict typing.
- Template `LICENSE` from `create-expo-app` (Expo's copyright) was removed; choose a
  project license before publishing.

## Not verified / known gaps

- Android builds on Windows need SDK CMake 3.31+ (`cmake.dir` in `android/local.properties`)
  because of long paths; see docs/development.md.
- Not exercised on a device: a physical Android phone, TalkBack end-to-end, the date/time
  pickers, a sync conflict (`stale_update`) from two devices, release (non-debug) builds.
- GitHub Actions workflows have not run yet (no push performed).
- iOS was not built or run (Windows host).
- Notifications are stored as preferences only; no push/local notifications yet
  (Expo Notifications deferred until reminder features are designed).
- Category management is online-only; tasks created offline can only use already-synced
  categories.
- Offline-created recurring tasks get occurrences after their first sync.
- `extend_occurrence_windows` must be scheduled (cron) in deployed environments.

## Next steps

1. Exercise the remaining device gaps above (two-device conflict, pickers, physical phone)
   using the **Untested** items in docs/manual-testing.md.
2. Push to GitHub and confirm both CI workflows pass.
3. Phase 2 design: `apps.progression` (Character, XP/level config, RewardGrant keyed by
   `TaskCompletion.id`) subscribing to `apps.tasks.events` — see docs/architecture.md §6.
4. Reminders via Expo Notifications using `UserSettings.daily_reminder_time`.
