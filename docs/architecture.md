# Architecture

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
| `apps.tasks` | Categories, tasks, recurrence, occurrences, completion, task history, streaks |
| `apps.sync` | Offline operation intake (`SyncOperation` idempotency log) and change feed |
| `apps.core` | Cross-cutting API plumbing only: error envelope, domain exception base, pagination |

`apps.sync` depends on `apps.tasks`; `apps.tasks` never imports `apps.sync`.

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
| Streaks computed from completion history; only the longest run is stored (§3a) | Current streaks can never drift from history, and schedule revisions and reopens are handled by recomputation. Tradeoff: a bounded (366-day) read per completion and per streak request. |
| Standalone task app, split from the RPG project (2026-12-02) | The RPG layer (characters, rewards, items) was removed; see `docs/standalone-split.md` for the decisions and the contract a future integration would rely on. |
| Categories are online-only to manage | Keeps the offline op set small for the MVP; categories are read offline. |
| Schedule changes are prospective revisions | Any change (including one-time ⇄ recurring) appends a version effective from the user's local today; earlier dates keep the version that governed them, so history keeps its meaning. |
| "Today" = the user's *current* timezone | Today lists, eligibility and revision dates follow `UserSettings.timezone`; each schedule version's `timezone` only anchors `due_at`. |
| Mobile UI reads only SQLite | One data path online and offline; TanStack Query wraps local reads (`networkMode: 'always'`) and is invalidated after each sync. |

## 3. Scheduling and recurrence semantics

**Four identities, never interchangeable:** the *task* (persistent activity, ID never
changes), the *schedule version* (`TaskSchedule`: when it occurs), the *occurrence*
(one logical scheduled instance, a virtual value with a stable key), and the *completion*
(`TaskCompletion`, one row per complete → reopen cycle).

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
    never yield two completable instances for one day.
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

## 3a. Streaks

Rules are pure functions in `apps/tasks/streak_rules.py`; `apps/tasks/streaks.py` reads
completion history and records the longest runs.

- *Task streak:* consecutive **scheduled instances** of one recurring task completed, not
  calendar days. Off-days of a Mon/Wed/Fri task don't break it, and it survives schedule
  revisions because instances come from the virtual timeline (§3).
- *Daily streak:* consecutive days on which **every** instance scheduled for that day was
  completed **by the end of that day** in the user's timezone, judged by server
  `completed_at`. Days with nothing scheduled are neutral. Today extends the run once it
  is perfect and never breaks it while still open. A late completion does not repair a
  past day. Archiving a task does not buy a perfect day: a task archived on or after a
  day still counts for that day.
- *Current* streaks are always computed from history (`STREAK_LOOKBACK_DAYS` = 366 in
  `apps/tasks/config.py`, which caps the count). They are never stored.
- *Longest* streaks are `StreakRecord` rows (one per user for the daily streak, one per
  user and task for task streaks). Completing an occurrence raises them in the same
  transaction as the completion, so a completion and its record commit or roll back
  together. Reopening never lowers them: a longest run is a historical achievement. The
  reported longest is `max(record, current)`.
- **Locking:** completion locks the task row, then the user row while the records are
  raised. Two completions of different tasks for one user therefore serialize their
  record writes. The lock order is task → user everywhere.
- `GET /api/v1/streaks/` returns the daily streak and the streaks of active recurring
  tasks. The mobile app caches the last answer read-only in SQLite `meta` for offline
  display and refetches it after every sync.

## 3b. Upcoming and the weekly completion rate

**One occurrence retrieval.** `occurrences.scheduled_occurrences(tasks, first, last,
today)` (dated instances of `occurrences_between`: timeline expansion plus one batched
completion query) is what Today, Upcoming, streaks and the weekly completion rate count.
Each caller picks its tasks (active only, or all for history) and its local-date range;
nothing else expands schedules. `VirtualOccurrence.in_day_plan` is the shared "did this
occurrence belong to that day's plan" rule (an archived task still counts for days up to
its archival), used by the daily streak and the weekly rate.

**Upcoming** (`GET /occurrences/upcoming/`, selector `upcoming_occurrences`):
- Inclusive local dates in the user's current timezone. The default is tomorrow through
  `UPCOMING_DEFAULT_DAYS` (7) ahead; "Tomorrow", "Next 7 days" and "Next 30 days" are
  `start`/`end` values. A range starts today at the earliest, so overdue and missed
  occurrences never appear (Today and task history show those), and ends at most
  `OCCURRENCE_WINDOW_DAYS` (30) ahead: the API never lists a date the devices cannot also
  show offline. Longer or reversed ranges are a `validation_error`.
- Active tasks only (archiving removes future occurrences). Undated one-time tasks are not
  scheduled on a day, so they are not listed.
- Filters use the task list's parameter names (`category`, `priority`, `recurring`) and
  `status` = `open` (default) | `completed` | `all`. Only one-time tasks can be completed
  ahead of their date, so `completed` lists those. Category and priority filter the tasks
  before expansion; type and status are checked per occurrence.
- Paginated like other lists; ordered by date, then Today's order.

**List order** (one rule, server and app): within a day, higher priority first
(`TaskPriority`: a higher value is more important), then due time with untimed last, then
title, then the occurrence key, so equal rows never swap between requests or pages. Lists
spanning days (overdue, Upcoming) are by date first. Server: `_display_order` in
`selectors.py`; app: `OCCURRENCE_ORDER` in `taskRepository.ts` (`due_at` is a UTC
timestamp from the server, so it sorts as text). The task list (API and All tasks) is
priority, then newest, then id. Before Phase 2.1 the server put lower priorities first
and ordered by due time before priority; the app ignored due time.

**Weekly completion rate** (`GET /weekly-completion/?week_of=`, `weekly_completion.py`):
- *Eligible:* each occurrence scheduled on a day of the week, up to the cutoff, of a task
  in that day's plan. Each logical instance counts once (occurrence keys plus the partial
  unique index), so duplicate requests cannot inflate it.
- *Cutoff:* today in the current week, the last day for a past week. Future days are left
  out because nothing on them is due yet; including them would make every Monday look
  bad. Today's open occurrences do count, so the rate can dip during the day and recover.
- *Completed:* has an active completion now, whenever it was made. A late completion (a
  one-time task, or a sparse recurring task completed while still overdue) counts for its
  scheduled day; a reopened one does not. The daily streak instead only counts completions
  made by the end of the day; the two are different metrics on purpose.
- *Rate:* `completed * 100 // scheduled`, rounded down so 100 % means everything is done;
  `null` when nothing was scheduled (no data, never a made-up 0 % or 100 %).
- *Weeks* start on Monday (`WEEK_START_WEEKDAY`; there is no per-user preference). A
  future week is rejected; a past one at most `WEEKLY_COMPLETION_MAX_WEEKS_BACK` (52)
  weeks back, which bounds how much of each timeline a request expands.
- *History:* past days use the schedule version that governed them (revisions are
  prospective) and the completions as they are now, so the rate of a past week can still
  rise if an overdue one-time task from it is completed later, or fall if one is reopened.
  Days are local dates of each occurrence's key, so a timezone change or DST never moves or
  duplicates a day; "today" follows the user's current timezone. Tasks are never deleted
  (account deletion removes everything), so there is no deleted-task case.
- Nothing is stored: like streaks, the rate is computed on read. One week costs three
  queries however many tasks there are (Upcoming: three as well; both pinned by tests).

**On the device**, Upcoming reads the occurrences the sync change feed already delivered
(today − `SYNC_OCCURRENCE_LOOKBACK_DAYS` … today + `OCCURRENCE_WINDOW_DAYS`), with the
same filters in SQL, so it works offline and needs no second recurrence engine. The weekly
rate is only computed by the server; the app shows its last answer offline (marked, via
`storage/jsonCache.ts`) and refetches it after every sync, together with streaks.

## 3c. Mobile presentation: themes and list controls

**Themes.** `constants/theme.ts` holds a light and a dark palette with the same semantic
keys (background, surface, text, textMuted, primary, danger, success, warning, chip,
overlay, …); `theme.test.ts` keeps raw colors out of components and checks text contrast
(≥ 4.5:1) for both. Components write their stylesheet once against those keys with
`createThemedStyles((colors) => ({…}))` (`features/appearance/theme.ts`), which builds
both sheets up front and returns a hook picking the active one; values passed as props
(icon colors, spinners) use `useColors()`. Headers and the tab bar follow
`NAVIGATION_THEMES`; the status bar is `auto`. Category colors are user data and stay as
chosen in both themes.

**Theme preference** (System, the default, Light or Dark; Settings → Appearance) is a
device setting, not account data: it is stored in `expo-secure-store` (key
`appearance.theme`), because that store reads synchronously, so the choice is applied
before the first frame, and it is not in SQLite `meta`, which sign-out empties. Applying
it calls `Appearance.setColorScheme` (`auto` for System), so React Native's
`useColorScheme`, the native night mode and the date pickers follow it (Alert dialogs
should too; not yet checked on a device), and System follows device changes while the
app runs. `app.json` sets
`userInterfaceStyle: "automatic"`.

**Filters.** Upcoming shows one row: a date-range button and a Filters button with the
number of active filters (`countActiveFilters`). Both open a `BottomSheet` (React Native
`Modal`: Android back, the backdrop and Done close it). `FilterSheet` is shared with All
tasks; each screen passes its own chip groups and keeps the filter state, so choices
survive closing the sheet and the SQLite queries are unchanged.

**Weekly card.** Each day is drawn from the server's per-day counts in one of five shapes
(`dayState`): complete (full bar and a check), partial (proportional fill), none done
(empty outlined bar), nothing scheduled (a dash), not counted yet (dashed outline), and
each has its own spoken description. The headline percentage is the server's.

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
  - Occurrence operations send `occurrence_key`, the only supported occurrence identity.
    The pre-virtual `occurrence_id` alias and its `LegacyTaskOccurrence` lookup were
    removed (tasks 0009): every install of this app has always used keys.
  - Business-rule failures → `rejected` with an error code; the client rolls back the
    local change.
- **Change feed:** categories in full; tasks changed since `cursor`; occurrences computed
  for the device window (`SYNC_OCCURRENCE_LOOKBACK_DAYS` back, `OCCURRENCE_WINDOW_DAYS`
  ahead, plus every one-time instance). Incrementally it sends every occurrence of tasks
  changed since the cursor (listed in `replaced_occurrence_tasks`: the device drops its
  non-pending rows for them first), dates that entered the window since the last sync, and
  instances whose completion changed. The cursor is taken *before* reading, minus a small
  overlap; upserts are idempotent, so overlap is harmless.
- The device runs no recurrence engine (Upcoming reads this window, §3b). One-time instances get deterministic keys, so they
  can be completed before the first sync; recurring instances (and those after an offline
  schedule edit) arrive with the next sync. The SQLite v3 migration re-keyed cached rows
  and queued operations from row UUIDs to keys.
- **Streaks and the weekly completion rate are computed only by the server** (§3a, §3b);
  the client displays them.
- **Coordinator lifetime:** `useSyncCoordinator` (mounted once while signed in) runs one
  sync at a time. Android recreates the activity on some configuration changes (font
  size, for one), which remounts the React root; `SQLiteProvider` then closes the old
  database while a sync may still be running on it. The unmounted coordinator ignores
  that run's outcome (no notice, no further database reads), and the new one syncs on
  mount.
- **One SQLite writer at a time.** expo-sqlite runs each exclusive transaction on a
  connection of its own with no busy timeout, so a write meeting another connection's
  transaction fails with "database is locked", and so does a transaction whose snapshot
  another connection changed between its first read and first write
  (SQLITE_BUSY_SNAPSHOT). Every write therefore goes through the per-database queue in
  `storage/database.ts` (`writeTransaction`, `serializeWrite`); reads don't wait. This was
  the "Something went wrong" after reopening the app with an expired access token: the
  sync and the server-computed reads waited for one token refresh and then wrote at the
  same moment (implementation-progress, Phase 3 closeout). The API client also refreshes
  only once for requests rejected with the same token. A failed write rolls back and
  releases the queue; a transaction's own helpers write through its `txn`, so nothing
  waits on itself.
- **Session isolation.** Work started in one authentication session writes nothing
  once that session has ended (CLAUDE.md). `tokenStorage` numbers the sessions in memory:
  every sign-in and every sign-out or expiry starts a new one, so a sign-out followed by
  a sign-in as the same account is still a different session (an account id can't tell
  them apart). Found in the Phase 3 approval review, where a late sync answer could land
  in the database a sign-out had just emptied and be seen by the next account:
  - The sync takes `sessionCheck()` when it starts and applies an answer only if it
    still holds, checked inside the write transaction. Sign-out ends the session before
    queueing its clearing, so either the answer commits first (and is cleared) or it sees
    the session has ended. A dropped answer drops no local change: the outbox keeps its
    operations and resending is idempotent.
  - Server values written after a request (profile, streaks, weekly rate) carry the
    check into `setMeta`, which evaluates it when the write's turn comes; the profile
    mutation's `onSuccess` checks it before touching the query cache. Queries in flight
    are cancelled by `queryClient.clear()`.
  - A token refresh belongs to its session: its tokens are stored only if the session is
    still current (`saveRefreshed`, serialized with `save` and `clear`), only requests
    of that session share it, and a request of an ended session never calls the
    auth-failure handler. Otherwise a refresh answered after sign-out would restore the
    old tokens, or overwrite the next account's.
  - `enqueueOperation` refuses an operation when local data has no signed-in account
    (`SignedOutError`), so a change tapped while the sign-out clearing waits in the
    write queue can't be sent later as the next account's.
  - Notifications: sign-out disposes the reconciler and waits for its run before
    cancelling; a new account's plan cancels other accounts' notifications, and a
    response for another account is ignored.

## 4a. Notifications and task reminders

Phase 3 (2026-12-03). Everything is **local notifications** (`expo-notifications`)
scheduled on the device: they fire offline and need no push service. There is no
server-side scheduler, push token or notification table.

**Reminder rules are account data; delivery is device state.**

- A task has up to `MAX_REMINDERS_PER_TASK` (5) `TaskReminder` rules, each with a stable
  UUID and exactly one anchor: `minutes_before` the due time (0 = at the due time, up to
  `REMINDER_MAX_MINUTES_BEFORE`, 7 days; the presets 0/5/15/30/60/120/1440 are only
  shortcuts) or a `time_of_day` on the occurrence's date (the only kind an untimed task
  can have). Undated one-time tasks can't have reminders: there is no date to anchor to.
- Rules travel nested in the task (`reminders`), so they sync through the existing
  `task.create` / `task.update` operations and the change feed. The set is replaced as a
  whole; the server validates anchors, duplicates and the count, and owns the ids it is
  sent (a foreign rule id is a conflict, like a foreign task id).
- Delivery preferences live on each device (`notificationPreferences.ts`, secure store):
  task reminders on/off, daily planning (default 08:00) and daily review (20:00), both
  opt-in. Turning reminders off on one phone must not silence another, so they are not
  account settings (the old `UserSettings.notifications_enabled` / `daily_reminder_time`
  were removed).
- OS notification identifiers never leave the device.

**One reconciler** (`reminderScheduler.ts`) turns synced data into pending notifications:

1. Read permission, preferences, the signed-in account (cached profile) and the open
   occurrences of active tasks with rules from SQLite (`getReminderCandidates`). It
   reads the synced occurrence window: it never expands recurrence itself and never
   stores occurrences.
2. `reminderPlan.planNotificationChanges` (pure) works out the desired set and diffs it
   against what is pending. Identity is `task-reminder:<occurrence key>:<rule id>`
   (`task-snooze:<occurrence key>`, `daily-planning`, `daily-review`), and each carries
   a fingerprint of its time, text, account and alarm precision, so an unchanged
   reminder is left alone and a changed one is scheduled again under the same
   identifier, which replaces it in place. No blanket cancel-and-recreate.
3. Cancel the obsolete, schedule the new, and dismiss delivered reminders whose
   occurrence was completed or archived meanwhile. Only this app's identifiers are ever
   touched. The plan also reports the device's reminder coverage (below).

- **Expo's list is not proof that an alarm exists.** `getAllScheduledNotificationsAsync`
  reads expo-notifications' own store, which outlives the alarms: revoking "Alarms &
  reminders" access cancels the app's exact alarms, a force-stop cancels all of them
  (Android 14 and older keep them cancelled until the app is opened or the phone
  restarts), and Expo re-arms only on boot and app update. So the first reconcile of
  every app process schedules everything again (`rearm`), which re-registers the alarm
  under the same identifier; later reconciles in the process diff against the store.
  It costs one native call per pending notification once per process (200 on the
  emulator: about 3 s, then the app is usable throughout).

- **Fire times.** A time of day is wall time on the occurrence's date in the task's zone.
  An offset counts whole days as calendar days ("1 day before" a 09:00 task is 09:00 the
  day before, even across DST) and the rest as elapsed minutes. DST gaps resolve like
  the server (`zonedDateTimeToInstant`). Passed reminders are skipped.
- **Limits.** At most `MAX_PENDING_NOTIFICATIONS` pending, within
  `SCHEDULING_HORIZON_DAYS` (14); the soonest win and later ones are scheduled by later
  reconciles. The limit is per platform (`PENDING_NOTIFICATION_LIMITS` in
  `constants/notifications.ts`, chosen once when the module loads and passed to the pure
  planner as `pendingLimit`): **iOS 60**, under the 64 it keeps per app; **Android
  200**, well under AlarmManager's 500 alarms per app (`max_alarms_per_uid`; each
  pending notification is one alarm). It is shared with the daily notifications and
  snoozes, and nothing schedules more while the app stays unopened, so a heavy schedule
  (20 tasks × 2 rules a day) is covered for about 5 days on Android and a day and a half
  on iOS (implementation-progress, Phase 3 approval).
- **Coverage.** The plan reports how many task reminders are pending, the last one, and
  until when coverage is complete: the horizon, or less when the pending limit cut the
  list (`pending-limit`) or occurrences are synced only up to an earlier date
  (`synced-occurrences`). Settings → Notifications shows it ("Scheduled reminders") and
  warns only in those two cases, naming the limit the plan applied (`pendingLimit`); the last reminder's date is stated separately from the
  guarantee, so a sparse schedule isn't read as limited. Planning visits reminders in order of a cheap lower bound on their fire
  time and stops once nothing later can make the cut, so its cost follows the budget,
  not the number of tasks and days (150 tasks × 30 synced days: ~90 ms in Node; it was
  3.4 s before this and the Intl formatter cache in `lib/dates.ts`).
- **When it runs.** After every local task write (`useTaskActions`, so offline too),
  after every sync attempt (which covers app start, foreground and reconnect, and so
  permission or time zone changes made outside the app), when notification settings
  change, and on mount. Runs go through the shared `createSerialRunner` (one at a time,
  requests during a run coalesce into one follow-up) and are disposed with the provider,
  so a run never touches a database `SQLiteProvider` has closed (§4, coordinator
  lifetime). No polling, no background task.
- **Offline.** Completing, reopening, archiving or editing offline changes SQLite and the
  outbox first, then reconciles, so reminders follow local state with no network.
- **Kept while pending.** Snoozes, and reminders whose time has passed but that Android
  has not delivered yet (inexact alarms), are kept while their occurrence is open, for at
  most `LATE_DELIVERY_GRACE_MINUTES` (60, Android's cap on inexact delay) past their
  time. Later than that their alarm is gone (a force-stop or a revoked exact access), so
  they are cancelled rather than holding a place and counting as scheduled.

**Responses** (`notificationResponses.ts`, wired in `useReminderScheduler`): the payload is
validated (it is untrusted input) and must belong to the signed-in account; otherwise the
notification is dismissed and Today opens. A tap opens the task (Today when it no longer
exists here). **Complete** runs the app's normal completion command (SQLite + outbox +
sync; only if the occurrence is still open, so repeats are harmless). **Snooze** schedules
`task-snooze:<key>` 10 minutes out on this device only, replacing any earlier snooze.
Both actions open the app: a killed app's JS can't run otherwise, and it avoids a second
SQLite connection from a headless task. Daily notifications open Today.

**Content.** Title = task title; body = due moment ("Due today at 14:00"). Never the
description, which can be private and shows on the lock screen. Data holds only ids,
the account id and the fire time: no tokens or personal data.

**Permission.** Never requested at launch. Asked once, when the user first saves a task
with reminders or turns a notification on in Settings, and only while undetermined; a
refusal is respected (no re-prompting). States: granted / undetermined / denied /
blocked (Android won't show the prompt again): Settings shows the state and offers the
prompt or the system settings. A revocation is noticed at the next reconcile
(foreground), which cancels everything pending; reminders stay saved on the task.

**Channels (Android).** `task-reminders` (high importance), `daily-planning`,
`daily-review`, created before the first prompt (Android 13+ needs one to ask).

**Precise timing (Android 12+, opt-in).** The app declares `SCHEDULE_EXACT_ALARM` (in
`app.json`, never `USE_EXACT_ALARM`, which is reserved for alarm-clock and calendar
apps). Android 14+ denies it by default; the user grants it in the system's "Alarms &
reminders" page. expo-notifications 58.1.9 decides per notification, when scheduling it:
`setExactAndAllowWhileIdle` when `canScheduleExactAlarms()` is true, otherwise an
inexact `setAndAllowWhileIdle`, which Android may deliver up to 75% of the lead time
late, capped at one hour. The choice is never revisited, so the app records the
precision in each notification's data and fingerprint, and a change of access
reschedules everything even though identifiers, times and text are unchanged.

- There is no app-level toggle: Expo follows the OS permission, so Settings →
  Notifications ("Precise reminder timing") shows the actual OS state. When it is off it
  explains the benefit and "Allow precise timing" opens the app's "Alarms & reminders"
  page (`requestExactAlarmPermissionsAsync`); there is no prompt at launch and nothing
  re-prompts after a refusal. When it is on, "Open app info" leads to where it can be
  turned off. Approximate delivery remains the fallback; the setting is per device.
- The state is read at every reconcile, which runs after every sync and therefore on
  each return to the foreground (including from the system settings page).
- Granting access sends no broadcast Expo acts on, and revoking it stops the app and
  cancels its exact alarms; both are applied the next time the app runs (`rearm`
  above). Until the app is reopened after a revocation, nothing that was scheduled as
  exact fires (task reminders, snoozes and the daily notifications alike).
- `expo-notifications` re-arms its stored notifications after a reboot
  (`RECEIVE_BOOT_COMPLETED`), with the precision the access allows at that moment. A
  reminder that came due while the phone was off is dropped, not delivered late (Expo
  removes a one-time trigger in the past); the occurrence itself still shows in Today.

**Sign-out and account switches.** Sign-out (and an expired session) disposes the active
reconciler, waits for a run in flight, then cancels this app's pending notifications and
dismisses delivered ones, before local data is cleared. Every task notification carries
its account id, so a stale one never opens or completes another account's task.

## 5. Testing and quality

- Backend: pytest + pytest-django against PostgreSQL (constraints are part of the contract),
  factory_boy fixtures, time frozen with `time-machine` for date/DST tests. Pure recurrence
  functions tested without the DB. Ruff lint + format, mypy (django-stubs).
- Mobile: TypeScript strict, ESLint, Prettier, Jest (`jest-expo`) + React Native Testing Library.
  Pure logic (occurrence state, outbox coalescing, sync result application) is tested in isolation.
- CI: GitHub Actions jobs for backend (PG service) and mobile.

## 6. Integration boundary for future clients

`TaskCompletion.id` is the stable unit of one complete → (optional) reopen cycle: completing
creates a new row, reopening sets `reopened_at`, and a reopened row never becomes active
again (pinned by `tests/test_completion.py::TestCompletionCycles`). Occurrence keys, the
sync contract and completion history are stable identifiers any future consumer can rely
on. `docs/standalone-split.md` §5 describes how a separate RPG layer could integrate
without the task app depending on it.
