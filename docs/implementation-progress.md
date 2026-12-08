# Implementation Progress

Resume here. Keep this file short: what exists, how it was verified, what is next.

## Standalone split from Task RPG (2026-12-02)

This repository is a clone of Task RPG (tag `pre-task-app-split`) with the RPG layer
removed. Decisions, identity, metrics and the future integration contract:
docs/standalone-split.md.

| # | Increment | Status | Verification |
|---|---|---|---|
| 0 | Clone beside the RPG repo (no RPG remote); RPG HEAD tagged (local tag); pushed to `github.com/demiaderiye/Tasks` | Done | RPG repo unchanged (`e4f1d57`, untracked `docs/Attributes.md` untouched) |
| 1 | Isolated environment: Compose project `task-app`, database `task_app` on 5434, API 8001, new secrets; `.gitattributes` (LF) | Done | Separate volume; RPG container never started |
| 2 | Audit and classification; baseline 428 backend / 185 mobile tests | Done | docs/standalone-split.md §1 |
| 3 | Streaks moved into `apps.tasks` (pure rules, user-keyed `StreakRecord`, `GET /streaks/`), raised in the completion transaction | Done | `test_streak_rules.py`, `test_streaks.py`, `test_concurrency.py` (30 tests) |
| 4 | `apps.progression`, the completion event module and `rewards` response fields removed; migrations 0007–0008 (carry longest streaks over from a copied RPG database, drop `progression_*` tables) | Done | `test_migrations.py` (fresh and copied-RPG databases) |
| 5 | Mobile: Hero tab and character screens, art (621 files), generator and RPG theme tokens removed; Streaks tab; categories without skills; app identity `com.taskapp.app` | Done | Jest, tsc, ESLint, Prettier; emulator |
| 6 | Docs (README re-encoded as UTF-8, CLAUDE.md, architecture §3a, data model, API, setup, manual testing) | Done | — |

Results (2026-12-02): backend **235 tests pass**, ruff/format/mypy strict clean,
OpenAPI valid (18 paths), no missing migrations, client definitions current. Mobile **68
tests pass**, tsc/ESLint/Prettier clean. HTTP smoke test against `runserver` (scenarios
A–E plus user isolation, 19 checks) passed.

Android emulator (new development build `com.taskapp.app`, installed next to the RPG
app):
- Register, then Today shows the daily streak card for a brand-new account; tabs are
  Today / All tasks / Streaks / Settings.
- Create a daily task, complete it: 1/1 done, daily streak 1; the Streaks tab shows
  "Stretch: 1 in a row, Longest 1", and tapping it opens the task.
- Airplane mode, reopen offline ("1 change(s) will sync"), reconnect: auto-sync applied
  the reopen; streaks became 0 with Longest 1 kept. Server: one completion row with
  `reopened_at`, three sync operations applied, no `progression_*` tables.
- Complete again from task details; create a category (no skill picker).
- Airplane mode on the Streaks tab: pull to refresh shows the cached values with the
  "Offline · showing streaks from …" note.
- Sign out, register a second account: no tasks or streaks from the first.
- Found and fixed: the login screen still said "Task RPG … continue your quest".
- RPG app on the same emulator: install time, `task-rpg.db` and its WAL byte-identical
  to before. Its `-shm` index changed: the emulator restored a snapshot in which the RPG
  app's own process was running, and that process touched it (logcat).

Not verified: iOS. (No RPG data is transferred, by the owner's decision.)

CI on GitHub: PR #1 added manual runs (`workflow_dispatch`) to both workflows and was
merged into `main` as `655e978`. Both workflows passed on the PR and again on `main`:
backend 235 tests on PostgreSQL, mobile 68 (docs/standalone-split.md §6).

### Post-merge: database isolation and cleanup (2026-12-02, branch `chore/database-isolation`)

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit of database and environment isolation from the RPG project (containers, volumes, clusters, roles, credentials, settings, migrations, mobile identity) | Done | docs/standalone-split.md §7 |
| 2 | API connects as the non-superuser `task_app_user` (owner of `task_app`), created by `docker/postgres/initdb/10-app-role.sh`; `task_app` stays the maintenance-only superuser | Done | Fresh cluster: 40 migrations and the full suite pass as the role, privileged actions denied; dev volume upgraded in place (row counts identical, script rerun idempotent) |
| 3 | CI creates the same role and runs the tests as it; test-only 61-byte `DJANGO_SECRET_KEY` replaces the 20-byte one behind `InsecureKeyLengthWarning` | Done | Local run with the CI values: no warning |
| 4 | Docs: setup and roles (docs/development.md), CI results and audit (docs/standalone-split.md §6–7) | Done | — |

Existing local volumes need the one-time upgrade in docs/development.md ("Upgrading a
volume created before the API role existed"). Merged as PR #2 (`1f65c8f`); backend
(235 tests) and mobile (68) CI passed on `main`. The RPG database's small amount of task
data (2 users, 5 tasks, 10 completions) is development data and, by the owner's decision
(2026-12-02), is not transferred.

### Legacy occurrence removal (2026-12-03, branch `chore/remove-legacy-occurrences`)

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Re-audit: 0 legacy rows, 0 linked completions, 0 stored sync operations using `occurrence_id`; the app sends only keys | Done | docs/standalone-split.md §8 |
| 2 | Backend: `LegacyTaskOccurrence`, `TaskCompletion.legacy_occurrence`, `occurrence_id` (task create and sync) and the UUID fallback removed; `OccurrenceKey.parse` raises `invalid_occurrence_key` (400); `create_task(..., task_id=)` replaces the one-field `ClientIdentifiers` | Done | `test_completion.py`, `test_sync.py`, `test_tasks_api.py` |
| 3 | Migration `tasks.0009` (drop the column, then the table) | Done | `test_migrations.py`: fresh schema, 0008 → 0009 keeps every row of 7 models; restored backup rehearsal, then the local database: 9 tables identical (counts and hashes) |
| 4 | Docs: CLAUDE.md, README, API, architecture, data model, setup (RPG copy procedure removed), standalone-split §8 | Done | — |

Results (2026-12-03): backend **244 tests pass** (235 before; legacy-only tests replaced
by key, rejection and migration tests), ruff/format/mypy strict clean, OpenAPI valid (18
paths; only `occurrence_id` and the path description changed), no missing migrations,
client definitions current. Mobile **68 tests pass**, tsc/ESLint/Prettier clean (no
mobile behavior change; the SQLite migration history is unchanged).

## Phase 2: Upcoming and the weekly completion rate (2026-12-02, branch `feat/upcoming-and-weekly-progress`)

PR #3 was squash-merged as `6cc440d` first; CI passed on `main`. Design: docs/architecture.md
§3b; contracts: docs/api-design.md ("Upcoming", "Weekly completion rate").

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit: Today, streaks and the sync feed each filtered `occurrences_between` for dated, in-plan occurrences on their own | Done | — |
| 2 | Shared retrieval: `scheduled_occurrences` (dated occurrences in a range) and `VirtualOccurrence.in_day_plan` (the archive rule) used by Today, Upcoming, streaks and the weekly rate; streak code keeps its behavior | Done | Existing streak and Today tests unchanged and passing |
| 3 | `GET /occurrences/upcoming/` (tomorrow → +7 days by default; at most the 30-day sync horizon; category, priority, one-time/recurring, open/completed/all; paginated) | Done | `test_upcoming.py` (41) |
| 4 | `GET /weekly-completion/` (Monday weeks, current week counted through today, past weeks in full, `null` percent with nothing scheduled, daily breakdown; no tables) | Done | `test_weekly_completion.py` (29) |
| 5 | Mobile Upcoming tab: reads the synced SQLite window (works offline), grouped by date, range presets and a custom range, filters with reset, empty/error states, opens task details | Done | `upcoming.test.ts`, `taskRepository.test.ts`, `UpcomingControls.test.tsx`; emulator |
| 6 | Today: "N remaining" and the weekly card (7 day bars, no chart library), cached offline via `jsonCache`, "not counted yet" note with pending changes; server-computed queries refetch after every sync | Done | `format.test.ts`, `WeeklyCompletionCard.test.tsx`, `ProgressSummary.test.tsx`, `jsonCache.test.ts`, `queryKeys.test.ts`; emulator |
| 7 | Docs: architecture §3b, API, data model, CLAUDE.md, manual testing | Done | — |

Results (2026-12-02): backend **314 tests pass** (244 before), ruff/format/mypy strict
clean, OpenAPI valid (20 paths: `/occurrences/upcoming/`, `/weekly-completion/` added;
`TodayOccurrence` renamed `OccurrenceWithTask`, same shape), no migrations, client
definitions current (`OCCURRENCE_WINDOW_DAYS`, `UPCOMING_DEFAULT_DAYS` added). Mobile
**106 tests pass** (68 before), tsc/ESLint/Prettier clean; no SQLite schema change.

Query counts are constant in the number of tasks (pinned by tests): Upcoming 3, weekly
rate 3. With 150 tasks on the test database: Upcoming over 30 days 87 ms (1,950
occurrences), weekly rate 50 ms.

Android emulator (development build, local API on 8001):
- Today: "1 / 2 done today · 1 remaining · 1 overdue"; weekly card "50% completed, 2 of
  4", bars for Mon–Wed and outlined future days.
- Upcoming: "Next 7 days" grouped by date, higher priority first; "Next 30 days" with
  the Work category shows only the two Work tasks; "Reset filters" appears only with
  active filters; tapping a row opens task details.
- Completing a future one-time task early: it leaves the open list and shows under
  "Completed early" as Done; the server has the completion.
- Airplane mode: Upcoming still lists local occurrences. Completing Gym offline gives
  "2 / 2 done today, 0 remaining", the weekly card keeps the cached 50% with "Changes
  waiting to sync are not counted yet." Reconnecting: auto-sync applied the completion,
  the card refreshed to 75% (3 of 4) without the note, and the daily streak became 1.
- Not exercised on the device: the custom-range date pickers (unit-tested only).

Known limitations: offline, Upcoming reaches only the end of the last synced window; a
past week's rate still changes when a late completion or a reopen happens; a day with
nothing scheduled and a day with 0 of N done draw the same empty bar (their
accessibility labels differ); the Today API orders lower priority first while the app
orders higher first (pre-existing). Both fixed in Phase 2.1.

## Phase 2.1: UI polish, themes and consistency (2026-12-03, branch `feat/ui-polish-and-themes`)

PR #4 (Phase 2) was squash-merged as `13e026d` first; backend and mobile CI passed on
`main`. Design: docs/architecture.md §3b ("List order") and §3c (themes, list controls).

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Themes: light and dark palettes with the same semantic keys in `constants/theme.ts`; components style themselves through `createThemedStyles` / `useColors`; Settings → Appearance (System, Light, Dark) stored on the device and applied with `Appearance.setColorScheme` before the first frame, so navigation, status bar, sheets and native pickers follow it; no backend field | Done | `theme.test.ts` (no raw values, WCAG contrast ≥ 4.5 for text pairs in both palettes), `theme.test.tsx`, `themePreference.test.ts`; emulator |
| 2 | Upcoming controls in one row: a range button opening a "Date range" sheet (presets, custom range within the 30-day horizon) and a Filters button with the active count opening a shared `FilterSheet` (reset inside); All tasks uses the same sheet; Android back closes sheets | Done | `UpcomingControls.test.tsx` (both sheets through the real components, count, reset, Android back), `upcoming.test.ts` (`countActiveFilters`); emulator |
| 3 | Weekly card: complete, partial, none done, nothing scheduled and not-yet-counted days differ by shape (check mark, fill, outline, dash, dashed outline), each with a full spoken description; server values and semantics unchanged | Done | `format.test.ts`, `WeeklyCompletionCard.test.tsx`; emulator (light, dark, 2.0× font) |
| 4 | Priority order: every list puts higher priority first, then due time, title and occurrence key (Upcoming: date first; task lists: newest first), the same on server and in SQLite; stored values unchanged, no migration | Done | `test_today.py`, `test_upcoming.py`, `test_tasks_api.py` (fail on the old order); `taskOrdering.test.ts` runs the app's migrations and queries on Node's SQLite |
| 5 | Phase 2 tidy-up: optional row action instead of a no-op, spoken row details (priority, difficulty, state), priority/frequency options from the generated definitions, dead code removed | Done | Jest |
| 6 | Accessibility: 48 dp touch targets (`MIN_TOUCH_SIZE`) for buttons, chips, swatches and the clear/dismiss/edit/delete controls; names for unlabeled controls (swatch color names, "Clear From", "Dismiss sync notices") | Done | Jest; emulator, TalkBack partly (below) |
| 7 | Fix found on the device: a font size change restarts the Android activity, the root remounts and `SQLiteProvider` closes the database under a running sync, which then showed "Something went wrong" and raised an unhandled "Access to closed resource". The unmounted sync coordinator now drops that run | Done | `useSyncCoordinator.test.ts` (fails on the old code); emulator |
| 8 | Docs: architecture §3b–3c, API (list order), CLAUDE.md (theming rule), manual testing | Done | — |

Results (2026-12-03): backend **320 tests pass** (314 before), ruff/format/mypy strict
clean, Django check clean, OpenAPI valid (20 paths), no missing migrations, client
definitions current. Mobile **176 tests in 26 suites pass** (106 before), tsc, ESLint
(0 warnings) and Prettier clean.

Android emulator (Android 16, development build, local API on 8001), checked by hand and
with screenshots; details in docs/manual-testing.md (Upcoming, Weekly completion rate,
Appearance, Accessibility):
- Upcoming: one-row controls; order Urgent, High (18:00), Medium, Low (07:00) on one date,
  matching the server's response; range sheet presets and Custom (pickers bounded to
  Dec 4 – Jan 2 on Dec 3); Filters count, reset, Android back; offline range and filter
  changes.
- Weekly card: Mon full with a check, Tue dash, Wed partial, Thu outlined, Fri–Sun
  dashed; each day's spoken description present in the accessibility tree.
- Themes: Dark applied at once (status bar, tab bar, sheets, native date picker) and kept
  after a force-stop; System followed the device's dark mode while open; Light overrode a
  dark device.
- Font size 1.3× and 2.0×: layouts hold; tab labels shorten at 2.0× (default tab bar).
- Offline completion queued ("1 change(s) will sync"), synced on reconnect (75%).
- TalkBack: enabled, focus moved to the screen title on tab change, to the back button on
  opening a task and into the Filters sheet on opening it. Swipe navigation and spoken
  output were not checked (adb-injected gestures are not reliable under TalkBack).

Known limitations: the splash screen is always light; the theme preference is stored per
device (in SecureStore, which sign-out does not clear, unlike SQLite); a dev build logs
"configured linking in multiple places" after an activity restart (expo-router remount,
development only); at 2.0× font the tab labels are truncated.

## Phase 3: Notifications and task reminders (2026-12-03, branch `feat/notifications-and-reminders`)

PR #5 (Phase 2.1) was squash-merged as `8b96901` first; CI passed on `main`. Design:
docs/architecture.md §4a. Owner decisions (2026-12-03): reminder rules replace the old
single `reminder_time` (migrated) and the repeat-every-N-minutes feature is dropped;
notification preferences move from the account to each device.

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit of the existing reminder code (single time + repeat, account-level switch, cancel-all reconcile) | Done | — |
| 2 | `TaskReminder` rules (offset before the due time or time of day; ≤5; constraints), nested in the task API and sync, replaced as a set; tasks 0010 migrates `reminder_time` to a rule and drops the repeat fields; accounts 0002 drops the account notification settings; limits generated into the app | Done | `test_reminders.py` (43), `test_migrations.py` (forward, reverse, fresh), `test_accounts.py` |
| 3 | SQLite v4 (rules as JSON; queued task operations rewritten); form section with presets, custom offsets, time of day for untimed tasks, edit/remove, duplicate and anchor validation, delivery notice | Done | `database.test.ts`, `taskDraft.test.ts`, `reminderRules.test.ts`, `RemindersField.test.tsx` |
| 4 | One reconciler: pure plan diffed by stable identity and fingerprint (no cancel-all), 14-day horizon, 60 pending, kept snoozes and late deliveries, dismissal of closed reminders; shared `createSerialRunner` with the sync coordinator; disposal on unmount | Done | `reminderPlan.test.ts` (incl. a randomized check against evaluating every reminder across zones and DST), `reminderScheduler.test.ts` (real SQL and commands), `serialRunner.test.ts` |
| 5 | Permission (asked once, on first use; denied vs blocked), channels, Complete and Snooze actions, tap routing with account checks, sign-out clearing | Done | `notificationResponses.test.ts`, `reminderScheduler.test.ts`, emulator |
| 6 | Settings → Notifications: permission state, task reminders on this device, daily planning and review (opt-in, device-local), system settings, test notification | Done | `NotificationSettings.test.tsx`, `notificationPreferences.test.ts`, emulator |
| 7 | Performance: planning stops once nothing later can make the 60; Intl formatters cached per zone | Done | 150 tasks × 30 synced days: 3.4 s → ~90 ms per reconcile (Node); 500 tasks ~250 ms |
| 8 | Docs: architecture §4a, API, data model, manual testing, CLAUDE.md | Done | — |

Found on the emulator and fixed: on Android 13+ expo-notifications reports a permission
never asked for as `denied` (the same as one refusal), so the app would never have shown
the prompt. It now remembers whether it asked (`notifications.permissionRequested`);
tests model the Android behavior and fail on the old mapping. Also fixed: a pre-existing
query client timer in `queryKeys.test.ts` kept a Jest worker alive.

Results (2026-12-03): backend **355 tests pass** (320 before), ruff/format/mypy strict
clean, OpenAPI valid, no missing migrations, client definitions current. Mobile **283
tests in 34 suites pass** (176 in 26 before), tsc, ESLint (0 warnings) and Prettier
clean. The local database was backed up before migrating (Documents/task-app-backups).

Android emulator (Android 16): permission on first save, background / killed /
foreground delivery, tap routing, Snooze, offline Complete synced as `offline_sync`,
reboot re-arming, force-stop, revocation and blocked states, per-device toggle, daily
planning, test notification, sign-out clearing and re-planning on sign-in. Details and
untested items: docs/manual-testing.md ("Notifications and task reminders").

Known limitations:
- **Delivery timing.** Without the exact-alarm permission, Android delays an alarm up
  to 75% of its lead time, capped at one hour, and the emulator usually delivered at the
  end of that window. Reminders scheduled days ahead can arrive up to an hour late.
  Opt-in precise timing was added in the Phase 3 closeout (below).
- A snooze is device-local and keeps the original body ("Due today at 12:40").
- Daily notifications are generic (a repeating notification can't carry a daily count).
- After a force-stop, or after "Alarms & reminders" access is revoked, alarms return
  only when the app is next opened (Android policy). A reminder that comes due while the
  phone is off is not delivered after it restarts.

### Phase 3 closeout: reminder reliability (2026-12-03, same branch, PR #6)

Owner decision (2026-12-03): opt-in precise Android timing with `SCHEDULE_EXACT_ALARM`
(never `USE_EXACT_ALARM`). Design: docs/architecture.md §4 (one SQLite writer) and §4a
(precise timing, re-arming, coverage).

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit of expo-notifications 58.1.9 (Android): exact vs inexact is chosen per notification when it is scheduled (`canScheduleExactAlarms()`), never revisited; Expo's scheduled list is its own store and outlives cancelled alarms; re-arming only on boot and app update; `get`/`requestExactAlarmPermissionsAsync` exist. No native code or new dependency needed | Done | Source read; emulator `dumpsys alarm` |
| 2 | `SCHEDULE_EXACT_ALARM` in `app.json` (prebuild output otherwise unchanged); "Precise reminder timing" in Settings → Notifications showing the OS state, opening "Alarms & reminders", no prompt at launch, no re-prompt, no app toggle | Done | `ReminderTiming.test.tsx`; emulator |
| 3 | Precision in each notification's data and fingerprint: a change of access reschedules everything with unchanged ids, times and text; replacing in place instead of cancel-then-schedule | Done | `reminderPlan.test.ts`, `reminderScheduler.test.ts` (fail with precision removed from the fingerprint) |
| 4 | First reconcile of each app process re-arms every pending notification (Expo's list can't prove an alarm exists after a revocation or force-stop); passed-but-undelivered reminders are kept, never re-armed, and only for an hour (`LATE_DELIVERY_GRACE_MINUTES`): later, their alarm is gone, so they are cancelled instead of holding a place and counting as scheduled | Done | `reminderScheduler.test.ts` (grant, decline, revoke, revoke + re-grant before reopening, force-stop, notification permission revoked separately, snooze precision; fail without re-arming), `reminderPlan.test.ts` (fails without the grace limit) |
| 5 | Coverage: pending count, last reminder, complete-until and what limits it (`pending-limit`, `synced-occurrences`), from the planner; shown as "Scheduled reminders", warning only when limited; no table | Done | `reminderPlan.test.ts` (workloads below), `ReminderTiming.test.tsx` |
| 6 | Expired-session "Something went wrong": root cause found and fixed (below); duplicate token refresh fixed; unexpected sync errors are logged (never tokens or bodies) | Done | `syncConcurrency.test.ts`, `client.test.ts`, `useSyncCoordinator.test.ts` (each fails on the old code) |
| 7 | Delivery measured on the emulator with precise timing off and on (foreground, background, killed, offline, three at once, screen off, forced Doze, snooze, daily, reboot, revocation and re-grant) | Done | docs/manual-testing.md (table) |
| 8 | Physical-phone instructions (USB `adb reverse`, loopback-only API, in-place install, 15 checks); Metro and stale-bundle notes | Done | docs/manual-testing.md, docs/development.md; **not yet performed on a phone** |
| 9 | Consolidation and docs | Done | — |

**"Something went wrong" after reopening with an expired token.** Reproduced
deterministically in tests against real SQLite files with expo-sqlite's connection model
(each exclusive transaction on its own connection, no busy timeout). On reopening, the
sync request and the server-computed reads (streaks, weekly rate, profile) all got 401,
waited for the same token refresh and were answered together. Their cache writes then
committed while the sync transaction was between its first read (the outbox) and its
first write (replacing categories), so that transaction failed with "database is
locked" (`SQLITE_BUSY_SNAPSHOT`), which is not an API error and so shows the generic
notice; the next sync succeeded. A completion tapped during a sync failed the same way.
Fix: one writer at a time per database (`writeTransaction` / `serializeWrite` in
`storage/database.ts`, used by every write); reads are unaffected. Separately, a request
rejected after another request had already refreshed used to rotate the refresh token
again (and spend the 10/minute auth throttle); it now retries with the stored token.
Pending operations are untouched by both fixes (the outbox is only written inside the
serialized transactions). On the emulator with the new build, reopening the app 80 minutes
after its last use (access tokens of 1 minute on the test server) sent four requests that
all got 401, then one refresh and four successful retries, and showed no notice. The old
build was not run on a device for comparison.

**Delivery timing (emulator, Android 16).** With precise timing on, every reminder,
snooze and daily notification arrived within a second of its time (7 s when the alarm
had to cold-start a killed app), including with the screen off, offline and in forced
deep Doze. With it off, three reminders were held back and delivered together, 3–5
minutes late, at the end of the first one's window. Details: docs/manual-testing.md.

**Results (2026-12-03).** Backend unchanged: **355 tests pass**, ruff/format, strict
mypy, `check`, no missing migrations, OpenAPI valid, client definitions current. Mobile
**332 tests in 37 suites pass** (283 in 34 before), tsc, ESLint (0 warnings), Prettier
clean. The Android development build (with `SCHEDULE_EXACT_ALARM`, no
`USE_EXACT_ALARM`) succeeded and installed on the emulator. `expo-doctor` reports only
that newer SDK 58 patch releases exist (`expo` 58.1.1 and 6 patch updates, among them
expo-notifications 58.1.11, whose changes concern iOS and registration info only); the
dependencies were left as they are. No dependency was added or removed. The two test
accounts used for Phase 3 (`phase3.device@example.test`,
`phase3-closeout@example.test`) and their data and tokens were deleted from the local
database afterwards.

**Scheduling limits** (as at the closeout; Android raised to 200 in the Phase 3
approval, below):
- 60 pending is this app's choice: iOS keeps at most 64 per app, Android has no
  documented limit (AOSP caps an app at 500 alarms). 60 covers task reminders, the two
  daily notifications and snoozes.
- Nothing schedules more while the app stays unopened (no background work, by design),
  so coverage is as long as the 60 soonest reminders reach: one rule on 5 daily tasks
  covers 12 days, 2 rules on 10 tasks 3 days, 2 rules on 20 tasks about a day and a
  half. Within that, reminders are earliest-first, across midnight, and a reminder
  beyond the 14-day horizon is never scheduled; completing or archiving frees capacity
  for the next ones at the next reconcile (all tested).
- Raising the cap on Android only (to ~200) would cover 20 × 2 for about 5 days; on iOS
  it can't exceed 64. The 14-day horizon and the 30-day sync window are not the
  binding limits for these workloads; 5 rules per task and the 7-day offset limit are
  product rules. The coverage summary warns when the cap or the synced window ends
  coverage early, so a limited device is visible.

**Phase 3 size by category** (`c0f1f06` against `8b96901`, 67 files, +4,836/−712):
backend production 9 files +207/−67; migrations 2 files +132; mobile production 25
files +1,842/−370; tests 24 files +2,406/−224; generated 1 file +3/−3; docs 6 files
+246/−48. Reviewed for duplication; consolidated what was duplicated: the 14-day horizon
arithmetic (`horizonEnd`, reused by coverage), the coverage limit computed once in the
planner instead of re-derived by the screen, cancel-before-replace removed (scheduling
the same identifier replaces it), and the last-sync key moved to `storage/database.ts`
so readers don't load the API client. Nothing else was found duplicated (one planner,
one reconciler, completion through the normal command).

**Migrations and offline data.** tasks 0010 and accounts 0002 were reviewed against the
pre-migration backup (Documents/task-app-backups): every account had the old
`notifications_enabled` on and no `daily_reminder_time` set, so dropping them lost
nothing; no undated one-time task has rules. The SQLite v4 upgrade (rules as JSON, queued
operations rewritten) is covered by `database.test.ts`. No migration was rewritten and the
database was not reset.

### Phase 3 approval (2026-12-08, same branch, PR #6)

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Pending-notification limit per platform: Android 200, iOS 60 (`PENDING_NOTIFICATION_LIMITS`, resolved once in `constants/notifications.ts`, passed to the pure planner as `pendingLimit`; coverage reports the limit it applied and the warning names it). Horizon 14 days, sync window 30 days, 5 rules per task and the 7-day offset unchanged | Done | `notifications.test.ts`, `reminderPlan.test.ts` (Android boundaries, iOS schedule a prefix of Android's, dailies and snoozes share the 200), `ReminderTiming.test.tsx` (warning at both limits); emulator (below) |
| 2 | Local network exposure: PostgreSQL published on `127.0.0.1` and `[::1]` only; `runserver` defaults to `127.0.0.1:8001` (`apps/core`'s command, first in `INSTALLED_APPS`); LAN opt-in documented | Done | `test_dev_server.py`; `docker ps`, `Get-NetTCPConnection`; emulator through 10.0.2.2 and `adb reverse` |
| 3 | SQLite write-serialization review: failed writes release the queue, no nested waits, one connection | Done | `syncConcurrency.test.ts` (fails if the queue isn't released) |
| 4 | Session isolation (below): work of an ended authentication session can't change tokens, local data, cursors, caches or notifications, including after a sign-in as the same account; permanent rule in CLAUDE.md | Done | `syncConcurrency.test.ts` (sign-out, switch to B, back to A; a change queued behind the clearing; late server values), `client.test.ts` (refresh after sign-out, after a switch, no shared refresh); each fails with its guard removed or on the old client |
| 5 | Docs: architecture §4 and §4a, development (network exposure, Metro), manual testing, README, CLAUDE.md | Done | — |

**Why 200 on Android.** Android documents no limit on scheduled notifications, but each
pending one is an AlarmManager alarm, and AOSP refuses more than 500 per app
(`max_alarms_per_uid`, read from the emulator's `dumpsys alarm`; vendors can lower it).
200 leaves room for the alarms other libraries set. iOS keeps only the 64 soonest per
app, so it stays at 60. Effect: 20 daily tasks × 2 reminders are covered for about 5
days on Android (1.5 on iOS); 10 × 2: 10 days; 5 × 1 reaches the 14-day horizon.

**Planning cost** (Node, the pure planner on the same machine, first plan / steady
state): 20 tasks × 2 rules × 30 synced days 14 ms at 60 and 20 ms at 200; 50 × 3: 33 →
40–44 ms; 150 × 2: about 75 ms either way; 150 × 5: about 163 ms either way (the walk
stops once nothing later can make the cut). A second plan over the result changes
nothing. On the emulator, re-arming 200 after a force-stop took about 3 s of native
calls (all 200 within 7 s of launch, bundle loading included).

**Network exposure.** Before: Compose published 5434 on all interfaces and the README,
development and manual-testing docs started `runserver 0.0.0.0:8001`, so both were
reachable from the local network (the emulator only needs the host's loopback). Now: `127.0.0.1:5434` and
`[::1]:5434` (both, because "localhost" resolves to ::1 first on Windows and a refused
IPv6 attempt costs 2 s before IPv4), and the API on `127.0.0.1:8001`. The container was
recreated with the same named volume and credentials (backup first:
`task_app_2026-12-08_before_localhost_binding.dump`); row counts and the
`task_app_user` role (not superuser) unchanged. The RPG containers were not touched.

**Write serialization review.** Every SQLite write goes through `writeTransaction` /
`serializeWrite` on the one `SQLiteProvider` connection; repository writers take the
transaction's `txn`, which has its own queue, so a transaction never waits on itself.
A failed write rolls back and releases the queue (new test). Sign-out cancels
notifications and clears data through the same queue; a remount gets a new database
object and a fresh queue, and the unmounted sync coordinator ignores its run. Token
refresh is shared by concurrent requests (`client.test.ts`); the outbox is written in
the same transaction as the local change; a notification's Complete action uses the
normal completion command.

**Session isolation** (owner-requested verification before merging; all gaps were
pre-existing, since Phase 1). Found: (1) a sync answered after a sign-out wrote the old
account's data and cursor into the emptied database, where the next account would see
it; (2) a refresh answered after a sign-out stored the old tokens again, or overwrote
the next account's, and a request of the new session could join the old session's
refresh; (3) a stale request's failed refresh could end the new session; (4) profile,
streak and weekly-rate answers could be cached after the clearing; (5) a change tapped
while the clearing waited in the write queue landed in the emptied database and would
have been sent as the next account's. An account-id check (the first fix) missed (1)
for a sign-in as the same account. Fix, on the existing pieces: `tokenStorage` numbers
authentication sessions in memory (each sign-in, sign-out and expiry starts one); the
sync, refresh and cached server values re-check their session inside the serialized
write (`writeTransaction`, `setMeta`, the token write queue); `enqueueOperation` needs a
signed-in account. Notifications were already safe (the reconciler is disposed and
awaited before cancelling; other accounts' notifications are cancelled or ignored), and
TanStack cancels queries in flight on `queryClient.clear()`. A refresh token discarded
this way is never stored and expires on the server.

**Results (2026-12-08).** Backend **356 tests pass** (one added), ruff/format, strict
mypy, `check`, no missing migrations, OpenAPI valid, client definitions current (the
limits are mobile constants, not generated). Mobile **342 tests in 38 suites pass**,
tsc, ESLint (0 warnings), Prettier clean; with session isolation, **349 tests**.
`expo-doctor` still fails only its version
check (`expo` 58.1.1 and 6 newer SDK 58 patch releases); upgrades deferred, nothing
suppressed. Emulator (Android 16, existing development build, no reinstall):
docs/manual-testing.md, "Pending-notification capacity". The temporary account
(`phase3-approval@example.test`) was signed out on the emulator (its alarms cancelled)
and deleted with its data and tokens. Not performed: a physical phone, iOS.

## RPG history (before 2026-12-02)

Phases 2–3 of the original project (characters, XP and levels, attributes, skills, gold
and the reward ledger, items, equipment, chests, return bonuses, illustrated characters)
were removed in the split. Their progress notes, decisions and code remain in the Task RPG
repository at tag `pre-task-app-split`. Older entries that mention rewards describe the
project as it was then.

## Virtual occurrences and versioned schedules (2026-11-13)

Refactor: recurring tasks no longer store a row per future occurrence, and tasks can
switch between one-time and recurring without losing history (docs/architecture.md §3).

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit + design (identity, revision semantics, migration plan); snapshot of tree + dev DB | Done | — |
| 2 | `TaskSchedule` versions: non-overlap via exclusion constraint, one current per task, kind/field checks | Done | `test_scheduling.py` |
| 3 | Pure virtual-occurrence engine (`timeline.py`) reusing `RecurrencePattern`; stable keys | Done | `test_timeline.py` |
| 4 | Completion/reopen on keys under a task lock; as-of-tap eligibility; one-time carry-over; events carry key + version | Done | `test_completion.py` |
| 5 | Staged migrations 0003 (additive) → 0004 (idempotent, reversible backfill) → 0005 (destructive cleanup) | Done | `test_migrations.py`; dev DB migrated, counts identical |
| 6 | Sync/API: keys in operations (legacy UUIDs still resolve), computed change feed with replaced tasks | Done (backend) | `test_sync.py`, `test_multi_device_sync.py` (release-blocking scenario + variations) |
| 7 | Mobile: SQLite v3 migration (rows + queued ops re-keyed), keys in outbox, feed replacement, schedule-type conversion in the form | Done | `occurrenceKeys.test.ts`; emulator (v2 DB migrated in place, conversion via UI) |
| 8 | Cleanup (materialization services + `extend_occurrence_windows` removed) + docs | Done | Full suites below |

Backend: **299 tests pass**, ruff/mypy strict clean, OpenAPI valid, no missing migrations.
Mobile: **100 tests pass**, tsc/ESLint/Prettier clean.

Release-blocking multi-device scenario (`test_multi_device_sync.py`, real services via
/sync/): daily → weekly, one-time → recurring, recurring → one-time, due-time change,
rapid revisions, timezone change, two devices completing one instance, reopen after a
revision (kept or dropped instance), replays. In every case: original timestamp and
schedule version kept, exactly one completion, replays inert, devices converge.

Emulator (2026-11-13): the app's existing v2 database migrated to v3 in place and synced;
"Deep work block" (completed one-time) switched to daily in the edit form → server shows
v1 one-time [Nov 12, Nov 13) + v2 daily, both earlier completions still under v1 and in
the app's history; today's new daily instance completed under v2 and rewarded once.

Not verified: iOS; a second physical device (the multi-device scenario is automated, not
manual); an old app build talking to the new server (contract kept compatible:
`occurrence_id` accepted, legacy UUIDs resolved; old builds will not drop occurrences a
revision removed until updated).

Remaining legacy surface (remove once no old client remains): `LegacyTaskOccurrence`,
`TaskCompletion.legacy_occurrence`, the `occurrence_id` alias on task create and in sync
payloads. Removed 2026-12-03 (tasks 0009, see the standalone app section above).
Dev DB migration (backup: pg_dump taken first): tasks 5, completions 6 (4 active), reward
grants 4 (all linked), XP/gold 150/70, skill XP 75 — identical before and after;
completion ids, timestamps and reopen states byte-identical.

## Task reminders (2026-11-12)

Superseded by Phase 3 (2026-12-03): rules replaced the single time and the repeat.

Per-task reminder time, plus an optional "remind again if not completed" every 5–240 min.
Repeats stop when the task is completed, the day ends, or after 12 follow-ups. Settings
are stored on `Task` and synced. Delivery is local notifications (`expo-notifications`),
re-planned after every local write and every sync (docs/architecture.md §4a).

- Backend: **250 tests pass**; checks clean.
- Mobile: **93 tests pass**, covering DST and timezone conversion, repeat and end-of-day
  rules, the budget, and form validation.
- Android emulator (new native build), all on the device:
  - Set 23:20 with a 5-minute repeat in the edit form. The permission prompt appeared on
    first save.
  - Alarms were scheduled for 23:20–23:55; the end-of-day cutoff limited them to 8.
  - The first reminder and the "Still not done (reminder 2)" follow-up arrived.
  - Tapping a notification opened the task from the Today screen.
  - Completing the task cancelled the 6 remaining follow-ups.
  - The server stored `23:20 / 5 min`.
- Not verified:
  - iOS.
  - A physical device under Doze. Delivery is best effort without the exact-alarm
    permission: the second reminder arrived about 2 minutes late.
  - The Settings toggle and sign-out cancellation on the device (covered by code paths,
    not exercised).

## Phase 1 status (2026-11-12)

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Backend scaffold, settings via env, Docker PostgreSQL 17, error envelope, pagination | Done | Tests, ruff, mypy strict |
| 2 | Auth: custom email `User`, `UserSettings`, register/login/refresh/logout (JWT rotation + blacklist), throttling, profile | Done | `tests/test_accounts.py` |
| 3 | Categories, task CRUD/archive, filters, pagination | Done | `test_categories.py`, `test_tasks_api.py` |
| 4 | Recurrence (pure), occurrence materialization window, rule-change semantics, DST/timezone handling | Done | `test_recurrence.py`, `test_scheduling.py` |
| 5 | Completion/reopen service, idempotency, eligibility, events, history, Today endpoint | Done | `test_completion.py`, `test_today.py`, `test_occurrence_state.py` |
| 6 | Sync: idempotent operation log, conflicts, change feed with cursor | Done | `test_sync.py` |
| 7 | Mobile: Expo SDK 58 app, auth, SQLite cache, outbox, sync engine, all Phase 1 screens | Done | Jest (pure logic + components), tsc, ESLint, Prettier, expo-doctor; manual run on Android emulator |
| 8 | CI (GitHub Actions backend + mobile), docs | Done | Workflows written; not yet run on GitHub |

Latest local results: backend **135 tests pass**, ruff/format/mypy clean, OpenAPI schema
validates with zero warnings, no missing migrations. Mobile **40 tests pass**, tsc/ESLint
(0 warnings)/Prettier clean, expo-doctor 20/20. A scripted HTTP smoke test against a real
`runserver` (register → recurring task → today → complete → retry → sync → logout →
refresh rejected) passed.

Android emulator run (API 36 debug build against local `runserver`, 2026-11-12), each step
checked in the UI and in the database: register (device timezone captured) → create daily
task (30-day window synced) → complete → go offline → reopen + create task offline (banner
shows 2 queued changes) → reconnect (auto-sync, all 4 sync operations `applied`, completion
row kept with `reopened_at`) → details + history → edit → archive → Archived filter →
restore → create category → sign out (refresh token blacklisted) → sign in (data restored
from server). Found and fixed: `Button` lacked an accessibility label, so Android kept a
stale "busy" description after loading ended.

## Key decisions made during implementation

- Standalone split (2026-12-02): see docs/standalone-split.md §2. Streaks moved into the
  task domain; current streaks are computed, longest streaks stored in `StreakRecord`.
- Backend dependencies: `pyproject.toml` holds the ranges; `requirements.txt` (runtime) and
  `requirements-dev.txt` (runtime + tools) are hashed pins generated with `pip-tools`. CI
  and local setup install from the pins (docs/development.md → Dependencies).
- Conditional-logic rules (user-level coding practices §10) applied: single-value dispatch
  uses `match` / `switch` closed with `assert_never` / `assertNever`
  (`src/lib/assertNever.ts`), plain mappings use lookup tables keyed by the full union, and
  unexpected values fail loudly (e.g. a monthly `RecurrencePattern` without `month_day`
  raises instead of matching nothing).
- Archive state travels inside `task.update` sync operations (`changes.is_active`) so a
  device can never conflict with its own queued edits. REST keeps `/archive/` and
  `/unarchive/`.
- Task schedule type was immutable in Phase 1; since the virtual-occurrence refactor
  (2026-11-13) any schedule change, including the type, is a prospective revision.
- "Today" uses the user's current timezone; `Task.timezone` only anchors `due_at`.
- Docker PostgreSQL is exposed on **5434** and the dev API on **8001** (the RPG project
  keeps 5433/8000; a native PostgreSQL may own 5432).
- `django-stubs-ext` is a runtime dependency so Django generics (e.g. `ModelAdmin[Task]`)
  are subscriptable for strict typing.
- Template `LICENSE` from `create-expo-app` (Expo's copyright) was removed; choose a
  project license before publishing.

## Not verified / known gaps

- Android builds on Windows need SDK CMake 3.31+ (`cmake.dir` in `android/local.properties`)
  because of long paths; see docs/development.md.
- Not exercised on a device: a physical Android phone, TalkBack end-to-end (swipe order
  and speech), the time picker, a sync conflict (`stale_update`) from two devices,
  release (non-debug) builds.
- iOS was not built or run (Windows host).
- Category management is online-only; tasks created offline can only use already-synced
  categories.
- Offline-created recurring tasks get occurrences after their first sync.
- Registration and other forms show only "Invalid input." for server `non_field_errors`
  (e.g. "The password is too similar to the email."): `ApiError` maps field errors only.
  Pre-existing (same code in the RPG project), found on the emulator 2026-12-02.
- The "Something went wrong" notice after reopening with an expired access token
  (2026-11-13, again 2026-12-03) was SQLite write contention, fixed in the Phase 3
  closeout (one writer at a time; tests reproduce it). Not yet confirmed on a physical
  phone.
- Phase 3 reminders were checked on the emulator only: not on a physical phone (Doze,
  OEM battery savers), with a screen lock, with TalkBack, across a device time zone or DST
  change, or on iOS.

## Next steps

1. Exercise the remaining device gaps using the **Untested** items in
   docs/manual-testing.md (TalkBack swipe-through first).
2. Choose the real application ID before any store release (docs/standalone-split.md §3).
3. A dark splash screen (`expo-splash-screen` `dark` settings, needs a native rebuild).
4. Run the physical-phone reminder checklist (docs/manual-testing.md, "Reminders on a
   physical phone").
5. Phase 4: calendar and agenda views.
