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
   .venv/Scripts/python manage.py runserver 0.0.0.0:8001
   ```
3. **Emulator:** start one from Android Studio → Device Manager.
4. **App** (in `mobile/`):
   - First time, or after adding a native module: `npm run android` (builds and installs
     the development build, about 5 minutes; on Windows see the CMake note in
     `docs/development.md`).
   - Afterwards: `npx expo start --dev-client`, then open Task App on the emulator.

**Tools for checking what the server did:**
- **API docs:** http://localhost:8001/api/v1/docs/ lets you call any endpoint by hand.
  Log in through `auth/login`, then click Authorize and paste the access token.
- **Django admin:** http://localhost:8001/admin/ shows the database rows. Create a login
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
- [ ] Complete today's new occurrence: Completion history gains exactly one entry.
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

### Streaks

Checked on the Android emulator on 2026-12-02 unless marked **Untested**.

- [x] A brand-new account completes a task and sees no characters, XP, gold or reward
      messages anywhere; the tabs are Today / All tasks / Streaks / Settings.
- [x] The daily card reads "0 perfect days" until every task due today is done, then
      "1 perfect day"; "Longest" never drops below the current value.
- [x] Complete today's occurrence of a daily task: its card on the Streaks tab shows
      "1 in a row"; tapping the card opens the task.
- [x] Reopen that occurrence offline, then reconnect: the change syncs by itself, the
      current streaks drop to 0 and "Longest 1" stays.
- [x] With no connection, pull to refresh on the Streaks tab shows the last fetched
      values with "Offline · showing streaks from …".
- [x] Sign out and register another account: no tasks or streaks from the previous
      account.

### Upcoming

Checked on the Android emulator on 2026-12-02 unless marked **Untested**.

- [x] The Upcoming tab opens on "Next 7 days": occurrences from tomorrow on, one section
      per date, higher priority first; today's and overdue tasks are not listed.
- [x] "Next 30 days" plus a category shows only that category's tasks; "Reset filters"
      appears only while a filter is active and keeps the chosen range.
- [x] Complete a future one-time task from its details: it leaves the default list and
      appears under "Completed early" as Done.
- [x] Tapping a row opens the task details.
- [x] In airplane mode the list still shows the synced occurrences.
- [ ] **Untested:** "Custom" range: the pickers allow only tomorrow through 30 days
      ahead, and an end before the start shows an explanation instead of a list.
- [ ] **Untested:** with no tasks in the range the screen says "Nothing coming up"; with
      filters that match nothing it says "Nothing matches" and suggests resetting them.

### Weekly completion rate

Checked on the Android emulator on 2026-12-02.

- [x] Today shows "N remaining" beside the done count, and a "Week of Mon, …" card with
      the percent, "X of Y scheduled tasks done" and one bar per weekday (days after
      today are outlined).
- [x] Complete a task offline: the card keeps the last fetched values and says "Changes
      waiting to sync are not counted yet."
- [x] Reconnect: after the automatic sync the card shows the new rate and the note goes.

### Accessibility
- [ ] **Untested:** turn on TalkBack and go through Today and a task form. Every control
      is read out by name, including the "busy" state while saving.

## Not testable by hand

- **Missed vs. overdue for recurring tasks:** this depends on the server's clock, so it is
  covered by the backend tests (`tests/test_occurrence_state.py`). Changing the emulator's
  date only moves the app's clock, not the server's.
- **Physical phone:** set `EXPO_PUBLIC_API_URL` in `mobile/.env` to the computer's network
  IP, add that IP to `DJANGO_ALLOWED_HOSTS` in `backend/.env`, and rebuild.
