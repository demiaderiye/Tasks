# Architecture — Phase 1 (tasks), Phase 2 (progression), Phase 3 (RPG systems)

## 1. Overview

```
mobile (Expo/React Native, offline-first)          backend (Django + DRF)
┌───────────────────────────────┐   HTTPS/JSON   ┌────────────────────────────┐
│ Screens (expo-router)         │  /api/v1/...   │ views (thin)               │
│   └ hooks (TanStack Query)    │ ─────────────▶ │   └ serializers (validate) │
│       └ local repository      │                │   └ services (rules, tx)   │
│           (expo-sqlite)       │                │   └ selectors (reads)      │
│       └ sync engine ──────────┼── POST /sync ─▶│ models + PG constraints    │
└───────────────────────────────┘                └────────────────────────────┘
```

Backend apps:

| App | Responsibility |
|---|---|
| `apps.accounts` | Custom `User` (email login), `UserSettings`, registration/JWT auth, profile |
| `apps.tasks` | Categories, tasks, recurrence, occurrences, completion, task history |
| `apps.sync` | Offline operation intake (`SyncOperation` idempotency log) and change feed |
| `apps.progression` | Characters, attributes, skills, gold, the reward ledger, progression rulesets (§7) |
| `apps.core` | Cross-cutting API plumbing only: error envelope, domain exception base, pagination |

`apps.sync` depends on `apps.tasks` and `apps.progression`; `apps.tasks` never imports
`apps.sync`. `apps.progression` reacts to completions only through the event contract
(§6). The task *domain* modules (models, services, completion, scheduling, events) never
import progression; only the occurrence API (`apps/tasks/views.py`, `serializers.py`)
reads the recorded reward entry so the completion response can include it.

## 2. Key decisions

| Decision | Rationale / tradeoff |
|---|---|
| Django 5.2 LTS, DRF, PostgreSQL 17 | LTS support window to 2028; PG partial unique indexes and array fields used for invariants. |
| Custom `User` (`AbstractUser`, email as login) | Django recommends a custom user from day one; swapping later is a painful migration. |
| JWT via `djangorestframework-simplejwt` with refresh rotation + blacklist | Stateless access tokens suit mobile; rotation + blacklist give real logout and stolen-refresh mitigation. Tokens kept in `expo-secure-store`. |
| UUID primary keys for user-owned domain rows | Clients create tasks offline with stable IDs; no enumerable IDs. |
| Virtual occurrences, versioned schedules (refactor, 2026-11-13) | Occurrences are computed from `TaskSchedule` versions for the requested range; only tasks, schedule revisions and completions are stored. Deterministic keys give the stable identity materialized rows used to provide, without a rolling window, cron job or tombstones. Tradeoff: reads compute instead of query (bounded ranges, one batched completion query). |
| GET never mutates | Nothing is materialized anywhere any more, so the rule holds trivially. |
| Completion state derived from `TaskCompletion` | One source of truth, no drift. History is append-only and self-describing (key, date, schedule version). |
| Optimistic concurrency for offline edits | Updates carry `base_updated_at`; stale updates are rejected as conflicts and the server copy wins. Never silently overwrites newer server data. |
| Django signals as the completion event contract, sent **inside** the completion transaction | Reuses a framework mechanism; no broker. In-transaction dispatch (Phase 2) makes a completion and its reward commit or roll back together, so a reward can never be lost after a committed completion. Receivers may only do transactional DB work. |
| Categories are online-only to manage | Keeps the offline op set small for the MVP; categories are read offline. |
| Schedule changes are prospective revisions | Any change (including one-time ⇄ recurring) appends a version effective from the user's local today; earlier dates keep the version that governed them, so history keeps its meaning. |
| "Today" = the user's *current* timezone | Today lists, eligibility and revision dates follow `UserSettings.timezone`; each schedule version's `timezone` only anchors `due_at`. |
| Mobile UI reads only SQLite | One data path online and offline; TanStack Query wraps local reads (`networkMode: 'always'`) and is invalidated after each sync. |

## 3. Scheduling and recurrence semantics

**Four identities, never interchangeable:** the *task* (persistent activity, ID never
changes), the *schedule version* (`TaskSchedule`: when it occurs), the *occurrence*
(one logical scheduled instance, a virtual value with a stable key), and the *completion*
(`TaskCompletion`, one row per complete → reopen cycle, the unit rewards reference).

- **Schedule versions.** A task has ordered, immutable versions: one-time (`due_date`,
  possibly undated) or recurring (frequency rule). Each governs the half-open local-date
  range `[effective_from, effective_until)`; versions never overlap (PostgreSQL exclusion
  constraint) and exactly one is current. A change closes the current version and appends
  one effective from the user's local today (a same-day revision leaves an empty range).
  The only write a version ever gets after creation is `effective_until`.
- **Virtual occurrences** (`apps/tasks/timeline.py`, pure; `occurrences.py` merges
  completions in one query). Recurring versions generate dates inside their range and
  their own start/end, never before the day they were created (no fabricated backlog).
  A one-time version may sit before its range (backdated due date) but never after it.
  Nothing is stored for future dates; no job extends anything.
- **Occurrence key:** `"<task id>:<YYYY-MM-DD>"`, or `"<task id>:undated:<segment>"`.
  - *Logical-instance rule:* at most one instance per task per local date, whichever
    version generates it (by construction, plus the partial unique index on active
    completions `(task, occurrence_key)`). Overlapping or replaced versions therefore can
    never yield two rewardable instances for one day.
  - *One-time segments:* a run of consecutive one-time versions keeps **one** logical
    instance even when its date moves; a completion carries over, so moving a completed
    task's date never makes it completable again. Returning to one-time after a recurring
    period starts a new segment (new work).
  - Dates, not times: a task occurs at most once per day, so DST and timezone changes
    can never shift or duplicate a key. Intra-day recurrence would add a time component.
- All arithmetic is on **local dates** in each version's IANA `timezone` (captured when
  the version is created). `due_time` + date → `due_at`; inside a spring-forward gap,
  zoneinfo (`fold=0`) resolves to the post-transition instant.
- Frequencies: `daily` every `interval` days from `start_date`; `weekly` on `weekdays`
  (Mon=0..Sun=6) every `interval` weeks counted from the start week; `monthly` on
  `month_day` every `interval` months (last day in shorter months); `end_date` inclusive.
- **Conversions** (all prospective; history untouched): one-time → recurring keeps the old
  completion and generates from today; recurring → one-time keeps past instances and adds
  the one-time instance; frequency, weekday, due-time and timezone changes apply from
  today. An overdue instance of an earlier version stays overdue until resolved
  (one-time) or superseded (recurring); future instances of a replaced version disappear.

### Occurrence states (derived, relative to "today" in the task's timezone)

| State | Rule |
|---|---|
| `completed` | Has an active (not reopened) completion |
| `cancelled` | Not generated by the schedule (only seen as a completion error code) |
| `upcoming` | Pending, `scheduled_for` > today |
| `due_today` | Pending, `scheduled_for` = today |
| `unscheduled` | Pending one-time task with no due date |
| `overdue` | Pending, `scheduled_for` < today, and no later instance of the same task is on/before today (search bounded by `OVERDUE_LOOKBACK_DAYS`) |
| `missed` | Pending recurring occurrence superseded by a later occurrence on/before today |

**Completion eligibility:** task active, instance generated by the schedule, and either
one-time (early or late) or recurring with state `due_today`/`overdue` as of the local date
of `completed_at`. Offline completions may be backdated at most `MAX_COMPLETION_BACKDATE`.

**Schedule revisions vs offline completions:** the instance is looked up in the schedule
*as it stood at `completed_at`* (versions created later are ignored), then in the current
schedule (this device's own offline edit synced first). A revision made on another device
before the completion syncs therefore never invalidates it, and the completion records
the version that generated the instance. Completions and schedule revisions both lock the
task row, so they are serialized.

**Reopen** is allowed when the instance would again be completable under the current
schedule; an instance the current schedule no longer generates cannot be reopened
(`occurrence_cancelled`), so it is never stranded. Reopening sets `reopened_at`; rows are
never deleted.

## 4. Offline synchronization (MVP)

- The mobile UI reads **only** from SQLite. Writes go to SQLite immediately and append a
  pending operation (client-generated `operation_id` UUID) to a local outbox.
- `POST /api/v1/sync/` sends `{cursor, operations[]}` and receives
  `{results[], changes, cursor}`. Operations are applied in order, each in its own
  transaction, through the same serializers and services as the REST endpoints.
- **Idempotency:** `SyncOperation(user, operation_id)` is unique. A replayed operation returns
  the stored result without re-applying.
- **Operation types:** `task.create`, `task.update`, `occurrence.complete`,
  `occurrence.reopen`. Archiving travels inside `task.update` as `changes.is_active`, so
  every change to one task coalesces into a single queued operation (an archive followed
  by an edit would otherwise make the device conflict with itself, because the archive
  bumps `updated_at`).
- **Conflict rules:**
  - `task.update` carries `base_updated_at`; if the server row is newer → `conflict`, not
    applied; the client replaces its local row with the server copy and tells the user.
  - Outbox coalescing: offline edits (including archive state) of the same task merge into
    one pending op (or into a pending `task.create`); complete followed by reopen of the
    same occurrence cancels out. Entries already in flight are never merged into; when
    their result arrives, later pending updates are rebased onto the returned
    `updated_at` because they were made on top of that change.
  - Completing an already completed instance / reopening an open one → `applied` no-op
    returning current state (idempotent by meaning, not only by operation ID). Two
    devices completing the same instance produce one completion.
  - Occurrence operations send `occurrence_key`. `occurrence_id` is still accepted: older
    builds send a materialized occurrence UUID (resolved through the frozen
    `LegacyTaskOccurrence` rows) or a key they received from the new feed.
  - Business-rule failures → `rejected` with an error code; the client rolls back the
    local change.
- **Change feed:** categories in full; tasks changed since `cursor`; occurrences computed
  for the device window (`SYNC_OCCURRENCE_LOOKBACK_DAYS` back, `OCCURRENCE_WINDOW_DAYS`
  ahead, plus every one-time instance). Incrementally it sends every occurrence of tasks
  changed since the cursor (listed in `replaced_occurrence_tasks`: the device drops its
  non-pending rows for them first), dates that entered the window since the last sync, and
  instances whose completion changed. The cursor is taken *before* reading, minus a small
  overlap; upserts are idempotent, so overlap is harmless.
- The device runs no recurrence engine. One-time instances get deterministic keys, so they
  can be completed before the first sync; recurring instances (and those after an offline
  schedule edit) arrive with the next sync. The SQLite v3 migration re-keyed cached rows
  and queued operations from row UUIDs to keys.
- **No rewards are computed on the client** — not now, not in later phases.

## 4a. Task reminders

- Settings live on the task (`reminder_time`, `reminder_repeat_interval_minutes`), so
  they sync like any other task field (`task.create` / `task.update`, change feed).
- Delivery is **local notifications** (`expo-notifications`), scheduled on the device.
  They fire offline and need no push infrastructure.
- The first reminder fires at the reminder time on each occurrence's date, in the task's
  timezone (the same zone that anchors `due_at`). With an interval, follow-ups fire every
  N minutes until the occurrence is completed, its day ends, or `MAX_REMINDER_REPEATS`
  (12) follow-ups have fired. Bounds live in `apps/tasks/config.py`, mirrored by
  `mobile/src/constants/tasks.ts`.
- `reminderScheduler.reconcileReminders` replaces the app's pending reminders with a
  fresh plan after every local task write, every sync, settings changes and app
  foregrounding. A completed occurrence (even offline) is simply absent from the next
  plan, which cancels its follow-ups. The plan keeps the soonest 60 notifications from
  the next 7 days, under iOS's 64-pending limit.
- Notification permission is requested when the user first saves a task with a
  reminder, or turns notifications on in Settings. `UserSettings.notifications_enabled`
  is the master switch. Sign-out cancels pending reminders so task titles don't appear
  on the lock screen.
- Android delivers with `bestEffort` timing (no exact-alarm permission), so a reminder
  can arrive a few minutes late under Doze.

## 5. Testing and quality

- Backend: pytest + pytest-django against PostgreSQL (constraints are part of the contract),
  factory_boy fixtures, time frozen with `time-machine` for date/DST tests. Pure recurrence
  functions tested without the DB. Ruff lint + format, mypy (django-stubs).
- Mobile: TypeScript strict, ESLint, Prettier, Jest (`jest-expo`) + React Native Testing Library.
  Pure logic (occurrence state, outbox coalescing, sync result application) is tested in isolation.
- CI: GitHub Actions jobs for backend (PG service) and mobile.

## 6. Task ↔ progression integration boundary

- **Stable identifiers:** `TaskCompletion.id` (UUID) is the unit of reward. Completing an
  occurrence creates a new completion row and reopening marks it `reopened_at`; a
  reopened row never becomes active again. One completion is therefore exactly one
  complete → (optional) reopen cycle, and the ledger allows one grant and one reversal per
  completion (DB-unique on `(task_completion, kind)`). Pinned by
  `tests/test_completion.py::TestCompletionEventContract`.
- **Event contract** (`apps/tasks/events.py`): `task_completed` and
  `task_completion_reopened` Django signals carrying frozen dataclasses
  (`TaskCompletedEvent(completion_id, occurrence_key, schedule_id, task_id, user_id,
  category_id, difficulty, scheduled_for, completed_at)`), dispatched with `send()` inside the
  completion transaction; a receiver that raises aborts the completion. Task code never
  imports progression code; `apps/progression/receivers.py` connects to the signals.
- **Category → skill mapping** is `CategorySkill`, owned by progression; categories carry
  no RPG fields. **Difficulty** (1–5) stays on the task; all reward math lives in
  `apps/progression/config.py` and `rewards.py`.
- **Godot client** uses the same versioned `/api/v1/` endpoints and JWT auth.
- **Config:** scheduling rules in `apps/tasks/config.py`, game balance in
  `apps/progression/config.py`, environment config in `config/settings.py` via env vars.

## 7. Character progression (Phase 2)

**Rulesets and versioning.** `apps/progression/config.py` defines typed, versioned
`ProgressionRuleset`s (level curves, rewards by difficulty, attribute points per level,
attribute cap, default skill) and data-driven catalogs (classes with starting
attributes, attributes, skills). Each character stores `ruleset_version` and every ledger
entry stores the version that priced it. Published rulesets are never edited; a rebalance
adds a version and migrates characters explicitly.

**Level curve.** Advancing from level L costs `floor(100 × L^1.5)` XP (skills: base 50).
The floor is computed with an exact integer root, so thresholds are identical on every
platform. Cumulative thresholds are precomputed once per curve and looked up by binary
search. Character levels cap at 50 and skill levels at 25; XP beyond the cap is still
recorded so reversals stay exact. Stored XP and gold are integers (BigInteger).

**Attribute points follow the highest level ever reached.** The level always follows
total XP, so a reversal can lower it. Attribute points (3 per level) are paid only the
first time a level is reached and are never taken back. Allocations therefore stay valid
after a reversal, and complete/reopen cycles cannot farm points. Allocation is permanent
(no respec), validated server-side, and serialized by a lock on the character row.

**Reward ledger.** `RewardGrant` is one append-only ledger for XP, gold and skill XP
(lines in `RewardSkillXp`). Amounts are signed: a reversal copies its grant's recorded
amounts negated, never re-pricing them. Every stored balance (`Character.total_xp`,
`gold`, `SkillProgress.total_xp`) equals the sum of the character's entries and changes
only in the transaction that writes the entry. Gold uses this same ledger instead of a
separate currency table; future spending can add a new entry kind.

**Idempotency and concurrency.** The reward is written inside the completion transaction
(§6). The ledger locks the character row; the completion service already holds the
task lock, so the lock order is always task → character. It then checks for
an existing entry, and the partial unique index is the database-level guarantee behind
that check. Retried requests, replayed sync operations, duplicate event processing and
concurrent requests all resolve to the single existing entry
(`tests/test_progression_concurrency.py` exercises real two-connection races).

**Policies.**
- Only completions made after the character was created earn rewards; there is no
  backfill. Completing tasks without a character stays fully valid, and characters are
  never created implicitly.
- Skill XP is split evenly across the skills the task's category maps to. The remainder
  goes to the earliest skill in catalog order. A category without an explicit mapping
  trains the skills its name suggests (`SKILL_KEYWORDS`, whole-word prefixes), else the
  ruleset's default skill (Investigation).
- Reopening is refused (409 `reward_already_spent`) if the character no longer has the
  gold to return (including any milestone or welcome-back gold the completion earned).
  This keeps balances non-negative and stops complete → buy chest → reopen loops from
  minting gold now that chests spend it.

**Mobile.**
- The client never computes rewards or levels; it formats server values.
- The character sheet is fetched online and cached read-only in the SQLite `meta` table.
  Offline, it is shown with "Offline · showing data from …", and sign-out's
  `clearUserData` removes it.
- Offline completions travel through the existing outbox. Their cards say "Rewards
  pending sync", and rewards appear only from the server's sync result (`rewards` per
  operation), after which the sheet is refetched.
- Creation, allocation, reward history and category skills are online-only, like
  category management.

**Future combat.** Derived combat stats (health, damage, initiative, crit) will be computed
from effective attributes (§8) and are never stored. Classes' `primary_attributes`,
`preferred_weapons` and `combat_role` are the hooks for class abilities.

## 8. Phase 3 — attributes, skills, classes, items, streaks, chests

**Content is code, state is data.** Catalogs live in typed modules: `catalog.py`
(attributes, skills, appearance options, category keywords), `classes.py` and `items.py`
(items, rarities, slots, weapon categories, chests). Their colors (skin, hair, eyes,
outfits, class themes, rarities) are named in `palette.py`, so content modules hold no
hex literals; the mobile app's own colors are all in `constants/theme.ts`. Rows store only keys, and
DB check constraints keep keys in the catalog. `/characters/catalog/` serves all of it,
so the client never hardcodes balance or content.

**Six attributes, fifteen skills.** Strength, Dexterity, Vitality, Intelligence, Wisdom,
Charisma. Each skill has one governing attribute (see `catalog.py`). The Phase 2
skills without an equivalent (`discipline`, `productivity`) were first kept as retired
keys, then removed with their data (progression 0006, see the migration policy below).

**Base vs effective values.** Allocation and migrations change only *base* attributes
(`CharacterAttributes`). Equipment modifiers are summed on read (`stats.py`):
`effective = base + modifiers`, and `skill value = effective attribute // 2 + skill level
+ proficiency bonus` (2 in ruleset v2, for the class's proficient skills). Nothing derived
is stored, so equipping or unequipping can never corrupt a base value.

**Classes.** Fighter, Ranger, Rogue, Mage, Summoner and Monk. Each has two primary
attributes, starting attributes totalling 30, proficient skills, preferred weapon
categories, a starting kit, a combat role and a theme color. The starting kit is
granted inside the creation transaction.

**Appearance.** Appearance is a versioned JSON of feature → option keys
(`APPEARANCE_VERSION`). It is validated against the catalog on create and
`PATCH /characters/me/appearance/`. It is cosmetic only and never touches progression.
Adding options is compatible; removing or renaming one needs a new version and a data
migration. The mobile portrait is a **layered placeholder made of plain Views**, one layer
per feature. No art assets exist yet; drawn layers can replace them later without
changing stored data.

**Inventory and equipment.** `InventoryItem` is one row per owned equipment piece. Each
stackable item has one stack row, capped at `max_stack`. Equipping locks the character,
checks that the item has a slot, and moves any current occupant of that slot out in the
same transaction. A partial unique index (one item per slot) is the database guarantee.

**Streaks** (`streak_rules.py` is pure; `streaks.py` reads data):
- *Task streak:* consecutive **scheduled instances** of one recurring task completed, not
  calendar days. Off-days of a Mon/Wed/Fri task don't break it, and it survives schedule
  revisions because instances come from the virtual timeline.
- *Daily streak:* consecutive days on which **every** instance scheduled for that day
  was completed **by the end of that day** in the user's timezone, judged by server
  `completed_at`. Days with nothing scheduled are neutral. Today counts only once
  finished and never breaks the run while still open. A late completion does not repair
  a past day. Archiving a task does not buy a perfect day: a task counts for every day
  before its `archived_at`.
- Both are recomputed from history (`STREAK_LOOKBACK_DAYS` = 366) after each grant.
  `StreakRecord` keeps only the best-ever length, a historical achievement that is not
  lowered by reopens.
- *Milestones* (3/7/14/30) pay gold through the ledger as `streak_milestone` entries
  keyed `task:<id>:<run start>:<length>` or `daily:<run start>:<length>`. Each entry is
  attached to the completion that reached it, and the unique
  `(task_completion, source_type, source_key, kind)` makes each payout once-only.
  Reopening that completion reverses its milestones too, and rebuilding the run pays
  again exactly once.

**Return-after-inactivity bonus** (`return_bonus.py`, ruleset v2):
- *Trigger:* the first completion after ≥ 7 days without one, judged by server
  `completed_at`, never client clocks. A first-ever completion is not a return.
- *Effect:* ×1.5 **gold only**, never XP, on the next 3 completions within 48 h, capped
  at 75 bonus gold in total.
- *Limits:* at most once per 30 days (cooldown), and one bonus per triggering completion
  (unique `triggered_by`).
- *Ledger:* the extra gold is recorded as `bonus_gold` on the task grant and linked to the
  `ReturnBonus`.
- *Reopening:* the gold is reversed, but the use is not refunded, so complete/reopen
  cannot farm it.

**Chests: earned gold only.**
- Chests cost gold from the ledger (a `spend` entry, `source_type = chest_opening`).
- There are no real-money purchases, no premium currency, and no paid randomized rewards.
- The server rolls with `secrets.SystemRandom`, from weights published with the catalog.
  The UI shows each item's percentage before buying.
- *Idempotency:* the client sends an `opening_id` per purchase, so a retry returns the
  original result (200) instead of buying again.
- *Concurrency:* the purchase locks the character row and is refused with 409 if gold is
  short.
- *Audit:* each opening stores the chest key, version and cost, and its rolled items as
  `ChestOpeningItem` rows.
- Future redeemable codes or new currencies must **not** bypass these restrictions
  without a separate design review.

**Reward source categories.** Every ledger entry has a `source_type`:
`task_completion` (XP, gold, skill XP and any bonus gold), `streak_milestone` (gold) and
`chest_opening` (gold spent). Real-world tasks stay the only source of XP.

**Lock order** stays task → character for every write: completions, milestones, the
bonus, equipment, chests and allocation.

**Migration policy (0002–0005).**
- Classes map warrior → fighter; mage and rogue keep their names. Wisdom and charisma
  come from the mapped class's starting values.
- Clear skill equivalents are renamed in progress rows *and* ledger lines
  (`strength_training` → `acrobatics`, `knowledge` → `history`,
  `creativity` → `performance`). Category mappings to the others are dropped.
- Characters move to ruleset v2, and starting kits go to characters without inventory.
- **Legacy removal (0006–0007, on request):** the retired skills `discipline` and
  `productivity` were deleted together with their `SkillProgress` rows and their
  `RewardSkillXp` ledger lines. This is the one deliberate exception to the append-only
  ledger: both sides were removed, so every remaining balance still equals its lines,
  and character XP, gold and levels were untouched. The step is irreversible (restore a
  backup to undo). Ruleset v1 was removed from code at the same time; ledger entries
  priced under it still record `ruleset_version = 1` as history (its curves and task
  rewards were identical to v2's, and reversals copy recorded amounts, so nothing looks
  v1 up).
- Schema, data and constraints are separate migrations, because PostgreSQL refuses
  ALTERs with pending trigger events in the same transaction.

**Mobile.**
- The catalog, inventory and streaks are cached read-only in SQLite `meta`
  (`storage/jsonCache.ts`, the same mechanism as the character sheet). Offline they are
  shown with their fetch time.
- Equip, appearance and chests are online-only and disabled offline.
- The chest reveal animation is decoration only (the items are already owned) and is
  skipped under the OS "reduce motion" setting.

## 9. Phase 4 extension points (documented only; nothing built)

- **Quests, dungeons, events:** new ledger `source_type` values. Rewards must go through
  `record_entry`, with their own idempotent `source_key`. Real-world task completion
  stays the primary XP source; game content must not out-earn it.
- **Combat:** derive stats from effective attributes and skill values (§8). Class
  `combat_role`, `preferred_weapons` and item `weapon_category` are the inputs.
- **Base building:** a new owned-state table keyed by catalog keys, like the inventory.
  Spending goes through ledger `spend` entries.
- **Multiple currencies / redeemable codes:** gold is currently a column with a ledger. A
  second currency needs its own signed amount on the ledger, or a currency column, plus
  a balance constraint. Codes need a server-side redemption table with single-use
  constraints. Neither may buy randomized rewards with anything but earned currency
  without a separate design review (§8).
