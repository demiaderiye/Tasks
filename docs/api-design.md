# API Design — `/api/v1/`

Live OpenAPI schema: `GET /api/v1/schema/` · Swagger UI: `/api/v1/docs/`.

## Conventions

- JSON only. Authentication: `Authorization: Bearer <access JWT>` on everything except
  register/login/refresh/logout.
- **Errors** always use one envelope:
  `{"error": {"code": "...", "message": "...", "details": {...}}}`.
  `validation_error` details map field → messages. Domain codes include
  `schedule_type_immutable`, `invalid_completed_at`, `occurrence_upcoming`,
  `occurrence_missed`, `occurrence_cancelled`, `task_archived`, `conflict`, `invalid_token`.
- **Pagination** (lists): `?page=` / `?page_size=` (default 50, max 200) →
  `{count, next, previous, results}`.
- PATCH is the only update method (no PUT). Unknown or foreign IDs return 404 (existence
  of other users' data is never revealed).
- Dates are `YYYY-MM-DD` (user-local calendar dates); timestamps are ISO 8601 UTC.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register/` | Create account (+ settings) → `{user, tokens}` (201). Throttled. |
| POST | `/auth/login/` | `{email, password}` → `{access, refresh}`. Throttled. |
| POST | `/auth/refresh/` | Rotate refresh token → new pair; old refresh is blacklisted. |
| POST | `/auth/logout/` | Blacklist the given refresh token (204). |
| GET/PATCH | `/profile/` | User profile + nested `settings` (timezone, notifications). |
| GET/POST | `/categories/` | List / create own categories. |
| GET/PATCH/DELETE | `/categories/{id}/` | Manage a category; delete detaches its tasks. |
| GET/POST | `/tasks/` | List (filters below) / create. Optional client `id` and `occurrence_id`. |
| GET/PATCH | `/tasks/{id}/` | Read / partially update. `recurrence` is validated as a whole object. |
| POST | `/tasks/{id}/archive/`, `/tasks/{id}/unarchive/` | Idempotent archive state changes. |
| GET | `/tasks/{id}/history/` | Paginated completion history, including reopened completions. |
| GET | `/occurrences/today/` | `{date, due_today[], overdue[], summary}` in the user's timezone. |
| GET | `/occurrences/{id}/` | One occurrence with derived `state`. |
| POST | `/occurrences/{id}/complete/` | `{completed_at?}` → 201 created, or 200 if already completed. |
| POST | `/occurrences/{id}/reopen/` | Reopen the active completion (no-op if open). |
| POST | `/sync/` | Offline push + pull (below). |

**Task list filters:** `search`, `category`, `priority`, `difficulty`, `recurring`,
`status` = `open` | `completed` | `archived` | `all` (default: active tasks only).

## Task representation

```json
{
  "id": "uuid", "title": "Gym", "description": "", "category": "uuid|null",
  "priority": 3, "difficulty": 4, "due_date": null, "due_time": "07:30:00",
  "timezone": "America/Chicago", "is_active": true,
  "recurrence": {"frequency": "weekly", "interval": 1, "weekdays": [0, 2, 4],
                 "month_day": null, "start_date": "2026-11-12", "end_date": null},
  "created_at": "...", "updated_at": "..."
}
```

`recurrence: null` = one-time task (use `due_date`). Recurring tasks must not send
`due_date`; schedule type cannot change after creation.

## Occurrence representation

`{id, task, scheduled_for, due_at, is_cancelled, state, completion_id, completed_at, updated_at}`
where `state` ∈ `completed, cancelled, upcoming, due_today, unscheduled, overdue, missed`
(see docs/architecture.md §3).

## Sync

Request:

```json
{
  "cursor": "2026-11-12T15:00:00Z",
  "operations": [
    {"operation_id": "uuid", "type": "task.create", "payload": {"id": "uuid", "title": "..."}},
    {"operation_id": "uuid", "type": "task.update",
     "payload": {"id": "uuid", "base_updated_at": "...", "changes": {"title": "...", "is_active": false}}},
    {"operation_id": "uuid", "type": "occurrence.complete",
     "payload": {"occurrence_id": "uuid", "completed_at": "..."}},
    {"operation_id": "uuid", "type": "occurrence.reopen", "payload": {"occurrence_id": "uuid"}}
  ]
}
```

Response: `{results[], changes: {categories[], tasks[], occurrences[]}, cursor}`. Each
result is `{operation_id, status: applied|conflict|rejected, entity, error, replayed}`.
At most 100 operations per request. Replayed operation IDs return the stored result.
