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
cp .env.example .env                    # repo root: database container settings
cp backend/.env.example backend/.env    # set DJANGO_SECRET_KEY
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
with the RPG project (5433, 8000), so both can run side by side. The Compose project name
`task-app` gives this database its own volume; it never shares the RPG project's.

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
# from this repository root, against an empty task_app database
docker compose exec -T db pg_restore -U task_app -d task_app --no-owner < rpg.dump
cd backend
python manage.py migrate                        # 0008 keeps longest streaks, drops RPG tables
python manage.py remove_stale_contenttypes      # interactive: confirm removing progression types
```

`tasks.0008` copies each user's best longest-streak values to the task-domain records and
then drops every `progression_*` table, so characters, rewards and items are not carried
over. The copy is a one-way snapshot: later changes in either project stay separate.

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
