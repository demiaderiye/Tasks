# CLAUDE.md

Mobile-first productivity app for planning and completing real-world tasks. Monorepo:
`backend/` (Django + DRF + PostgreSQL) and `mobile/` (Expo + React Native + TypeScript).
Split from the Task RPG project on 2026-12-02: the RPG layer (characters, rewards, items,
art) was removed and streaks moved into the task domain (`docs/standalone-split.md`). The
split is permanent: no RPG data is transferred, and the RPG repository and database are
never modified from here.

Resume context: read `docs/implementation-progress.md` first. Architecture, data model,
API and setup live in `docs/`.

General coding practices (DRY, composition, layering, naming, error handling, conditional
logic, testing, honesty) live in the user-level `~/.claude/CLAUDE.md`. The rules below
add what is specific to this project and take precedence where they differ.

## Project rules

### Domain vocabulary
One name per concept: `Task`, `TaskSchedule` (a schedule version), occurrence (a
*virtual* scheduled instance identified only by its stable occurrence key
`"<task id>:<YYYY-MM-DD | undated:n>"`; never stored), `TaskCompletion`, `TaskCategory`,
`StreakRecord` (the longest run of one streak). Keep distinct: *task streak* (consecutive
scheduled instances of one recurring task) vs *daily streak* (consecutive perfect days),
and *current* streak (always computed) vs *longest* streak (stored, never lowered).

### Where each layer lives
- Backend apps `accounts`, `tasks`, `sync`, `core`: models; DRF serializers; thin
  ViewSets; services in `services.py` and `completion.py`; reads in `selectors.py`.
  Occurrences: pure `timeline.py` (reuses `recurrence.py`), read-side merge with
  completions in `occurrences.py` (`scheduled_occurrences` is the one range retrieval
  Today, Upcoming, streaks and analytics share). Streaks: pure rules in `streak_rules.py`
  (no ORM), history reads and longest-run records in `streaks.py`. Weekly completion
  rate: `weekly_completion.py`. Views never contain scheduling, completion, streak or
  analytics logic. Never persist future occurrences; never mutate a past
  schedule version.
- Mobile: task and occurrence screens read only local SQLite, and their writes go through
  `taskCommands.ts` plus the sync outbox (categories and profile are online-only API
  calls; streaks and the weekly completion rate have a read-only SQLite cache via
  `storage/jsonCache.ts`). Upcoming reads the synced occurrence window. Server state
  uses TanStack Query; Zustand only for session and sync status. Every SQLite write goes
  through `writeTransaction` / `serializeWrite` (`storage/database.ts`): expo-sqlite has
  no busy timeout, so concurrent writers fail with "database is locked".
- Notifications (docs/architecture.md §4a): reminder *rules* are `TaskReminder` rows that
  travel nested in the task; delivery is local notifications only. One reconciler,
  `features/reminders/reminderScheduler.ts`, applies the pure plan in `reminderPlan.ts`
  (diff by stable identity, never cancel-all); it reads candidates from SQLite and never
  expands recurrence. Taps and actions go through `notificationResponses.ts`, and
  Complete uses the normal completion command. Delivery preferences are per device
  (`notificationPreferences.ts`), never account settings. No push service, no server-side
  scheduling. Precise timing is the opt-in OS `SCHEDULE_EXACT_ALARM` access (never
  `USE_EXACT_ALARM`), shown as it is, with no app toggle; Expo's scheduled list doesn't
  prove an alarm exists, so the first reconcile of each process re-arms.

### Session isolation (mobile, security requirement)
Work started in one authentication session must never change tokens, local data, sync
cursors, query caches or scheduled notifications after that session ends, even when the
same account signs in again: an account id can't tell two sessions apart. Each sign-in and
each sign-out or expiry starts a new session (`tokenStorage.session()` /
`sessionCheck()`, docs/architecture.md §4).
- Anything asynchronous that writes after an `await` on the network (sync answers,
  refreshed tokens, cached server values, profile, mutation `onSuccess` cache updates)
  takes a `sessionCheck()` before the request and re-checks it inside the same
  serialized write (`writeTransaction`, `setMeta`'s check, `saveRefreshed`), never before
  queueing it.
- Requests of an ended session never call the auth-failure handler and never share a
  token refresh with the current session.
- Outbox operations need a signed-in account in local data (`enqueueOperation` throws
  `SignedOutError`), so nothing queued behind a sign-out is sent as the next account's.
- Sign-out keeps its order: end the session (`tokenStorage.clear`), cancel notifications
  (waits for a reconcile in flight), clear SQLite, clear the query cache. An expired
  session ends the session but keeps local data, so dropping a stale answer must never
  drop a local change (the outbox keeps it; resending is idempotent).
- New features that write asynchronously get a regression test for a sign-out and for
  a sign-in as the same account before the answer arrives (`syncConcurrency.test.ts`,
  `client.test.ts`).

### Server-computed values
- The mobile client is untrusted: streaks, the weekly completion rate and every other
  derived value are computed on the server; the app only displays them.
- Completing an occurrence raises the longest-streak records inside the completion
  transaction (docs/architecture.md §3a). Reopening never lowers them.
- Don't add RPG concepts (characters, XP, currencies, items) here. A future integration
  would consume the contract in `docs/standalone-split.md` §5 from outside this app.

### Infrastructure limits
No Redis, Celery, microservices or Kubernetes.

### Configuration
- Domain settings live in `backend/apps/tasks/config.py` and `backend/apps/sync/config.py`.
  The limits and identifiers the app needs at build time are generated into
  `mobile/src/api/generatedDefinitions.ts` by `python manage.py
  export_client_definitions` (tests fail when it is stale); never hand-copy a backend
  value into the app.
- Mobile colors, font sizes/weights, spacing, radii, border widths and state opacities
  are tokens in `mobile/src/constants/theme.ts`. No raw values elsewhere
  (`theme.test.ts` enforces it). Colors come in a light and a dark palette with the same
  semantic keys: components style themselves with `createThemedStyles` / `useColors`
  (`features/appearance/theme.ts`), never a palette directly (docs/architecture.md §3c).
- Migrations are schema and one-time format changes only. Changes to users' data
  (backfills) go in idempotent management commands built on services; never edit or
  delete a migration once it is shared.
- `EXPO_PUBLIC_*` values are embedded in the app bundle, so never put secrets there.
  Tokens live in `expo-secure-store` only.
- Local ports are 5434 (database) and 8001 (API) so this app runs beside the RPG project
  (5433/8000); the Compose project name `task-app` keeps its own database volume. Both
  listen on loopback only (Compose publishes `127.0.0.1` and `[::1]`; `runserver`
  defaults to `127.0.0.1:8001` via `apps/core`); devices use `10.0.2.2` or `adb reverse`.
- The backend connects as `task_app_user`, a non-superuser role that owns `task_app`
  and is created by `docker/postgres/initdb/10-app-role.sh`. Never put the container's
  superuser (`POSTGRES_USER`) in `backend/.env` or CI's `DATABASE_URL`.

### Data invariants
- No duplicate completions: one active completion per logical instance
  `(task, occurrence_key)` (partial unique index); schedule versions never overlap
  (exclusion constraint). Schedule changes are prospective revisions.
- Preserve completion history: reopening sets `reopened_at` and never deletes the row.
- Retried sync operations are idempotent through `SyncOperation` (client operation IDs).
- One `StreakRecord` per `(user, kind, task)` (NULL task included); its `longest` only
  grows.
- Completions and schedule revisions lock the task row; streak-record writes lock the
  user row; lock order is task → user.

### Progress notes
Keep `docs/implementation-progress.md` current at the end of each increment.

## Commands

Backend (from `backend/`; PostgreSQL via `docker compose up -d db` at repo root, port 5434):
```
.venv/Scripts/python -m pytest          # tests (needs the db container)
.venv/Scripts/ruff check . && .venv/Scripts/ruff format --check .
.venv/Scripts/mypy                      # strict; checks apps/, config/
.venv/Scripts/python manage.py makemigrations --check --dry-run
```

Mobile (from `mobile/`; Expo SDK 58, routes in `src/app/`, see `mobile/AGENTS.md`):
```
npm run check                           # typecheck + lint + format:check + jest
npx expo install <pkg>                  # always, so versions match the SDK
npm run android                         # development build on emulator/device
```

Environment gotchas: on Windows run Python edit scripts with `PYTHONUTF8=1` (cp1252
default corrupts/truncates UTF-8 files). React Native Testing Library v14 `render` and
`fireEvent` are async — always `await` them. Android builds need SDK CMake 3.31+ via
`cmake.dir` in `mobile/android/local.properties` (long Windows paths; see
`docs/development.md`).
