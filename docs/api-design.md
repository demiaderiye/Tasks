# API Design — `/api/v1/`

Live OpenAPI schema: `GET /api/v1/schema/` · Swagger UI: `/api/v1/docs/`.

## Conventions

- JSON only. Authentication: `Authorization: Bearer <access JWT>` on everything except
  register/login/refresh/logout.
- **Errors** always use one envelope:
  `{"error": {"code": "...", "message": "...", "details": {...}}}`.
  `validation_error` details map field → messages. Domain codes include
  `invalid_completed_at`, `occurrence_upcoming`,
  `occurrence_missed`, `occurrence_cancelled`, `task_archived`, `conflict`, `invalid_token`,
  and for progression `character_not_found` (404), `character_exists` (409),
  `insufficient_attribute_points` (409), `attribute_limit_exceeded`, `invalid_allocation`,
  `reward_already_spent` (409).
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
| GET/POST | `/tasks/` | List (filters below) / create. Optional client `id`. |
| GET/PATCH | `/tasks/{id}/` | Read / partially update. `recurrence` is validated as a whole object. |
| POST | `/tasks/{id}/archive/`, `/tasks/{id}/unarchive/` | Idempotent archive state changes. |
| GET | `/tasks/{id}/history/` | Paginated completion history, including reopened completions. |
| GET | `/occurrences/today/` | `{date, due_today[], overdue[], summary}` in the user's timezone. |
| GET | `/occurrences/{id}/` | One occurrence with derived `state`. |
| POST | `/occurrences/{id}/complete/` | `{completed_at?}` → 201 created, or 200 if already completed. |
| POST | `/occurrences/{id}/reopen/` | Reopen the active completion (no-op if open). |
| POST | `/sync/` | Offline push + pull (below). |
| GET | `/characters/catalog/` | Classes (with starting attributes), attributes, skills, `default_skill`. |
| POST | `/characters/` | `{id?, name, character_class}` → character sheet. 201 created; 200 when the same client `id` is resent; 409 if another character exists. |
| GET | `/characters/me/` | Character sheet (below); 404 `character_not_found` if none. Never creates one. |
| POST | `/characters/me/allocate-attributes/` | `{strength?, intelligence?, dexterity?, vitality?}` points to add → sheet. Permanent. |
| GET | `/characters/me/rewards/` | Paginated reward ledger (grants and reversals), newest first, with task title. |
| GET | `/category-skills/` | Every owned category with the skills it trains. |
| PUT | `/category-skills/{category_id}/` | `{skills: [...]}` replaces the set (PUT because it is a whole-set replacement). |

**Task list filters:** `search`, `category`, `priority`, `difficulty`, `recurring`,
`status` = `open` | `completed` | `archived` | `all` (default: active tasks only).

## Task representation

```json
{
  "id": "uuid", "title": "Gym", "description": "", "category": "uuid|null",
  "priority": 3, "difficulty": 4, "due_date": null, "due_time": "07:30:00",
  "reminder_time": "07:00:00", "reminder_repeat_interval_minutes": 15,
  "timezone": "America/Chicago", "is_active": true,
  "recurrence": {"frequency": "weekly", "interval": 1, "weekdays": [0, 2, 4],
                 "month_day": null, "start_date": "2026-11-12", "end_date": null},
  "created_at": "...", "updated_at": "..."
}
```

`recurrence: null` = one-time task (use `due_date`). Recurring tasks must not send
`due_date`. The schedule fields describe the current schedule version
(`schedule_version`); changing any of them, including switching between one-time and
recurring, appends a version effective from today (docs/architecture.md §3). `occurrence_id`
on create is deprecated (accepted from older clients as an alias).

**Reminders:** `reminder_time` is a local time of day applied to each occurrence's date
(task timezone); one-time tasks need a `due_date` for it. `reminder_repeat_interval_minutes`
(5–240, or `null` for a single reminder) requires `reminder_time`. The server only stores
these settings; devices schedule the notifications.

## Occurrence representation

`{id, task, scheduled_for, due_at, is_cancelled, state, schedule_version, completion_id, completed_at, updated_at}`.
Occurrences are virtual: `id` is the stable key `"<task id>:<YYYY-MM-DD | undated:n>"`,
used in `/occurrences/{id}/...` (a legacy occurrence UUID is also accepted there).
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

`occurrence_id` (a legacy occurrence UUID, or a key) is still accepted in place of
`occurrence_key` for older builds.

Response: `{results[], changes: {categories[], tasks[], occurrences[],
replaced_occurrence_tasks[]}, cursor}`; clients drop their non-pending occurrences of the
listed tasks before upserting `occurrences`. Each
result is `{operation_id, status: applied|conflict|rejected, entity, error, replayed,
rewards}`. `rewards` is the server-confirmed reward entry for `occurrence.complete` (the
reversal for `occurrence.reopen`), or `null`; it is stored with the result, so a replay
reports the same entry.
At most 100 operations per request. Replayed operation IDs return the stored result.

## Progression (Phase 2)

All values are computed by the server; clients only display them.

**Character sheet** (`/characters/me/` and every endpoint that changes a character):

```json
{
  "id": "uuid", "name": "Aria", "character_class": "mage", "ruleset_version": 2,
  "appearance": {"body": "16", "hair": "1", "hair_color": "dark_brown", "dress": null, "...": "..."},
  "appearance_version": 2,
  "progress": {"level": 2, "total_xp": 150, "xp_into_level": 50,
               "xp_required_for_next_level": 282, "is_max_level": false},
  "gold": 70, "unspent_attribute_points": 3,
  "attributes": {"strength": 3, "dexterity": 4, "vitality": 4, "intelligence": 7,
                 "wisdom": 8, "charisma": 4},
  "equipment_bonuses": {"wisdom": 2, "...": 0}, "effective_attributes": {"wisdom": 10, "...": 0},
  "max_attribute_value": 100,
  "skills": [{"skill": "arcana", "name": "Arcana", "attribute": "wisdom", "proficient": true,
              "effective_value": 8, "progress": {"level": 1, "...": 0}}],
  "return_bonus": null,
  "created_at": "...", "updated_at": "..."
}
```

**Reward entry**, returned as `rewards` by `POST /occurrences/{id}/complete/` (the grant,
also on a retried request), `POST /occurrences/{id}/reopen/` (the reversal) and sync
results; `null` when the user has no character or the completion predates it:

```json
{"id": "uuid", "kind": "grant", "source_type": "task_completion",
 "character_xp": 50, "gold": 20, "bonus_gold": 0,
 "skill_xp": [{"skill": "knowledge", "skill_xp": 25}],
 "level_before": 3, "level_after": 4, "leveled_up": true,
 "attribute_points_awarded": 3, "created_at": "..."}
```

Reversals have `kind: "reversal"` and negative amounts. Reward history entries add
`source_key`, `task_id`, `task_title`, `completed_at` and `chest_key`; chest purchases
appear as `kind: "spend"`, `source_type: "chest_opening"` with negative gold.

## Progression (Phase 3)

| Method | Path | Notes |
|---|---|---|
| GET | `/characters/catalog/` | Classes (with `starting_items`, including the class outfit), attributes (with `abbreviation`, e.g. "STR"), skills (with governing `attribute`), `item_categories` (`key`, `name`, Ionicons `icon`), items (with `appearance`: layer position → outfit piece or base option, or `null` to hide a base clothing layer; and `item_set`), `item_sets` (`key`, `name`, `description`, `character_class` or null for chest-only sets), rarities, slots, chests **with odds** (`weight`, `chance_percent`), streak milestones, return-bonus rules. (2026-11-14: classes no longer carry `default_appearance`; class looks are outfit items.) |
| POST | `/characters/` | Accepts `appearance` (partial; missing layers use the default look). Grants and equips the class starting kit and outfit (once, even when retried with the same `id`). |
| PATCH | `/characters/me/appearance/` | `{"appearance": {layer: option or null, "hair_color": ...}}` → sheet; only the named layers change. Cosmetic only: base-set options only (outfit pieces are rejected; they come from equipped items), equipment untouched. 400 `invalid_appearance` with per-field `details` (unknown layer/option/color, empty required layer, dress clash). |
| GET | `/characters/me/inventory/` | Paginated owned items (`item_key`, `quantity`, `equipped_slot`, `source`). |
| POST | `/characters/me/inventory/{id}/equip/` · `.../unequip/` | → sheet. Only the character's own items (404 otherwise, so unowned guard gear can never be equipped). Swaps out the slot's current item atomically. 400 `item_not_equippable`. |
| GET | `/characters/me/chests/` | Paginated opening history (cost, version, rolled items). |
| POST | `/characters/me/chests/` | `{"opening_id": "uuid", "chest": "wooden"}` → 201 `{opening, gold}`; the same `opening_id` again → 200 with the original result. 409 `insufficient_gold`, 400 `unknown_chest`. |
| GET | `/characters/me/streaks/` | `{daily: {current, longest, next_milestone}, tasks: [{task_id, task_title, current, longest, next_milestone}]}` (recurring tasks only). |

All endpoints answer 404 `character_not_found` until a character exists. Every value is
computed by the server, including rolls, streaks, bonuses and effective values.
