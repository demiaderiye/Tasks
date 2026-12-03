# API Design — `/api/v1/`

Live OpenAPI schema: `GET /api/v1/schema/` · Swagger UI: `/api/v1/docs/`.

## Conventions

- JSON only. Authentication: `Authorization: Bearer <access JWT>` on everything except
  register/login/refresh/logout.
- **Errors** always use one envelope:
  `{"error": {"code": "...", "message": "...", "details": {...}}}`.
  `validation_error` details map field → messages. Domain codes include
  `invalid_completed_at`, `invalid_occurrence_key`, `occurrence_upcoming`,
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
| GET/PATCH | `/profile/` | User profile + nested `settings` (`timezone`). Notification preferences are per device, not here. |
| GET/POST | `/categories/` | List / create own categories. |
| GET/PATCH/DELETE | `/categories/{id}/` | Manage a category; delete detaches its tasks. |
| GET/POST | `/tasks/` | List (filters below) / create. Optional client `id`. |
| GET/PATCH | `/tasks/{id}/` | Read / partially update. `recurrence` is validated as a whole object. |
| POST | `/tasks/{id}/archive/`, `/tasks/{id}/unarchive/` | Idempotent archive state changes. |
| GET | `/tasks/{id}/history/` | Paginated completion history, including reopened completions. |
| GET | `/occurrences/today/` | `{date, due_today[], overdue[], summary}` in the user's timezone. Each list: higher priority first, then due time (untimed last), title, occurrence key; `overdue` by date first (docs/architecture.md §3b, "List order"). |
| GET | `/occurrences/upcoming/` | Paginated future occurrences in a bounded local-date range, each with its task summary (below). |
| GET | `/occurrences/{id}/` | One occurrence with derived `state`. |
| POST | `/occurrences/{id}/complete/` | `{completed_at?}` → `{completion, occurrence}`: 201 created, or 200 if already completed. |
| POST | `/occurrences/{id}/reopen/` | Reopen the active completion (no-op if open) → `{occurrence}`. |
| POST | `/sync/` | Offline push + pull (below). |
| GET | `/streaks/` | `{daily: {current, longest}, tasks: [{task_id, task_title, current, longest}]}` (active recurring tasks only). Computed on read. |
| GET | `/weekly-completion/` | `?week_of=` (default: today) → the week's completion rate (below). Computed on read. |

**Task list filters:** `search`, `category`, `priority`, `difficulty`, `recurring`,
`status` = `open` | `completed` | `archived` | `all` (default: active tasks only).
The list is ordered by priority (highest first), then newest, then id.

## Task representation

```json
{
  "id": "uuid", "title": "Gym", "description": "", "category": "uuid|null",
  "priority": 3, "difficulty": 4, "due_date": null, "due_time": "07:30:00",
  "reminders": [
    {"id": "uuid", "minutes_before": 15, "time_of_day": null},
    {"id": "uuid", "minutes_before": null, "time_of_day": "06:45:00"}
  ],
  "timezone": "America/Chicago", "is_active": true,
  "recurrence": {"frequency": "weekly", "interval": 1, "weekdays": [0, 2, 4],
                 "month_day": null, "start_date": "2026-11-12", "end_date": null},
  "created_at": "...", "updated_at": "..."
}
```

`recurrence: null` = one-time task (use `due_date`). Recurring tasks must not send
`due_date`. The schedule fields describe the current schedule version
(`schedule_version`); changing any of them, including switching between one-time and
recurring, appends a version effective from today (docs/architecture.md §3). A client may
send its own `id` (offline creation); a one-time task's occurrence key then follows from it
(`"<id>:<due_date>"` or `"<id>:undated:1"`).

**Reminders:** `reminders` is the task's full set of reminder rules (up to 5); each
occurrence of the task gets one notification per rule. A rule has exactly one anchor:

- `minutes_before` (0 = at the due time, up to 10080 = 7 days): needs a `due_time`.
- `time_of_day`: wall time on the occurrence's date, in the task's timezone (the only kind
  an untimed task can have). Seconds are dropped.

Rules need a date to anchor to: a recurring schedule or a one-time `due_date` (an undated
task: 400 "Set a due date to get reminders."). Offsets need a `due_time` (400 "Reminders
before the due time need a due time."). Two rules with the same anchor, or more than 5,
are a 400. `id` is optional (the server generates one); clients that work offline send
their own UUIDs. Sending `reminders` replaces the whole set; omitting it (PATCH) keeps it;
`[]` clears it. A rule id that belongs to another task is a conflict (sync: `rejected`).
Rules are ordered offsets furthest ahead first, then times of day. The server only stores
rules: each device schedules its own local notifications (docs/architecture.md §4a).

## Occurrence representation

`{id, task, scheduled_for, due_at, is_cancelled, state, schedule_version, completion_id, completed_at, updated_at}`.
Occurrences are virtual: `id` is the stable key `"<task id>:<YYYY-MM-DD | undated:n>"`,
used in `/occurrences/{id}/...`. Anything else, including a bare occurrence UUID from before
virtual occurrences, is a 400 `invalid_occurrence_key`; a well-formed key of an unknown or
foreign task is a 404.
`is_cancelled` is always `false`. `state` ∈ `completed, upcoming, due_today, unscheduled,
overdue, missed` (see docs/architecture.md §3). History entries carry `occurrence` (key),
`scheduled_for` and `schedule_version` recorded at completion time.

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
     "payload": {"occurrence_key": "<task id>:2026-11-12", "completed_at": "..."}},
    {"operation_id": "uuid", "type": "occurrence.reopen",
     "payload": {"occurrence_key": "<task id>:2026-11-12"}}
  ]
}
```

`occurrence_key` is required for occurrence operations; a malformed one is rejected with
`invalid_occurrence_key`. The `occurrence_id` alias of older builds was removed (tasks 0009).

Response: `{results[], changes: {categories[], tasks[], occurrences[],
replaced_occurrence_tasks[]}, cursor}`; clients drop their non-pending occurrences of the
listed tasks before upserting `occurrences`. Each
result is `{operation_id, status: applied|conflict|rejected, entity, error, replayed}`.
(Results stored by the RPG project may hold an extra `rewards` key; it is never returned.)
At most 100 operations per request. Replayed operation IDs return the stored result.

## Upcoming

`GET /occurrences/upcoming/` lists scheduled occurrences of active tasks, each with
`task: {id, title, category, priority, difficulty}` (the shape Today's lists use,
`OccurrenceWithTask`), ordered by date and then Today's order, paginated like other lists.

| Parameter | Meaning |
|---|---|
| `start`, `end` | Inclusive user-local dates. Default: tomorrow through 7 days ahead (`UPCOMING_DEFAULT_DAYS`); `end` alone defaults to 7 days from `start`. `start` ≥ today, `end` ≤ today + 30 (`OCCURRENCE_WINDOW_DAYS`, the devices' sync window), `start` ≤ `end`; otherwise `validation_error`. |
| `category`, `priority`, `recurring` | As in the task list. `recurring=true` / `false` keeps recurring / one-time occurrences. A foreign category simply matches nothing. |
| `status` | `open` (default): not completed; `completed`: completed ahead of the date (one-time tasks only); `all`. |

Overdue and missed occurrences never appear (Today and task history show them). Undated
one-time tasks are not scheduled on a day, so they are not listed. Presets map to ranges:
Tomorrow = `start=end=tomorrow`, Next 7 days = the default, Next 30 days = `end=today+30`.

## Weekly completion rate

`GET /weekly-completion/?week_of=YYYY-MM-DD` (any date in the week; default today; Monday
weeks; never a future week, at most 52 weeks back):

```json
{
  "week_start": "2026-11-09", "week_end": "2026-11-15", "counted_through": "2026-11-12",
  "scheduled": 6, "completed": 4, "completion_percent": 66,
  "days": [{"date": "2026-11-09", "scheduled": 2, "completed": 2}, ...]
}
```

`scheduled` counts each eligible occurrence once, through `counted_through` (today in the
current week, so later days do not lower the rate); `completed` counts those with an
active completion, including late ones. `completion_percent` is rounded down and is `null`
when nothing was scheduled. `days` covers `week_start` … `counted_through`. Definition and
limitations: docs/architecture.md §3b.

## Streaks

Computed by the server from completion history (rules: docs/architecture.md §3a); clients
only display them. Completing an occurrence raises the stored longest values in the same
transaction; reopening never lowers them. The task completion and sync responses carry no
streak data: clients refetch `/streaks/` after a sync.
