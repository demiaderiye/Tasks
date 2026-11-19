# Manual Testing

A hands-on checklist for exercising the app end to end on the Android emulator against a
local backend. Automated tests cover the rules in depth (see `docs/development.md`); this
list covers what only a running app can show. Items marked **Untested** have not yet been
checked by hand (see `docs/implementation-progress.md`).

## Setup

Three terminals from the repo root (first-time setup is in `docs/development.md`):

1. **Database:** `docker compose up -d db`
2. **Backend:**
   ```
   cd backend
   .venv/Scripts/python manage.py migrate
   .venv/Scripts/python manage.py runserver 0.0.0.0:8000
   ```
3. **Emulator:** start one from Android Studio → Device Manager.
4. **App** (in `mobile/`):
   - First time, or after adding a native module: `npm run android` (builds and installs
     the development build, about 5 minutes; on Windows see the CMake note in
     `docs/development.md`).
   - Afterwards: `npx expo start --dev-client`, then open Task RPG on the emulator.

**Tools for checking what the server did:**
- **API docs:** http://localhost:8000/api/v1/docs/ lets you call any endpoint by hand.
  Log in through `auth/login`, then click Authorize and paste the access token.
- **Django admin:** http://localhost:8000/admin/ shows the database rows. Create a login
  first with `.venv/Scripts/python manage.py createsuperuser`.
- **Going offline:** turn on airplane mode from the emulator's quick settings (swipe down
  from the top).

## Checklists

### Accounts
- [ ] Register with a weak password, then with an email that's already used: each shows
      an error on the right field.
- [ ] Register properly: you land on Today, and Settings shows the device's timezone.
- [ ] Close the app completely and reopen it: still signed in.
- [ ] Sign out, then try 11 wrong logins within a minute: the 11th is refused by the rate
      limit (`AUTH_THROTTLE_RATE`).
- [ ] Sign in again: all data comes back from the server.

### Tasks
- [ ] Create a one-time task with no date: it appears under All tasks, not Today.
- [ ] Create a one-time task due today with a time. **Untested:** first use of the date
      and time pickers.
- [ ] Create a daily task, then a weekly one on chosen weekdays. Saving a weekly task with
      no weekdays is refused.
- [ ] Create a monthly task on day 31: next month it lands on the month's last day.
- [ ] Give a recurring task an end date: occurrences stop after it.
- [ ] Edit the title, priority and difficulty: the details screen updates.
- [ ] Archive a task, find it under the Archived filter, then restore it.
- [ ] On All tasks, search by title, filter by priority, and switch between Open,
      Completed and Archived.

### Completion rules
- [ ] Complete a task on Today, then tap again to reopen it. Its history shows the entry
      marked "(reopened)"; the completion record is kept.
- [ ] In a recurring task's details, tomorrow's occurrence can't be completed (its
      checkbox is disabled).
- [ ] A one-time task can be completed at any time.

### Categories
- [ ] Create a category, then try the same name in different capitals ("work" vs
      "Work"): rejected.
- [ ] Assign the category to a task, then delete the category: the task remains, with no
      category.

### Offline and sync
- [ ] Turn on airplane mode, then complete, reopen, create and edit tasks. The banner
      counts the pending changes.
- [ ] Complete and reopen the same task while offline: the two cancel out instead of
      queuing two changes.
- [ ] Turn airplane mode off: the app syncs on its own, and admin shows the changes.
- [ ] **Untested, edit conflict:**
  1. Go offline and rename a task in the app.
  2. Rename the same task through the API docs (`PATCH /tasks/{id}/`).
  3. Go back online.

  The app shows a "changed elsewhere" message and keeps the server's title.
- [ ] Settings → Sync now, both offline and online.

### Time zones and sessions
- [ ] Change the timezone in Settings to one where today's date differs (e.g.
      `Pacific/Auckland`): Today moves to that date.
- [ ] **Token refresh:**
  1. Set `JWT_ACCESS_TOKEN_MINUTES=1` in `backend/.env` and restart the server.
  2. Wait 2 minutes, then do something in the app.

  It keeps working without asking you to log in. Put the value back to 15 afterwards.

### Schedule changes (virtual occurrences)

Checked on the Android emulator on 2026-11-13 unless marked **Untested**.

- [ ] Edit a completed one-time task and switch "Repeats" to Recurring/Daily: it saves
      (no longer blocked), today appears as a new daily occurrence, and Completion history
      still lists the earlier completions.
- [ ] Complete today's new occurrence: the reward is granted once.
- [ ] **Untested on device:** recurring → one-time, and an offline completion while
      another device changes the schedule (covered by `tests/test_multi_device_sync.py`).

### Task reminders

The first two items were checked on the Android emulator on 2026-11-12; the rest are
**Untested** on a device.

- [ ] Edit a task due today: set "Remind me at" two minutes from now. On first save the
      app asks for notification permission. The notification arrives, and tapping it
      opens the task.
- [ ] Turn on "Remind again if not completed" with 5 min: follow-ups keep arriving every
      5 minutes. Complete the task (also while offline) and no further reminders arrive.
- [ ] An undated one-time task cannot save a reminder ("Set a due date to get a reminder").
- [ ] Settings → Notifications off: no reminders arrive; on again: they are rescheduled.
- [ ] Sign out: no reminders arrive for the signed-out account.

### Character and rewards (Phase 2)

Each item below was checked on the Android emulator on 2026-11-12 unless marked
**Untested**.

- [ ] An account without a character still completes tasks normally; Today shows
      "Create your hero to earn XP".
- [ ] Hero tab: create a character (name 2–30 characters with a letter; pick a class) and
      see that class's starting attributes. A second creation is refused (409
      `character_exists`).
- [ ] Complete a task online: Today shows "Reward confirmed" with XP, gold and skill XP
      matching the difficulty table in `backend/apps/progression/config.py`.
- [ ] Go offline and complete a task: the card says "Rewards pending sync", no reward is
      shown, and the Hero tab still shows the old totals with "Offline · showing data from …".
- [ ] Reconnect: the reward is confirmed; crossing a level shows the level-up banner with
      "+3 attribute points".
- [ ] Allocate points: the preview stops at the available points; after confirming, the
      Hero tab shows the new attributes and 0 unspent points.
- [ ] Reopen a rewarded task: "Reward reversed (task reopened)" with negative amounts. The
      level can drop, but allocated attributes and points stay. Completing it again earns
      the reward again without awarding attribute points twice.
- [ ] Reward history lists grants and reversals newest first with task names.
- [ ] Settings → Manage categories: choose skills for a category; its tasks then award
      that skill XP (split evenly across several skills).
- [ ] Sign out and in as another account: no character data or reward banners from the
      first account remain.
- [ ] **Untested:** level-up animation with the OS "Remove animations" setting on.
- [ ] **Untested:** two devices allocating points at the same moment (covered by
      `tests/test_progression_concurrency.py`).

### Phase 3 — classes, items, streaks, chests

- [ ] Create a hero: class details (role, primary attributes, proficient skills, starting
  gear); picking a class dresses the preview in its outfit; customizing then creating keeps
  the look.
- [x] Hero tab: full-body chibi character, effective attributes with "(+N gear)", proficient skills, daily
  streak card, links to Skills / Inventory / Chests / Appearance / Reward history.
- [x] All skills: 15 skills grouped by attribute with values.
- [x] Inventory: equip and unequip; a second item for an occupied slot replaces the first.
- [x] Chests: "View odds" lists every item with its percentage; opening spends gold, shows
  the rolled items, and disables chests you can no longer afford.
- [ ] Chest reveal with Settings → Accessibility → "Remove animations" on: items appear
  without animation.
- [ ] Offline: inventory, streaks and the catalog still show (with their fetch time);
  equip, chests and appearance are disabled.
- [x] Today: daily streak card; completing the last task of the day raises it.
- [ ] Task details: a recurring task shows its task streak; a one-off task shows none.
- [ ] Reach a 3-instance task streak: "+15 gold" milestone in Reward history; reopening the
  third completion reverses it.
- [ ] Return bonus: with no completions for 7+ days, the next completion shows the
  welcome-back banner and ×1.5 gold on the next 3 tasks (backend-tested only).
- [x] Reward history labels chest purchases and milestones.

### Chibi character art

- [x] Hero page draws the saved character full-body, layers aligned.
- [x] Customize appearance: every category shows thumbnails in context; tapping one
  updates the preview at once; Save is disabled until something changes.
- [x] Choosing a gown removes the top and bottom; saving persists (server + Hero page);
  XP, gold and attributes unchanged.
- [ ] A bodysuit (Dress 3 or 4) keeps the bottom.
- [ ] Hair color changes all hair layers together; "No hair" / "No beard" remove layers.
- [ ] Undo changes restores the saved look; Cancel leaves without saving.
- [ ] Equip Leather Boots (from a chest): the Hero page shows the brown boots; unequip
  restores the chosen shoes.
- [ ] Airplane mode, restart the app: the Hero page still draws the character.

### Equipment screen

- [x] Tiles show each item's own art (multipart pieces together), category icons for
  items without art, check badges on equipped items and locks on locked ones.
- [x] The character stays pinned beside "Equipped +2 WIS" while the grid scrolls.
- [x] Selecting a locked High Knight piece previews it ("Locked · found in Golden
  Chest", no Equip); "Preview High Knight" shows the whole set with "Change: -2 WIS".
- [x] Full screen shows the large character; Android back closes it and keeps the preview.
- [x] Filters: Locked narrows the grid; Reset filters restores it.
- [x] Equip Padded Tunic → 200, bonuses "+1 VIT, +2 WIS"; equip Mage's Coat back → 200.
- [ ] Small phone (e.g. 5" emulator) and airplane mode.

### Class outfits and guard sets

- [x] Existing character after migration 0010 (Ari, mage): the Hero page shows the mage
  cape, sash, trousers and boots aligned over the base top; XP 300 and gold 40 unchanged;
  the Mage's Coat waits in the inventory because the Padded Tunic keeps the chest slot.
- [x] Customize appearance: clothing tabs show the base clothes without the outfit and
  say why; Save stays disabled until something changes.
- [ ] Create a hero of each class: picking the class dresses the preview in its outfit
  at once; after creation the Hero page shows the same outfit.
- [ ] Inventory: Preview a locked High Knight piece (marked locked, Epic, "found in
  Golden Chest"): the preview shows it; no Equip button; Stop preview restores the look.
- [ ] Open chests until a guard piece drops: it appears as owned, Equip puts it on the
  Hero page, Unequip restores the base clothes underneath.
- [ ] Bodies: Athletic (fitted) and Muscular / numbered bodies (straight cut) wear the
  Monk or Mountain Guard top without misalignment.
- [ ] Airplane mode: the inventory preview and collection still render; Equip is
  unavailable.

### Accessibility
- [ ] **Untested:** turn on TalkBack and go through Today and a task form. Every control
      is read out by name, including the "busy" state while saving.

## Not testable by hand

- **Missed vs. overdue for recurring tasks:** this depends on the server's clock, so it is
  covered by the backend tests (`tests/test_occurrence_state.py`). Changing the emulator's
  date only moves the app's clock, not the server's.
- **Physical phone:** set `EXPO_PUBLIC_API_URL` in `mobile/.env` to the computer's network
  IP, add that IP to `DJANGO_ALLOWED_HOSTS` in `backend/.env`, and rebuild.
