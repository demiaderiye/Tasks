# Implementation Progress

Resume here. Keep this file short: what exists, how it was verified, what is next.

## Definitions, migrations, design tokens and equipment redesign (2026-11-16)

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit (definitions, migration DML, styling, equipment UI); baselines 424 backend / 168 mobile | Done | Both suites green before editing |
| 2 | Attribute abbreviations + `item_categories` in the catalog; `export_client_definitions` generates the app's backend limits/identifiers (replaces hand-copied mirrors) | Done | `test_client_definitions.py`, catalog API tests |
| 3 | Class outfit backfill moved from draft migration 0010 to `backfill_class_outfits` (service + `--dry-run`); migration DML audit and deployment order documented | Done | `test_backfill_class_outfits.py`; dry run on dev data: nothing to grant |
| 4 | Theme tokens for font sizes/weights, 2px spacing, border widths, state opacities, viewer overlay; 28 files moved onto them | Done | `theme.test.ts` fails on any raw palette/type value |
| 5–7 | Equipment screen: pinned preview + bonuses, virtualized tile grid with measured-art thumbnails, item/set style preview with stat change, full-screen viewer, combinable filters | Done | `equipment.test.ts`, `EquipmentScreen.test.tsx`, `appearance.test.ts`; emulator |
| 8 | Verification + docs | Done | Below |

Backend: **428 tests pass**, ruff/format/mypy strict clean, OpenAPI valid, no missing
migrations, client definitions current. Mobile: **185 tests pass**, tsc/ESLint/Prettier
clean, art registry current.

Emulator (Pixel-size, 1080×2400): tiles with each item's own art, pinned character with
"Equipped +2 WIS"; locked High Knight Cuirass and the whole set previewed ("Change: -2
WIS"), full screen + Android back, Locked filter + Reset; Equip Padded Tunic → 200
("+1 VIT, +2 WIS"), Mage's Coat re-equipped → 200; XP 300 / gold 40 unchanged.

Dev DB (pg_dump backup first): migration 0010 removed (it was never committed); its
applied row deleted; `migrate --check` clean.

Decisions and limits:
- Rarity and class colors stay server-sourced (`palette.py` via the catalog) instead of
  being copied into the mobile theme, which would duplicate them.
- The app is light-only (`userInterfaceStyle: light`); no dark theme was added.
- Classes never forbid equipment; "Suits my class" only narrows the list.
- Pinch-to-zoom would need a gesture library; the viewer uses a 2x zoom toggle instead.
- Not exercised: a small-screen emulator and airplane mode on the new screen.

## Art consolidation, class outfits and chest guard sets (2026-11-14)

Design and audit: docs/architecture.md §10.

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit: 9 outfit sets (70 PNGs, same canvas); grouping, layer positions and figure cuts read from composites | Done | Composites of every set on every body type (scratch tooling) |
| 2 | `mobile/character_assets/` → `mobile/assets/characters/base_set/` | Done | 551/551 hashes match, 0 name collisions; old folder removed (untracked; hash-verified backup kept in the session scratchpad) |
| 3 | Generator reads `character-art.config.mjs`: base set + 56 outfit pieces, 28 positions, figure cuts; rejects unregistered art | Done | `characterAssets.test.ts` (16) |
| 4 | Multipart renderer (`renderedLayers` per piece file), `withEquipment` hide-then-fill | Done | `appearance.test.ts`, `CharacterCustomizer.test.tsx`; emulator |
| 5 | Class outfits as items (`outfit_set`, starting kits), slots hands/waist/back, migrations 0009–0010 | Done | `test_phase3_character.py`, `test_progression_rules.py`, `test_migrations.py` |
| 6 | Guard sets (rare/rare/epic) in Iron/Golden chest pools (chest version 2), ownership server-side | Done | Chest unlock, retry, unowned-equip and appearance-cannot-unlock tests |
| 7 | UI: creation preview in class outfit, customizer shows outfit, inventory preview + Collection (locked pieces) | Done | Component tests; emulator (Hero, customizer) |
| 8 | Offline (bundled art + cached inventory/catalog) and verification + docs | Done | Below |

Backend: **424 tests pass**, ruff/format/mypy strict clean, OpenAPI valid (no warnings),
no missing migrations. Mobile: **168 tests pass**, tsc/ESLint/Prettier clean,
`--check` reports the registry current, expo-doctor 20/20.

Dev DB (pg_dump backup first): Ari (mage) received the mage outfit; cape, sash,
trousers and boots were equipped into empty slots, the Mage's Coat went to the bag because
the Padded Tunic (no art) keeps the chest slot. XP 300, gold 40, level 2 unchanged.

Emulator: Hero page draws the cape behind and its mantle in front of the body, sash,
trousers and boots, all aligned; the appearance editor's clothing tabs show the base
clothes without the outfit plus the explanation.

Decisions to confirm:
- Guard and class outfit pieces add **no stats** (the brief forbids inventing bonuses).
  They share slots with stat gear, so wearing them can cost stats. Add modifiers in
  `items.py` if they should be real gear.
- Ranger's Boots and Rogue's Trousers took over the +1 Dexterity of the Leather
  Boots/Leggings they replaced in those starting kits.
- Numbered bodies and the elf wear the straight cut; only `female_buff` uses the fitted cut.
- Classes no longer have base-clothing outfits (`default_appearance` removed from the
  catalog API): class looks are equipment now.
- Repeated chest drops of an owned piece give another copy (existing chest behaviour).

Gaps:
- **Art license unknown** for the base set and the new sets.
- Not exercised on the device: the inventory preview and Collection, creating a hero per
  class, equipping a guard piece from a chest, the fitted cut, offline relaunch. Someone
  was using the emulator during the run, so I stopped driving it.

## Illustrated chibi characters (2026-11-13)

Design and audit: docs/architecture.md §10.

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Asset audit: 551 PNGs, one 444×700 RGBA canvas; layer order and compatibility read from composites | Done | Contact sheets and composites (scratch tooling) |
| 2 | Registry generator → app registry + server manifest; `--check` | Done | `characterAssets.test.ts` (fixture packs: casing, masks, non-images, bad PNGs, duplicates, missing colors) |
| 3 | `CharacterRenderer` (one canvas box, explicit layer sizes, region framing) | Done | `CharacterCustomizer.test.tsx`; emulator |
| 4 | `CharacterCustomizer` + `AssetSelector` (windowed thumbnails, hair colors, "No …" options, dress rules) | Done | Component tests; emulator |
| 5 | Backend: appearance v2 validation, class outfits, item `appearance`, migration 0008 (v1 → art) | Done | `test_phase3_character.py`, `test_progression_rules.py`, `test_migrations.py` |
| 6 | Creation and Hero integration; placeholder portrait removed | Done | Component tests; emulator |
| 7 | Offline: bundled art + cached sheet/inventory/catalog | Done (by design + unit tests) | Not observed on device (see gaps) |
| 8 | Verification + docs | Done | Below |

Backend: **401 tests pass**, ruff/format/mypy strict clean, OpenAPI valid, no missing
migrations. Mobile: **146 tests pass**, tsc/ESLint (0 warnings)/Prettier clean.

Dev DB (pg_dump backup first): the v1 appearance (bronze, mohawk, black, blue, tunic)
became body 12, hair 7 black, pupils 4, green shirt + olive shorts + boots; XP 300/gold
40 unchanged and equal to the ledger.

Emulator: Hero page draws the full-body character with all layers aligned; customizer
thumbnails render in context; skin tone and a gown (top and shorts removed) applied
live; Save → PATCH 200, Hero updated, progression unchanged.

Found during the device run:
- `Image` with `StyleSheet.absoluteFill` drew at the asset's intrinsic size on this RN
  version. Fixed with explicit layer sizes.
- A stale dev server from an earlier session was still bound to port 8000 and answered
  with old serializers (400 on null layers). Stopped it.

Gaps:
- **Art license unknown.** The pack has no license or attribution file.
- Offline rendering, bodysuit + bottom, equipment boots and creation were not exercised
  on the device (automated tests only).
- No physical device, TalkBack or iOS.
- The first dev bundle downloaded very slowly on an emulator that had been up for a day;
  a cold boot fixed it.


## Phase 2 legacy removal and code-rules pass (2026-11-13)

- **Legacy removed:** retired skills `discipline`/`productivity` (catalog, API
  `retired_skills`/`retired`, mobile UI) and their data (migrations 0006 data, 0007
  constraints: `SkillProgress` rows and `RewardSkillXp` lines deleted together, so
  balances still equal the ledger); `RULESET_V1` and the ruleset's v1-only optional
  fields (and the `is None` branches they forced); `RENAMED_SKILLS`, `LEGACY_CLASS_MAP`
  (the migrations keep frozen copies). docs/architecture.md §8 records the decision.
- **Colors:** backend catalog colors named in `progression/palette.py`; default category
  color in `tasks/config.py`; mobile `theme.ts` gained `warningSurface`/`warningBorder`
  and `portraitColors` (no hex literals left in components).
- **Rules pass:**
  - One shared character lock (`Character.objects.locked_active` /
    `require_locked_active`) replaces four copies in ledger, services, inventory and
    chests.
  - `streak_rules` uses one run walker with a `Standing` enum + `match`/`assert_never`
    instead of two nested-if loops.
  - `create_character`'s replay/conflict logic is defined once.
  - `timeline._dates_of` dispatches by schedule kind with `match`.
  - Recurrence validation uses a frequency → field table.
  - The catalog view no longer builds the return-bonus shape (its serializer reads the
    rules).
  - Mobile: `adjustAllocation` and the one-time date move have no else-if chain.
- Verified:
  - Backend: **387 tests pass** (two tests of removed legacy dropped). ruff, format and
    mypy strict are clean, OpenAPI validates, and no migrations are missing.
  - Mobile: **119 tests pass**, with tsc, ESLint and Prettier clean.
  - Dev DB migrated after a pg_dump backup. The Mage's XP is 300 and gold 40, both equal
    to the ledger; only Investigation skill XP is left.
  - On the emulator, the Skills screen lists all 15 skills with no retired section.

## Phase 3 status — RPG systems (2026-11-13)

Design and policies: docs/architecture.md §8 (Phase 4 extension points §9).

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Catalogs as typed code (`catalog.py`, `classes.py`, `items.py`); 6 attributes, 15 skills, 6 classes; ruleset v2 | Done | `test_progression_rules.py` |
| 2 | Models package; appearance, inventory, chests, streak records, return bonus; ledger gains spend/sources/keys/bonus gold | Done | `test_phase3_character.py`, ledger constraint tests |
| 3 | Migrations 0002 schema → 0003 data → 0004 constraints → 0005 starting kits; tasks 0006 `archived_at` | Done | `test_migrations.py` (Phase 2 character upgraded); dev DB migrated |
| 4 | Effective attributes and skill values; equip/unequip with slot swap | Done | `test_phase3_character.py` |
| 5 | Task and daily streaks over virtual occurrences; once-only milestones; reversal on reopen | Done | `test_streaks.py` |
| 6 | Return bonus (gold only, capped, cooldown, server time) | Done | `test_phase3_character.py` |
| 7 | Chests: earned gold, secure RNG, disclosed odds, idempotent `opening_id`, audit rows | Done | `test_phase3_character.py`, `test_progression_concurrency.py` (chest race) |
| 8 | Mobile: catalog/inventory/streak offline caches, portrait + appearance editor, skills, inventory, chests (reveal, reduced motion), streak + bonus on Today/Hero/task details, reward-source labels | Done | Jest (component + pure helpers); Android emulator |
| 9 | Verification + docs | Done | See below |

Backend: **389 tests pass**, ruff/format/mypy strict clean, OpenAPI validates with zero
warnings, no missing migrations. Mobile: **119 tests pass**, tsc/ESLint (0 warnings)/
Prettier clean, expo-doctor 20/20.

Dev DB migration (pg_dump backup taken first): the Phase 2 Mage kept 250 XP / 120 gold
(equal to ledger sums), got wisdom 8 / charisma 4, kept its Discipline XP as a retired
skill (removed later, see above), received
an equipped Apprentice Staff.

Android emulator run (debug build, local `runserver`):
- Today showed the daily streak (1 → 2 perfect days after completing the last task).
- The grant trained Investigation (the v2 default skill).
- Hero showed the portrait, "+2 gear" Wisdom and proficient skills at value 8.
- The Wooden chest showed odds summing to 100%. Opening it cost 140 → 40 gold, revealed
  a Padded Tunic, and then disabled the button.
- Equipping the tunic showed Vitality +1 gear.
- The appearance editor (ponytail, glasses, leather jerkin) saved.
- Reward history labels "Opened Wooden Chest · Spent".

Phase 3 gaps (not verified):
- A physical device and TalkBack on the new screens.
- The chest reveal with "Remove animations" on (the logic follows
  `AccessibilityInfo.isReduceMotionEnabled`).
- A real 7-day inactivity return on a device (backend tests only).
- Streak milestones observed in the app (backend tests only).
- An old app build against the new server (Phase 2 clients would miss the new sheet
  fields).
- CI has not run.
- The portrait was a layered placeholder (since replaced by the chibi art).

Startup observation: once, right after relaunch with an expired access token, the Today
screen showed a generic "Something went wrong" sync notice. The server log shows only
401s and successful retries. It did not recur on manual sync, and the cause is not
identified.

## Virtual occurrences and versioned schedules (2026-11-13)

Refactor: recurring tasks no longer store a row per future occurrence, and tasks can
switch between one-time and recurring without losing history (docs/architecture.md §3).

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Audit + design (identity, revision semantics, migration plan); snapshot of tree + dev DB | Done | — |
| 2 | `TaskSchedule` versions: non-overlap via exclusion constraint, one current per task, kind/field checks | Done | `test_scheduling.py` |
| 3 | Pure virtual-occurrence engine (`timeline.py`) reusing `RecurrencePattern`; stable keys | Done | `test_timeline.py` |
| 4 | Completion/reopen on keys under a task lock; as-of-tap eligibility; one-time carry-over; events carry key + version | Done | `test_completion.py`, `test_progression_*` |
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
schedule version kept, exactly one completion, XP/gold/skill XP once, no orphan grants,
replays inert, devices converge.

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
payloads.
Dev DB migration (backup: pg_dump taken first): tasks 5, completions 6 (4 active), reward
grants 4 (all linked), XP/gold 150/70, skill XP 75 — identical before and after;
completion ids, timestamps and reopen states byte-identical.

## Task reminders (2026-11-12)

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

## Phase 2 status — RPG progression (2026-11-12)

| # | Increment | Status | Verification |
|---|---|---|---|
| 1 | Completion ↔ event ↔ reopen contract pinned down; events now dispatched inside the completion transaction; `apps.progression` models + constraints | Done | `test_completion.py::TestCompletionEventContract`, `test_progression_ledger.py::TestLedgerConstraints` |
| 2 | Character creation (classes, client-ID idempotency), catalog, `/characters/me/` | Done | `test_progression_api.py` |
| 3 | Pure level curve (integer-only, binary search), XP changes, attribute points by highest level | Done | `test_progression_rules.py` |
| 4 | Reward ledger: grant/reversal per completion, atomic with completion, row-locked, DB-unique | Done | `test_progression_ledger.py`, `test_progression_concurrency.py` (real two-connection races) |
| 5 | Skills (category → skill mapping), gold, reward history, rewards in completion + sync results | Done | `test_progression_api.py` |
| 6 | Mobile: Hero tab (creation, dashboard), allocation preview, reward history, level-up banner (reduced-motion aware), category → skill picker | Done | Component + pure-logic Jest tests; Android emulator |
| 7 | Mobile offline: read-only cached sheet, "Rewards pending sync", rewards only from sync results, cleanup on sign-out | Done | `characterSource.test.ts`, `syncResults.test.ts`, `OccurrenceCard.test.tsx`; emulator offline run |
| 8 | Final verification + docs | Done | See below |

Latest local results: backend **238 tests pass** (135 → 238), ruff/format/mypy strict
clean, OpenAPI validates with zero warnings, no missing migrations. Mobile **78 tests
pass** (40 → 78), tsc/ESLint (0 warnings)/Prettier clean, expo-doctor 20/20.
Concurrency tests found and fixed two real bugs (`FOR UPDATE` across an outer join in
allocation; ledger functions assuming an outer transaction).

Android emulator run (debug build, local `runserver`, Phase 1 account upgraded in place):
- The existing Phase 1 user sees the "Create your hero" prompt, and its tasks still work.
- Created a Mage character.
- Completed a task online: "Reward confirmed +50 XP +20 gold +25 Discipline XP".
- Went offline and completed a difficulty-5 task. The card said "Rewards pending sync",
  and the Hero tab showed the cached sheet with the offline timestamp and no local award.
- Reconnected: the level-up banner showed level 2 and +3 points.
- Allocated the points, with the preview stopping at the available total.
- Reopened the task: the reward was reversed (level 1, points and allocations kept).
- Reward history listed both grants and the reversal.
- Mapped a category to Strength Training.
- Server state was checked after each step: balances equal the ledger sums; the sync
  results carry `rewards`.

Phase 2 gaps (not verified):
- A physical device.
- The level-up animation with the OS "Remove animations" setting on (the logic is in
  `useReducedMotion`; there is no device test).
- TalkBack on the new screens.
- Two devices allocating at once, other than the backend concurrency tests.
- CI has not run the new code.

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

- Phase 2 (details in docs/architecture.md §6–7):
  - Completion events are dispatched inside the completion transaction, so a reward
    commits or rolls back with its completion.
  - One signed ledger (`RewardGrant`) holds XP, gold and skill XP, with at most one
    grant and one reversal per `TaskCompletion`.
  - Levels follow XP, while attribute points follow the highest level reached, so a
    reversal never claws back points or allocations.
  - No reward backfill for completions made before the character existed.
  - Reopening is refused if the reward's gold was already spent (unreachable until
    spending exists).
  - Rulesets are versioned and stored on characters and grants.
  - The occurrence API reads the reward entry for its response; task domain code never
    imports progression.
- `README.md` is stored as UTF-16 LE (as committed); edit it with an encoding-aware tool.

- Backend dependencies: `pyproject.toml` holds the ranges; `requirements.txt` (runtime) and
  `requirements-dev.txt` (runtime + tools) are hashed pins generated with `pip-tools`. CI
  and local setup install from the pins (docs/development.md → Dependencies).

- Conditional-logic rules (user-level coding practices §10) applied: single-value dispatch uses `match` /
  `switch` closed with `assert_never` / `assertNever` (`src/lib/assertNever.ts`), plain
  mappings use lookup tables keyed by the full union, and unexpected values fail loudly
  (e.g. a monthly `RecurrencePattern` without `month_day` raises instead of matching
  nothing).

- Archive state travels inside `task.update` sync operations (`changes.is_active`) so a
  device can never conflict with its own queued edits. REST keeps `/archive/` and
  `/unarchive/`.
- Task schedule type was immutable in Phase 1; since the virtual-occurrence refactor
  (2026-11-13) any schedule change, including the type, is a prospective revision.
- "Today" uses the user's current timezone; `Task.timezone` only anchors `due_at`.
- Docker PostgreSQL is exposed on **5433** (a native PostgreSQL may already own 5432).
- `django-stubs-ext` is a runtime dependency so Django generics (e.g. `ModelAdmin[Task]`)
  are subscriptable for strict typing.
- Template `LICENSE` from `create-expo-app` (Expo's copyright) was removed; choose a
  project license before publishing.

## Not verified / known gaps

- Android builds on Windows need SDK CMake 3.31+ (`cmake.dir` in `android/local.properties`)
  because of long paths; see docs/development.md.
- Not exercised on a device: a physical Android phone, TalkBack end-to-end, the date/time
  pickers, a sync conflict (`stale_update`) from two devices, release (non-debug) builds.
- GitHub Actions workflows have not run yet (no push performed).
- iOS was not built or run (Windows host).
- Notifications are stored as preferences only; no push/local notifications yet
  (Expo Notifications deferred until reminder features are designed).
- Category management is online-only; tasks created offline can only use already-synced
  categories.
- Offline-created recurring tasks get occurrences after their first sync.

## Next steps

1. Exercise the remaining device gaps (Phase 1 and Phase 2) using the **Untested** items
   in docs/manual-testing.md.
2. Push to GitHub and confirm both CI workflows pass.
3. Investigate the one-off startup sync notice (token-refresh race suspected; see Phase 3
   status).
4. Phase 4 per docs/architecture.md §9, after a design review (quests/dungeons, combat
   stats from effective attributes, base building).
5. Reminders via Expo Notifications using `UserSettings.daily_reminder_time`.
