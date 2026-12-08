# Task App

A mobile-first productivity app for planning and completing real-world tasks: accounts,
categories, one-time and recurring tasks with versioned schedules, completion history,
reminders, streaks, and offline-first mobile sync.

This repository was split from the Task RPG project on 2026-12-02. The RPG layer
(characters, rewards, items) was removed, and the split is permanent: the app is
independent of the RPG project and starts with its own data. See
[docs/standalone-split.md](docs/standalone-split.md) for what changed and why.

| Directory | Contents |
|---|---|
| `backend/` | Django 5.2 + DRF API (`/api/v1/`), PostgreSQL |
| `mobile/` | Expo (React Native, TypeScript) Android/iOS app |
| `docs/` | Architecture, data model, API design, setup, progress log |

Start here:

- [docs/development.md](docs/development.md) — setup, commands, versions
- [docs/architecture.md](docs/architecture.md) — design decisions, recurrence, streak and sync semantics
- [docs/data-model.md](docs/data-model.md) and [docs/api-design.md](docs/api-design.md)
- [docs/implementation-progress.md](docs/implementation-progress.md) — what is done and what is next
- [docs/manual-testing.md](docs/manual-testing.md) — hands-on test checklist for the running app
- [CLAUDE.md](CLAUDE.md) — project-specific rules and commands for AI-assisted development

Quick start:

```bash
cp .env.example .env && cp backend/.env.example backend/.env   # then set passwords and DJANGO_SECRET_KEY
docker compose up -d db                                         # PostgreSQL on port 5434
cd backend && python -m venv .venv && .venv/Scripts/activate
pip install --require-hashes -r requirements-dev.txt && pip install --no-deps -e .
python manage.py migrate && python manage.py runserver        # 127.0.0.1:8001
# new terminal
cd mobile && cp .env.example .env && npm install && npm run android
```
