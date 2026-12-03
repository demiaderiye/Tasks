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

### Notifications and task reminders

Checked on the Android emulator (Android 16, API 36, development build, local API) on
2026-12-03 unless marked **Untested**. Pending alarms were read with
`adb shell dumpsys alarm` and delivered notifications with `dumpsys notification`.

Permission
- [x] No prompt at launch or sign-in. Settings → Notifications reads "Not asked yet".
- [x] Saving a new task with reminders shows the system prompt once (the form said "This
      device will ask to allow notifications when you save"); Allow schedules them.
- [x] Revoked in system settings, then back in the app: everything pending is cancelled,
      Settings reads "Not allowed" with Allow notifications. Granted again: all restored.
- [x] Denied with "don't ask again" (`user-fixed`): Allow notifications reports
      "Blocked in system settings"; Open system settings opens the app's system page.

Rules and scheduling
- [x] The Reminders section: presets (At time, 5/15/30 min, 1/2 h, 1 day, Custom), "15
      minutes before" and "At the due time" listed in server order with Edit/Remove; a
      duplicate shows "This reminder is already set."; the rules synced to the server.
- [x] Exactly one alarm per open occurrence and rule; a daily untimed task with an 18:00
      rule fills the 14-day horizon (Dec 3–16) and no further.
- [x] A rule added from another device (API) arrives with the next sync and is scheduled.
- [x] Changing the daily planning time replaces its alarm (no duplicate).
- [x] Task reminders off on this device: only the daily notification stays; on again:
      every reminder is back.

Delivery (all alarms are inexact; see the timing note below)
- [x] App in the background: "Call the dentist" / "Due today at 12:40" with Complete and
      Snooze 10 min; no description.
- [x] App process killed (not force-stopped): the daily planning notification arrived;
      tapping it cold-started the app into Today. The next day's alarm was re-armed.
- [x] App in the foreground: the reminder was posted.
- [x] Tapping a reminder opens its task.
- [x] Snooze 10 min: the notification is dismissed, a `task-snooze` alarm is set 10
      minutes out, and it is delivered again.
- [x] Complete while offline: the occurrence shows Done, the notification is dismissed,
      the task opens; after reconnecting the server has the completion
      (`source: offline_sync`, completed at the tap time).
- [x] Reboot: all 15 alarms were re-armed by the boot receiver without opening the app
      (about a minute after boot).
- [x] Force stop: Android removes all alarms (platform rule); opening the app restores
      them.
- [x] Sign out: all 28 pending alarms cancelled and the delivered reminder dismissed;
      signing back in re-plans them from synced data.
- [x] Send test notification posts on the Task reminders channel.

Timing (observed): without the exact-alarm permission Android gives each alarm a delivery
window of 75% of its lead time, capped at one hour, and delivered at the end of that
window in 3 of 4 cases (12:25 → 12:29:16, a 1 m 49 s window → +1 m 49 s, a 1 m 3 s window
→ +1 m 3 s); two alarms batched together arrived 2.5 minutes after the earlier one. Since
reminders are scheduled up to 14 days ahead, most carry the full one-hour window.

- [ ] **Untested:** a physical device (Doze, OEM battery savers), the lock screen with a
      screen lock set (content shows, actions require unlocking), TalkBack on the
      Reminders sheet, a time zone or DST change on the device, iOS.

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

Checked on the Android emulator on 2026-12-02, and again after the Phase 2.1 changes on
2026-12-03, unless marked **Untested**.

- [x] The Upcoming tab opens on "Next 7 days": occurrences from tomorrow on, one section
      per date, higher priority first within a date (Urgent, High, Medium, Low); today's
      and overdue tasks are not listed.
- [x] The controls are one row: the range button (preset name and dates) and "Filters".
      The range button opens a "Date range" sheet; Tomorrow, Next 7 days and Next 30 days
      apply and close it, Custom keeps it open with From and To fields.
- [x] Custom range: the pickers allow only tomorrow through 30 days ahead (on 2026-12-03:
      Dec 4 to Jan 2; earlier and later days are disabled).
- [x] Filters opens a sheet with Priority, Category, Type and Status. Choosing one
      filters the list at once, the button shows the count ("Filters, 1 active" to
      TalkBack), and "Reset filters" appears only while a filter is active and keeps the
      chosen range.
- [x] The Android back button closes either sheet and stays on Upcoming.
- [x] All tasks uses the same Filters button and sheet (Priority, Category, Status); the
      search field stays on the screen.
- [x] Complete a future one-time task from its details: it leaves the default list and
      appears under "Completed early" as Done.
- [x] Tapping a row opens the task details.
- [x] In airplane mode the list still shows the synced occurrences, and changing the range
      and filters works.
- [ ] **Untested:** an end before the start shows an explanation instead of a list.
- [ ] **Untested:** with no tasks in the range the screen says "Nothing coming up"; with
      filters that match nothing it says "Nothing matches" and suggests resetting them.

### Weekly completion rate

Checked on the Android emulator on 2026-12-02 and 2026-12-03.

- [x] Today shows "N remaining" beside the done count, and a "Week of Mon, …" card with
      the percent, "X of Y scheduled tasks done" and one bar per weekday.
- [x] Each kind of day looks different without relying on color: all done is a full bar
      with a check mark, some done a partly filled bar, none done an empty outlined bar,
      nothing scheduled a dash, and days after today a dashed outline. TalkBack reads each
      day in full (e.g. "Wednesday: 1 of 2 done", "Tuesday: nothing scheduled").
- [x] Complete a task offline: the card keeps the last fetched values and says "Changes
      waiting to sync are not counted yet."
- [x] Reconnect: after the automatic sync the card shows the new rate and the note goes.

### Appearance

Checked on the Android emulator (Android 16) on 2026-12-03.

- [x] Settings → Appearance offers System, Light and Dark; System is selected on a new
      install.
- [x] Dark applies at once to the screens, tab bar, headers, status bar icons, the sheets
      and the native date picker.
- [x] Force-stop and reopen the app: the chosen theme is used from the first screen.
- [x] With System chosen, switching the device to dark mode while the app is open changes
      the app; with Light chosen, a dark device keeps the app light.
- [ ] **Untested:** a confirmation dialog (e.g. deleting a category) in dark mode.
- Known: the splash screen is always light.

### Accessibility

Checked on the Android emulator on 2026-12-03 unless marked **Untested**.

- [x] Font size 1.3× and 2.0× (Settings → Display → Font size): Today, the weekly card,
      Upcoming and the filter sheet stay readable; at 2.0× the range button wraps onto
      more lines and the tab labels are shortened with "…".
- [x] Changing the font size while the app is open shows no sync error (Android restarts
      the screen; before 2026-12-03 this showed "Something went wrong").
- [x] With TalkBack on: switching tabs moves focus to the screen title, opening a task
      moves it to the back button, and opening the Filters sheet moves it into the sheet.
- [ ] **Untested:** with TalkBack, swipe through Today, Upcoming, both sheets and a task
      form: every control is read out by name (including the "busy" state while saving),
      focus never reaches the screen behind an open sheet, and the dimmed area behind
      a sheet is not announced.

## Not testable by hand

- **Missed vs. overdue for recurring tasks:** this depends on the server's clock, so it is
  covered by the backend tests (`tests/test_occurrence_state.py`). Changing the emulator's
  date only moves the app's clock, not the server's.
- **Physical phone:** set `EXPO_PUBLIC_API_URL` in `mobile/.env` to the computer's network
  IP, add that IP to `DJANGO_ALLOWED_HOSTS` in `backend/.env`, and rebuild.
