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
docker compose up -d db                 # PostgreSQL on localhost:5434 (loopback only)

cd backend
python -m venv .venv
.venv/Scripts/activate                  # Windows (macOS/Linux: source .venv/bin/activate)
pip install --require-hashes -r requirements-dev.txt
pip install --no-deps -e .
python manage.py migrate
python manage.py runserver              # 127.0.0.1:8001 (apps/core's default)
```

Ports 5434 (database) and 8001 (API) avoid clashing with a local PostgreSQL on 5432 and
with the RPG project (5433, 8000), so both can run side by side.

**Network exposure.** Both listen on loopback only: Compose publishes the database on
`127.0.0.1:5434` and `[::1]:5434` (both, because `localhost` resolves to `::1` first on
Windows and a refused IPv6 attempt costs 2 seconds per connection), and `runserver`
defaults to `127.0.0.1:8001`. Nothing else is needed for devices: the Android emulator
reaches the PC's loopback as `10.0.2.2`, and a USB phone uses `adb reverse`
(docs/manual-testing.md). Check with
`Get-NetTCPConnection -State Listen -LocalPort 8001,5434`.

If a phone ever has to reach the API over Wi-Fi instead, enable it explicitly and only
for that session: run `python manage.py runserver 0.0.0.0:8001`, add the PC's LAN IP to
`DJANGO_ALLOWED_HOSTS` in `backend/.env`, start Metro with
`EXPO_PUBLIC_API_URL=http://<LAN IP>:8001/api/v1` (and `--clear`), and allow Python
through the Windows firewall for private networks only. The database never needs to be
reachable from the network. Never forward these ports on the router.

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
and cannot be reversed. `tasks.0009` drops the `LegacyTaskOccurrence` table and the
completions' link to it; reversing it recreates them empty. Before applying either to a
database with real data, take a backup
(`docker compose exec -T db pg_dump -U task_app -d task_app -Fc > backup.dump`); recovery
is `pg_restore` as the admin role, then the role script above. `tasks.0003`/`0004` are
reversible. After a migration deletes a model, `python manage.py remove_stale_contenttypes
--noinput` removes its leftover content type and permissions (idempotent).

The RPG project's database is never a data source for this app: its development data is
not transferred, and both its repository and its database are left untouched.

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
`ANDROID_HOME` to the SDK if they are not already configured. For a physical phone use
USB and `adb reverse` (docs/manual-testing.md, "Physical Android phone") rather than
exposing the API on the network.

**Which Metro serves the app.** The development build has no launcher of its own: it
loads its JavaScript from `10.0.2.2:8081` on the emulator (the PC's port 8081) and from
`localhost:8081` on a phone. Whatever Metro listens on 8081 serves it, even one started
days ago for another checkout or with another `EXPO_PUBLIC_API_URL`, and the app then
runs that old bundle without any error. Before testing a change:

- list the listeners (`Get-NetTCPConnection -LocalPort 8081,8082 -State Listen`, then
  `Get-CimInstance Win32_Process -Filter "ProcessId=<pid>"` for the command line) and run
  one Metro for this repo on 8081: `cd mobile; npx expo start --dev-client --port 8081`
  (add `--clear` after changing `.env` or `EXPO_PUBLIC_*` values, which are inlined into
  the bundle);
- to use another port, point the app at it: the dev menu (`adb shell input keyevent 82`)
  → Change Bundle Location, e.g. `localhost:8090` with `adb reverse tcp:8090
  tcp:8090`.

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
