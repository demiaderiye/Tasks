# CLAUDE.md

Mobile-first productivity app that gamifies real-world task completion through RPG
character progression. Monorepo: `backend/` (Django + DRF + PostgreSQL) and `mobile/`
(Expo + React Native + TypeScript). Phase 1 = task-management foundation; Phase 2 =
character progression (characters, XP, levels, attributes, skills, gold). Inventory,
equipment, combat and the Godot client come in later phases.

Resume context: read `docs/implementation-progress.md` first. Architecture, data model,
API and setup live in `docs/`.

General coding practices (DRY, composition, layering, naming, error handling, conditional
logic, testing, honesty) live in the user-level `~/.claude/CLAUDE.md`. The rules below
add what is specific to this project and take precedence where they differ.

## Project rules

### Domain vocabulary
One name per concept: `Task`, `TaskSchedule` (a schedule version), occurrence (a
*virtual* scheduled instance with a stable occurrence key; never stored),
`TaskCompletion`, `TaskCategory`, `LegacyTaskOccurrence` (frozen pre-refactor rows);
`Character`, `CharacterAttributes`, `SkillProgress`, `RewardGrant` (one ledger entry,
`kind` grant, reversal or spend; `source_type` task completion, streak milestone or chest
opening), `CategorySkill`, `InventoryItem`, `ChestOpening`, `StreakRecord`,
`ReturnBonus`. Keep distinct: *character XP* vs *skill XP*, *level* vs *highest level*,
*attribute points* (spent on attributes) vs *gold*, *base* vs *effective* attributes
(base + equipment), *task streak* (scheduled instances) vs *daily streak* (perfect days).

### Where each layer lives
- Backend apps `accounts`, `tasks`, `sync`, `core`: models; DRF serializers; thin
  ViewSets; services in `services.py` and `completion.py`; reads in `selectors.py`.
  Occurrences: pure `timeline.py` (reuses `recurrence.py`), read-side merge with
  completions in `occurrences.py`. Views never contain scheduling, completion or reward
  logic. Never persist future occurrences; never mutate a past schedule version.
- `apps.progression`: content catalogs as code in `catalog.py` / `classes.py` /
  `items.py`; pure rules in `leveling.py` / `rewards.py` / `stats.py` /
  `streak_rules.py` (no ORM); reward workflow in `ledger.py`; character workflows in
  `services.py`, plus `inventory.py`, `chests.py`, `streaks.py` and `return_bonus.py`;
  reads and the derived character sheet in `selectors.py`; event wiring in
  `receivers.py`; models in the `models/` package. Appearance: `appearance.py`
  validates against `appearance_assets.py` (generated; never edit by hand). Outfits
  (class starting sets, chest-only guard sets) are ordinary items in `items.py` whose
  `appearance` draws art pieces; never store outfit art in the saved appearance.
- Mobile: task and occurrence screens read only local SQLite, and their writes go through
  `taskCommands.ts` plus the sync outbox (categories, profile and character actions are
  online-only API calls; the character sheet, catalog, inventory and streaks have
  read-only SQLite caches via `storage/jsonCache.ts`). Characters are drawn only by
  `CharacterRenderer` from the generated art registry (`npm run
  generate:character-assets` after changing `mobile/assets/characters/` or
  `mobile/scripts/character-art.config.mjs`; the registry describes art only, never
  ownership, odds or stats).
  Server state uses TanStack Query; Zustand only for session and sync status.

### RPG boundary
- The mobile client is untrusted: never award or compute RPG rewards on the client.
- Task completion stays independent of reward logic: progression subscribes to
  `apps.tasks.events` (`task_completed`, `task_completion_reopened`), keyed by
  `TaskCompletion.id`. Events are dispatched inside the completion transaction, so
  receivers may only do transactional DB work; see `docs/architecture.md` §6–7.
- Chests are bought with earned gold only: no real money, premium currency or paid
  randomized rewards; server rolls with disclosed odds (docs/architecture.md §8).
- No combat, dungeon, quest or base-building tables, placeholders or abstractions before
  their phase (extension points: docs/architecture.md §9).

### Infrastructure limits
No Redis, Celery, microservices, Kubernetes or game engine.

### Configuration
- Domain settings live in `backend/apps/tasks/config.py`, `backend/apps/sync/config.py`
  and `backend/apps/progression/config.py`. The limits and identifiers the app needs at
  build time are generated into `mobile/src/api/generatedDefinitions.ts` by `python
  manage.py export_client_definitions` (tests fail when it is stale); never hand-copy a
  backend value into the app. Everything else comes from the catalog API at runtime.
- Progression rulesets are versioned: never edit a published ruleset; add a version.
- Colors: backend catalog colors are named in `backend/apps/progression/palette.py`;
  mobile colors, font sizes/weights, spacing, radii, border widths and state opacities
  are tokens in `mobile/src/constants/theme.ts`. No raw values elsewhere
  (`theme.test.ts` enforces it); catalog colors (rarity, class) are data, not literals.
- Migrations are schema and one-time format changes only. Changes to players' data
  (grants, backfills) go in idempotent management commands built on services (e.g.
  `backfill_class_outfits`); never edit or delete a migration once it is shared.
- `EXPO_PUBLIC_*` values are embedded in the app bundle, so never put secrets there.
  Tokens live in `expo-secure-store` only.

### Data invariants
- No duplicate completions: one active completion per logical instance
  `(task, occurrence_key)` (partial unique index); schedule versions never overlap
  (exclusion constraint). Schedule changes are prospective revisions.
- Preserve completion history: reopening sets `reopened_at` and never deletes the row.
- Retried sync operations are idempotent through `SyncOperation` (client operation IDs).
- At most one grant and one reversal per `TaskCompletion` (partial unique index); the
  ledger is append-only and character/skill balances always equal its sums.
- Completions and schedule revisions lock the task row; balance changes lock the
  character row; lock order is task → character.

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
