# CLAUDE.md

Mobile-first productivity app that gamifies real-world task completion through RPG
character progression. Monorepo: `backend/` (Django + DRF + PostgreSQL) and `mobile/`
(Expo + React Native + TypeScript). Phase 1 = task-management foundation only; RPG
systems (characters, XP, inventory, combat) come in later phases.

Resume context: read `docs/implementation-progress.md` first. Architecture, data model,
API and setup live in `docs/`.

General coding practices (DRY, composition, layering, naming, error handling, conditional
logic, testing, honesty) live in the user-level `~/.claude/CLAUDE.md`. The rules below
add what is specific to this project and take precedence where they differ.

## Project rules

### Domain vocabulary
One name per concept: `Task`, `TaskOccurrence`, `TaskCompletion`, `TaskCategory`; later
phases add `Character` and `RewardGrant`.

### Where each layer lives
- Backend apps `accounts`, `tasks`, `sync`, `core`: models; DRF serializers; thin
  ViewSets; services in `services.py`, `completion.py` and `scheduling.py`; reads in
  `selectors.py`. Views never contain scheduling, completion or reward logic.
- Mobile: task and occurrence screens read only local SQLite, and their writes go through
  `taskCommands.ts` plus the sync outbox (categories and profile are online-only API calls).
  Server state uses TanStack Query; Zustand only for session and sync status.

### RPG boundary
- The mobile client is untrusted: never award or compute RPG rewards on the client.
- Task completion stays independent of reward logic. Future progression subscribes to
  `apps.tasks.events` (`task_completed`, `task_completion_reopened`) keyed by
  `TaskCompletion.id`; see `docs/architecture.md` §6.
- No RPG tables, placeholder classes or game abstractions before their phase.

### Phase 1 limits
No Redis, Celery, microservices, Kubernetes or game engine.

### Configuration
- Domain settings live in `backend/apps/tasks/config.py` and `backend/apps/sync/config.py`.
  `mobile/src/constants/tasks.ts` mirrors the backend values; change both together.
- `EXPO_PUBLIC_*` values are embedded in the app bundle, so never put secrets there.
  Tokens live in `expo-secure-store` only.

### Data invariants
- No duplicate completions: one active completion per occurrence and one live occurrence
  per (task, date), enforced by partial unique indexes.
- Preserve completion history: reopening sets `reopened_at` and never deletes the row.
- Retried sync operations are idempotent through `SyncOperation` (client operation IDs).

### Progress notes
Keep `docs/implementation-progress.md` current at the end of each increment.

## Commands

Backend (from `backend/`; PostgreSQL via `docker compose up -d db` at repo root, port 5433):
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
