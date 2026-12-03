# Development Setup

## Versions

| Area | Selected |
|---|---|
| Python / Django | 3.12, Django 5.2 LTS, DRF 3.18, simplejwt 5.5, drf-spectacular 0.30, django-filter 26, psycopg 3.3 |
| Backend tooling | pytest 9, pytest-django 4.14, factory_boy 3.3, time-machine 3.6, Ruff 0.17, mypy 2.4 + django-stubs 6.1 |
| Database | PostgreSQL 17 (Docker) |
| Mobile | Expo SDK 58, React Native 0.88, React 19.3, TypeScript 6.0, expo-router 58 |
| Mobile libraries | TanStack Query 5, Zustand 5, React Hook Form 7 + Zod 4, expo-sqlite, expo-secure-store, expo-network, expo-crypto, expo-notifications (local task reminders) |
| Mobile tooling | Jest 30 + jest-expo, React Native Testing Library 14, ESLint 9 (eslint-config-expo), Prettier 3 |

Exact resolved versions: `backend/pyproject.toml` ranges and `mobile/package-lock.json`.

## Prerequisites

Python 3.12+, Node 22+, Docker Desktop. For Android: Android Studio (SDK + an emulator
image) and JDK 17+ (Android Studio's bundled JBR works).

## Backend

```bash
cp .env.example .env                    # repo root: database container; set both passwords
cp backend/.env.example backend/.env    # set DJANGO_SECRET_KEY and the app password in DATABASE_URL
docker compose up -d db                 # PostgreSQL on localhost:5434

cd backend
python -m venv .venv
.venv/Scripts/activate                  # Windows (macOS/Linux: source .venv/bin/activate)
pip install --require-hashes -r requirements-dev.txt
pip install --no-deps -e .
python manage.py migrate
python manage.py runserver 0.0.0.0:8001 # 0.0.0.0 so the Android emulator can connect
```

Ports 5434 (database) and 8001 (API) avoid clashing with a local PostgreSQL on 5432 and
with the RPG project (5433, 8000), so both can run side by side.

### Database isolation and roles

| | This app | RPG project |
|---|---|---|
| Compose project / container | `task-app` / `task-app-db-1` | `task-rpg-app` / `task-rpg-app-db-1` |
| Volume | `task-app_postgres_data` | `task-rpg-app_postgres_data` |
| Host port | 5434 | 5433 |
| Database | `task_app` | `task_rpg` |
| Roles | `task_app` (admin), `task_app_user` (API) | `task_rpg` |

Each project runs its own PostgreSQL container on its own volume, so the two clusters
share no database, role or file. Neither project's roles exist in the other's cluster,
and the passwords differ, so no credential from this repository can log in to the RPG
database. The extensions that could reach another server (`dblink`, `postgres_fdw`) need
superuser rights, which the API role doesn't have.

The container has two roles, and only the second is ever given to the backend:

- **`task_app`** (`POSTGRES_USER` in the root `.env`) is the cluster's bootstrap
  superuser. Use it only for maintenance: role setup, `pg_dump`, `pg_restore`.
- **`task_app_user`** (`TASK_APP_DB_USER` / `TASK_APP_DB_PASSWORD`) is what
  `DATABASE_URL` in `backend/.env` uses. It owns the `task_app` database and its
  tables, so migrations work, and it can create databases (for pytest-django's
  `test_task_app`). It cannot create roles, change server settings, run programs or read
  server files. `btree_gist`, the only extension the migrations need, is a trusted
  extension that a database owner may create.

`docker/postgres/initdb/10-app-role.sh` creates the API role when the container first
initializes an empty volume. It is idempotent: rerun it whenever objects in `task_app`
were created by the admin role, for example after a `pg_restore`.

**Upgrading a volume created before the API role existed** (one time; keeps all data):

```bash
# 1. root .env: add TASK_APP_DB_USER=task_app_user and a new TASK_APP_DB_PASSWORD
# 2. backend/.env: DATABASE_URL=postgres://task_app_user:<that password>@localhost:5434/task_app
docker compose up -d db                                   # recreates the container, same volume
docker compose exec db sh /docker-entrypoint-initdb.d/10-app-role.sh
cd backend && python manage.py migrate --check            # connects as task_app_user
```

A production database should use a role like `task_app_user` but without `CREATEDB`
(`ALTER ROLE ... NOCREATEDB`), since only the test runner needs that.

No reference-data initialization is needed: every lookup value (frequencies, priorities,
difficulty bounds) lives in code (`apps/tasks/config.py`), and a fresh database needs
only `python manage.py migrate`.

No scheduled jobs are needed: occurrences are computed on read (the former
`extend_occurrence_windows` command was removed with materialized occurrences).

**Migrations that drop data:** `tasks.0005` retires the materialized-occurrence columns
and cannot be reversed. Before applying it to a database with real data, take a backup
(`docker compose exec -T db pg_dump -U task_app -d task_app -Fc > backup.dump`); recovery
is `pg_restore`. `tasks.0003`/`0004` are reversible.

### Copying data from the RPG project (only with the data owner's authorization)

The standalone database starts empty. To carry existing accounts, tasks and completion
history over, restore a dump of the RPG database into it. The RPG database is only read;
nothing is written to it.

```bash
# from the RPG repository root, with its database running
docker compose exec -T db pg_dump -U task_rpg -d task_rpg -Fc > rpg.dump
# from this repository root, against an empty task_app database (as the admin role)
docker compose exec -T db pg_restore -U task_app -d task_app --no-owner < rpg.dump
docker compose exec db sh /docker-entrypoint-initdb.d/10-app-role.sh   # hand tables to task_app_user
cd backend
python manage.py migrate                        # 0008 keeps longest streaks, drops RPG tables
python manage.py remove_stale_contenttypes      # interactive: confirm removing progression types
```

`tasks.0008` copies each user's best longest-streak values to the task-domain records and
then drops every `progression_*` table, so characters, rewards and items are not carried
over. The copy is a one-way snapshot: later changes in either project stay separate.

A restore needs an empty `task_app`, and a database that has been used for development
is not empty. Back it up first (the `pg_dump` command above), stop the API, then as the
admin: `docker compose exec db dropdb -U task_app task_app` and
`docker compose exec db createdb -U task_app -O task_app_user task_app`. Restored users
keep their passwords. Their refresh tokens stop working, because this app signs tokens
with its own `DJANGO_SECRET_KEY`, so everyone signs in again.

### Dependencies

`pyproject.toml` declares dependencies as version ranges; it is the only file you edit by
hand. The pinned files are generated from it with `pip-tools`:

| File | Contents | Used by |
|---|---|---|
| `requirements.txt` | Runtime packages only, exact versions + hashes | Deployment |
| `requirements-dev.txt` | Runtime + test/lint/type-check tools | Local setup, CI |

After changing dependencies in `pyproject.toml`, regenerate both files and commit them
with the change (from `backend/`):

```bash
pip-compile --generate-hashes --strip-extras --allow-unsafe -o requirements.txt pyproject.toml
pip-compile --generate-hashes --strip-extras --allow-unsafe --extra=dev -o requirements-dev.txt pyproject.toml
pip-sync requirements-dev.txt && pip install --no-deps -e .
```

To upgrade pinned versions within the allowed ranges, add `--upgrade` (or
`--upgrade-package <name>`) to both `pip-compile` commands. Hashes make `pip` reject any
package whose contents differ from what was resolved. `pip-compile` drops platform
markers, so files generated on Windows also pin the Windows-only `tzdata` and `colorama`;
both are harmless on Linux.

### Backend checks

```bash
ruff check . && ruff format --check .
mypy
python manage.py makemigrations --check --dry-run
pytest
```

## Mobile

```bash
cd mobile
cp .env.example .env        # EXPO_PUBLIC_API_URL (default targets the Android emulator)
npm install
npm run android             # expo run:android — builds a development build and starts Metro
```

The app uses native modules (SQLite, SecureStore), so it needs a development build rather
than Expo Go. On Windows set `JAVA_HOME` to Android Studio's `jbr` folder and
`ANDROID_HOME` to the SDK if they are not already configured. On a physical device set
`EXPO_PUBLIC_API_URL` to your machine's LAN IP and add it to `DJANGO_ALLOWED_HOSTS`.

**Windows path length:** with the SDK's default CMake 3.22.1, the native build fails with
`ninja: error: mkdir(...): No such file or directory` on long project paths (its bundled
Ninja is not long-path aware). Fix used on the reference machine:

1. Install CMake 3.31.6 (bundles Ninja 1.12, which supports long paths): Android Studio →
   SDK Manager → SDK Tools → CMake 3.31.6, or from the command line
   `android sdk install "cmake;3.31.6"` (cmdline-tools).
2. Generate the native project once with `npx expo prebuild --platform android`, then point
   Gradle at it in `mobile/android/local.properties` (machine-specific; `android/` is
   gitignored and `expo prebuild` can regenerate the folder without it, e.g. after adding
   a native module, so back it up and restore it after prebuild):
   ```
   sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk
   cmake.dir=C:/Users/<you>/AppData/Local/Android/Sdk/cmake/3.31.6
   ```

Alternatively clone the repo to a short path (e.g. `C:\taskapp`). A `subst` drive does not
work (Node resolves it back to the real path and codegen fails).

### Generated client definitions

Backend limits and identifiers the app needs at build time (task difficulty range, title
length, recurrence and reminder bounds, frequencies, priorities) are written to `mobile/src/api/generatedDefinitions.ts`:

```
python manage.py export_client_definitions          # from backend/; --check verifies
```

Run it after changing any of those values; the backend tests fail while the file is
stale.

### Deployment order

1. `python manage.py migrate` (schema and one-time format changes only).
2. Operational data changes, if a release ever needs them, as idempotent management
   commands run before traffic reaches the new code. None exist today.
3. Start the application.

Nothing mutates data at startup (`AppConfig.ready()` never writes).

### Mobile checks

```bash
npm run check   # typecheck + lint + format:check + test
```

## CI

`.github/workflows/backend.yml` (PostgreSQL service, lint, format, mypy, migrations check,
OpenAPI validation, tests) and `.github/workflows/mobile.yml` (typecheck, lint, format,
tests) run on pushes to `main` and on pull requests touching each area.
