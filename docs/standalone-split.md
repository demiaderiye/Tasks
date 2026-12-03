# Standalone task app: split from the RPG project

This repository started as a clone of the Task RPG project (tag `pre-task-app-split`,
commit `e4f1d57`, 2026-12-02) and is now a standalone task-management app. The RPG
project lives on unchanged in its own repository; nothing here pushes to it.

The split is permanent. This app is independent of the RPG application, none of the RPG
database's development data is transferred, and the RPG repository and database are
preserved untouched for that project's own future development.

## 1. Audit (2026-12-02, before any functional change)

### Repository and environment

| Item | RPG project | This repository |
|---|---|---|
| Location | `Documents/Task-RPG-app` | `Documents/task-app` (sibling) |
| Remote | `github.com/<owner>/Task-RPG-app` | `github.com/demiaderiye/Tasks` (see §6) |
| History | `main` = `origin/main` = `e4f1d57`, tagged `pre-task-app-split` | full history cloned |
| Compose project / volume | `task-rpg-app` / `task-rpg-app_postgres_data` | `task-app` / `task-app_postgres_data` |
| Database / port | `task_rpg` on 5433 | `task_app` on 5434 |
| Database roles | `task_rpg` (superuser, used by the API) | `task_app` (admin) and `task_app_user` (API, no superuser; §7) |
| App identity | "Task RPG", `com.taskrpg.app`, scheme `taskrpg` | see §3 |

Not in git, and therefore not part of the clone: the RPG project's `.env` files, its
PostgreSQL volume, the untracked `docs/Attributes.md` (RPG design notes), `backend/.venv`,
`mobile/node_modules` and `mobile/android` (prebuild output). This repository has its own
`.env` files with newly generated secrets.

### Coupling between tasks and the RPG

- **Migrations:** `progression` depends on `tasks`; `tasks`, `accounts` and `sync` never
  depend on `progression`. The RPG app can be removed without rewriting history.
- **Completion integrity does not depend on the RPG.** Idempotency comes from the task
  row lock, the partial unique index on active `TaskCompletion (task, occurrence_key)`
  and `SyncOperation`; the reward ledger only hangs off completions.
- **Events:** `apps/tasks/events.py` (`task_completed`, `task_completion_reopened`) had
  one consumer, `progression.receivers` (reward grant → streak evaluation).
- **Streaks lived in progression.** Current streaks were computed from virtual
  occurrences (no RPG data needed); the longest run was stored per *character* and only
  updated after a rewarded completion; milestones paid gold.
- **Task API:** completion/reopen responses and sync results carried a `rewards` field.
- **Mobile:** Today and task details showed streaks only to users with a character;
  categories had a skill picker; sync results fed a reward/level-up banner;
  `OccurrenceCard` had a "Rewards pending sync" hint. SQLite has no RPG tables (RPG
  caches are JSON rows in `meta`) and the outbox only carries task operations.

### Classification

| Group | Contents |
|---|---|
| **Preserve** | accounts (register, JWT login/refresh/logout, profile, timezone, notification settings); categories; task CRUD, archive/restore, priority, difficulty, description, due date/time; recurrence (daily/weekly/monthly, interval, end date), versioned schedules, virtual occurrences, one-time ⇄ recurring conversion; completion/reopen with history; Today/overdue/upcoming; list filters; reminders (local notifications); offline SQLite cache, outbox, idempotent sync, conflict handling, change feed; error envelope, pagination, generated client definitions |
| **Remove** | `apps.progression` entirely: characters, classes, appearance, attributes, skills, XP, levels, gold, reward ledger, rulesets, inventory, items, equipment, chests, return bonus, streak milestones, category → skill mapping, catalog, palette, `backfill_class_outfits`, appearance manifest. Mobile: Hero tab, `character/*` routes, `features/character`, character art (621 files, 13.4 MB), art generator and config, `constants/progression.ts`, `useReducedMotion` (only the level-up banner used it), RPG theme tokens |
| **Refactor** | Streaks → `apps.tasks` (rules, evaluation, user-keyed `StreakRecord`, `/streaks/` endpoint); completion calls the streak update directly (the event module loses its only consumer); `rewards` removed from completion/reopen/sync responses; Today and task details show streaks to everyone; categories lose the skill picker; client definitions drop character/attribute constants |
| **Investigate** | `LegacyTaskOccurrence` and the `occurrence_id` alias (task-domain legacy for old clients, **kept** at the split: not RPG; removed later, §8); `ProgressBar` (also used by Today's progress summary, **kept**); `README.md` encoding (UTF-16) |

### Baseline (fresh clone, isolated `task_app` database)

| Check | Result |
|---|---|
| Backend pytest | 428 passed (6 min 27 s) |
| Ruff / format / mypy strict | clean / clean / clean (90 files) |
| `makemigrations --check`, OpenAPI `--validate --fail-on-warn` | clean, 30 paths |
| Mobile jest | 185 passed (3 timed out once under `npm run check` load; 185/185 on rerun: pre-existing flake) |
| tsc / ESLint / Prettier | clean (Prettier after the LF fix below) |

Pre-existing environment issue: with `core.autocrlf=true` a fresh Windows clone checks
out CRLF and Prettier fails on every file. Fixed with `.gitattributes`
(`* text=auto eol=lf`).

## 2. Decisions

| Decision | Why |
|---|---|
| Clone, don't fork in place | The RPG repository keeps its history, remote and working tree untouched (its untracked `docs/Attributes.md` included). The clone never had a remote pointing at the RPG repository, so nothing here can be pushed to it. |
| Keep the migration history; retire RPG tables with a forward migration | No task migration depends on `progression`, so no reset is needed. `tasks.0008` drops the `progression_*` tables only where they exist (a database copied from the RPG project); on a fresh database it does nothing. No history was rewritten. |
| Streaks become a task feature for every user | Current streaks never needed RPG data. Longest runs move from character-keyed to user-keyed `StreakRecord`s and are raised in the completion transaction. **Behavior change:** users without a character previously saw no streaks; now everyone does. Milestone gold was removed with gold. |
| Carry longest streaks over from a copied RPG database | 0008 keeps each user's best value per streak on a database copied from the RPG project (tested in `test_migrations.py`). Characters, rewards and items would not be carried over. No copy was made ("No data transferred"). |
| Remove the completion event module | Its only consumer was progression. Completion now calls the streak update directly; a future consumer would reintroduce a contract (§5) instead of an unused one being kept. |
| Keep difficulty | It is a user-facing planning field (shown on tasks, filterable); only its reward meaning was RPG. |
| Separate ports, volume and database | 5434/8001 and Compose project `task-app` let both projects run side by side without touching each other's data. Separate containers were chosen over one shared server with two databases, so neither project's admin role can reach the other's data (§7). |
| Keep the database name `task_app` | `task_app_only` was considered. The name adds no isolation, since the cluster is already separate, and renaming would orphan existing local volumes and every documented command. |
| No data transferred | The owner decided on 2026-12-02 that the RPG database holds development data only (§7). Nothing is transferred, and the copy procedure was removed from the docs. |
| Productivity UI scope | Today already shows today's and overdue tasks, progress and the daily streak; a Streaks tab replaces the Hero tab. An "Upcoming" list and a weekly completion rate have no existing query or data, so they are listed as future enhancements rather than built. |
| `README.md` re-encoded as UTF-8 | It was UTF-16, which git treats as binary; the rewrite made it diffable. |

## 3. Application identity

| Item | RPG project | This repository |
|---|---|---|
| App name / slug | Task RPG / `task-rpg` | Task App / `task-app` |
| Android package / iOS bundle ID | `com.taskrpg.app` | `com.taskapp.app` |
| URL scheme | `taskrpg` | `taskapp` |
| On-device database | `task-rpg.db` | `task-app.db` |
| EAS project ID / updates URL | none configured | none configured |
| Signing | debug keystore only | debug keystore only (no credentials changed) |
| npm / Python package | `task-rpg-mobile` / `task-rpg-backend` | `task-app-mobile` / `task-app-backend` |

Because the package ID differs, Android installs the two apps side by side with separate
storage, secure-store entries and notification channels. No EAS project is linked, so
no update can reach the RPG app. `com.taskapp.app` is a development identifier: choose
the real one (a domain you control) before any store release, since it cannot change
after publishing.

## 4. Metrics

Measured on 2026-12-02 with the same script before (fresh clone) and after (working
tree, untracked new files included). LOC counts non-blank lines.

| Metric | Before | After |
|---|---|---|
| Backend production Python (LOC / files) | 6,908 / 89 | 3,257 / 57 |
| Backend migrations (LOC / files) | 1,417 / 21 | 704 / 13 |
| Backend test LOC | 4,061 | 2,363 |
| Backend tests | 428 | 235 |
| Generated Python (appearance manifest) LOC | 378 | 0 |
| Mobile production TS/JS (LOC / files) | 9,280 / 97 | 4,596 / 64 |
| Mobile test LOC / tests | 2,539 / 185 | 770 / 68 |
| Generated TS LOC (art registry, client definitions) | 1,296 | 22 |
| Django models (concrete) | 19 | 9 |
| API paths (OpenAPI) | 30 | 18 |
| Mobile route files | 16 | 10 |
| Dependencies: Python runtime / dev | 8 / 9 | 8 / 9 |
| Dependencies: mobile / dev | 25 / 11 | 25 / 11 |
| Character art (files / MB) | 621 / 13.4 | 0 / 0 |
| All mobile assets (MB) | 13.92 | 0.51 |
| Docs LOC (*.md) | 1,570 | 1,073 |
| Files in the repository | 912 | 206 |

No dependency was RPG-only (`expo-asset` and `expo-font` came with the Expo template),
so the dependency counts are unchanged. The new task-domain code (streak rules and
records, the `/streaks/` endpoint, migrations 0007–0008, the Streaks tab) is included in
the "after" figures; 30 backend tests cover streaks and their concurrency, and 2 cover
retiring the RPG schema.

## 5. Future RPG integration reference

How a separate RPG layer could build on this app again without the task app depending on
it. Nothing here is implemented; it records the contracts the former integration relied
on, which this app still honors.

- **Unit of reward:** `TaskCompletion.id` (UUID). Completing an occurrence creates a new
  row; reopening sets `reopened_at` and the row never becomes active again, so one row is
  exactly one complete → (optional) reopen cycle. The RPG ledger allowed one grant and
  one reversal per completion.
- **Occurrence identity:** `"<task id>:<YYYY-MM-DD>"` for dated instances and
  `"<task id>:undated:<n>"` for undated one-time instances. Keys are stable across
  schedule revisions; each completion also records the schedule version that generated
  it, `scheduled_for` and server `completed_at`.
- **History:** completion rows are never deleted, so a consumer can rebuild its state
  from `GET /tasks/{id}/history/` or by reading `TaskCompletion` directly.
- **Former event semantics (removed):** `task_completed` and `task_completion_reopened`
  were Django signals sent inside the completion transaction with `completion_id`,
  `occurrence_key`, `schedule_id`, `task_id`, `user_id`, `category_id`, `difficulty`,
  `scheduled_for` and `completed_at`; a receiver that raised aborted the completion.
  An in-process consumer would reintroduce such signals in `apps/tasks` (the task domain
  emits, never imports the consumer). An out-of-process consumer would instead need an
  outbox table or a feed keyed by completion ID, because it cannot share the transaction.
- **Idempotency:** completing a completed occurrence returns the existing completion
  (HTTP 200, sync `applied`); retried sync operations replay their stored result. A
  consumer keyed by completion ID therefore sees each cycle once.
- **Streak boundaries:** streaks belong to the task domain (docs/architecture.md §3a).
  A consumer may read `/streaks/` but must not redefine the rules; milestone rewards
  would key on `(streak, run start, length)` as the RPG project did.
- **Sync contract:** operation results are `{operation_id, status, entity, error,
  replayed}`; a reward field would be an additive, optional key so older clients keep
  working.
- **Client trust:** rewards must be computed on the server only, as before.

## 6. Connecting a GitHub remote

`origin` is `https://github.com/demiaderiye/Tasks.git`, created by the owner on
2026-12-02. It is **public** by the owner's decision (the brief had asked for a private
repository), so the full history, including the RPG commits before the split, is
visible. No secrets are tracked: `.env` files are ignored, and the changes and history
were scanned before the first push. The repository's auto-generated "Initial commit"
(README only) was replaced, with the owner's approval, by this history.

The RPG repository's remote was never added here. Do not add it.

### CI

No run started after the first push: it changed nothing under the workflows' path
filters. PR #1 ("Allow running CI by hand") added a `workflow_dispatch` trigger to both
workflows (Actions → workflow → "Run workflow", or `gh workflow run backend.yml`). It
was merged into `main` as `655e978` on 2026-12-02.

| Workflow | On PR #1 (`f3bd30b`) | On `main` after the merge (`655e978`) |
|---|---|---|
| Backend: ruff, format, mypy, migrations check, OpenAPI, pytest on PostgreSQL 17 | passed | passed: 235 tests |
| Mobile: tsc, ESLint, Prettier, Jest | passed | passed: 68 tests |

The backend run on `main` logged 7 `InsecureKeyLengthWarning`s: CI's dummy
`DJANGO_SECRET_KEY`, which SimpleJWT uses as its HS256 signing key, was 20 bytes. §7
replaces it with a test-only key of 61 bytes.

## 7. Database isolation audit (2026-12-02, after the merge)

Checked locally rather than inferred from CI, since CI uses its own throwaway database.

| Check | Finding |
|---|---|
| Containers / volumes | `task-app-db-1` on `task-app_postgres_data` (port 5434); the RPG project's `task-rpg-app-db-1` on `task-rpg-app_postgres_data` (5433, stopped). Nothing shared. |
| Clusters | The task-app cluster holds only `task_app` (plus the default databases); its only role was `task_app`. The RPG cluster holds `task_rpg` and only the `task_rpg` role (read from a throwaway copy of its volume, made from a read-only mount and then deleted; the RPG container was never started). |
| Credentials | The database passwords and `DJANGO_SECRET_KEY` differ between the two projects (compared by hash, never printed). |
| Django settings | One database, `env.db("DATABASE_URL")`; `backend/.env` points to `task_app` on 5434. No SQLite or second database. pytest-django uses `test_task_app` in the same cluster. |
| Gap found | The API connected as `task_app`, the cluster's bootstrap **superuser**. That did not reach the RPG cluster, but it gave the API far more than it needs. |

Change: the API now uses `task_app_user`, a non-superuser role that owns the `task_app`
database and its tables (docs/development.md, "Database isolation and roles"). The role
is created by `docker/postgres/initdb/10-app-role.sh`, which CI runs too, so CI tests run
as the same restricted role.

Verified on a fresh throwaway cluster, connected as `task_app_user`:

- `check`, `makemigrations --check` and `migrate --check` are clean; `migrate` applies
  all 40 migrations.
- The schema has 20 tables (Django auth, admin, contenttypes and sessions; `accounts_*`,
  `tasks_*`, `sync_syncoperation`, `token_blacklist_*`), all owned by `task_app_user`.
  No `progression_*` or other RPG table exists.
- The full backend suite passes.
- `CREATE ROLE`, `COPY ... TO PROGRAM`, `ALTER SYSTEM`, `CREATE EXTENSION dblink` and
  `pg_read_file` are all denied.

The local development volume was upgraded in place, keeping its data.

Migration history needed no change. No migration depends on a removed app. `tasks.0008`
names RPG tables only to drop them if they exist; on a fresh database it does nothing.
The migrations load no reference data.

### Existing data in the RPG database

Counts read from the same throwaway copy (no row contents were read): 2 users, 1
category, 5 tasks, 7 schedule versions, 10 completions (7 active), 65 legacy
occurrences, 20 sync operations, 3 character-keyed streak records. Its last completion
was on 2026-11-16 and both accounts were created on 2026-11-12, which suggests
development data. **Decision (owner, 2026-12-02): it is not transferred.** The RPG
database and repository stay as they are.

## 8. Legacy occurrence removal (2026-12-03)

`LegacyTaskOccurrence` held the frozen materialized-occurrence rows (tasks 0005) so that
builds from before virtual occurrences could still use their old occurrence UUIDs. Audit
before removal:

| Question | Finding |
|---|---|
| Rows in the standalone database | 0 |
| Completions linked to one | 0 (`TaskCompletion.legacy_occurrence` was optional) |
| Stored sync operations using `occurrence_id` | 0 |
| Current mobile app | Sends only `occurrence_key`; derives a new one-time task's key itself |
| Clients that could hold old UUIDs | None: every install of `com.taskapp.app` started on the key-based SQLite schema (v3 or later), and no RPG data is transferred |

Removed: the model and its admin, the completion's link column (migration `tasks.0009`),
`occurrence_id` on task creation and in sync payloads, and the UUID fallback that resolved
occurrence IDs. Stable keys (`"<task id>:<YYYY-MM-DD>"`, `"<task id>:undated:<n>"`) are the
only supported occurrence identity; anything else is a 400 `invalid_occurrence_key`.
Migrations 0001–0008 and the mobile SQLite migrations are unchanged history.

Verified with a restored copy of the local database before applying it locally: every
preserved table (users, settings, categories, tasks, schedule versions, completions,
streak records, sync records, tokens) had identical row counts and content hashes before
and after 0009, and every active completion still resolves by its key.
