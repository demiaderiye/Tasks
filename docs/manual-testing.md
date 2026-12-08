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
   .venv/Scripts/python manage.py runserver
   ```
   It listens on `127.0.0.1:8001`; the emulator reaches it as `10.0.2.2:8001`.
3. **Emulator:** start one from Android Studio → Device Manager.
4. **App** (in `mobile/`):
   - First time, or after adding a native module: `npm run android` (builds and installs
     the development build, about 5 minutes; on Windows see the CMake note in
     `docs/development.md`).
   - Afterwards: `npx expo start --dev-client --port 8081`, then open Task App on the
     emulator. Run one Metro only (docs/development.md, "Which Metro serves the app").

### Physical Android phone

The phone reaches the PC over USB with `adb reverse`: its `localhost:8081` (Metro) and
`localhost:8001` (API) are forwarded to the PC's loopback, so the API and database need
not listen on the network at all. Never forward these ports on a router or expose them
through a tunnel service.

1. Enable USB debugging on the phone (Settings → About phone → tap Build number 7 times;
   Developer options → USB debugging), connect it, accept the prompt, and check that
   `adb devices` lists it as `device`.
2. **API** (in `backend/`): `.venv/Scripts/python manage.py runserver` (loopback only,
   `127.0.0.1:8001`; the same server the emulator uses). `localhost` is in
   `DJANGO_ALLOWED_HOSTS`.
3. **Forward the ports:** `adb -d reverse tcp:8081 tcp:8081` and
   `adb -d reverse tcp:8001 tcp:8001` (`-d` = the USB device, when an emulator also runs).
   Repeat after reconnecting the cable or restarting adb.
4. **Metro for the phone** (in `mobile/`, PowerShell). Stop any other Metro on 8081 first
   (`Get-NetTCPConnection -LocalPort 8081 -State Listen`), because the phone loads
   whatever answers there:
   ```
   $env:EXPO_PUBLIC_API_URL = "http://localhost:8001/api/v1"
   npx expo start --dev-client --port 8081 --clear
   ```
   The environment value overrides `mobile/.env` (which targets the emulator's
   `10.0.2.2`); `--clear` makes Metro rebuild the bundle with it.
5. **Install or update** (from the repo root). The development APK is
   `mobile/android/app/build/outputs/apk/debug/app-debug.apk` (all four ABIs), package
   `com.taskapp.app`, signed with this PC's debug key (certificate SHA-256
   `FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C`).
   - Rebuild it if needed: `cd mobile/android; ./gradlew assembleDebug` (keep
     `android/local.properties`, see docs/development.md).
   - Update in place, keeping the app's data: `adb -d install -r <path to the APK>`.
   - If that fails with `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, the installed copy was
     signed with another key. **Stop:** installing this build would need an uninstall,
     which erases the app's local data, including changes not yet synced.
6. Open Task App on the phone. A red "Unable to load script" screen means it can't reach
   Metro: check step 3. Sign in; the API terminal should log the requests.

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

Precise timing and reminder coverage (Phase 3 closeout, 2026-12-03, same emulator,
rebuilt APK with `SCHEDULE_EXACT_ALARM`). Alarm types from `dumpsys alarm`; delivery
times from `logcat -b events` (`notification_enqueue`), against the emulator's clock.
- [x] Settings → Notifications on Android 16 starts with "Precise reminder timing: Off"
      (denied by default); no prompt at launch. Allow precise timing opened the system
      "Alarms & reminders" page for Task App; after turning it on and going back: "On.
      Reminders arrive at the time you set." and every pending reminder was rescheduled
      exact.
- [x] "Scheduled reminders" showed the pending count and last time ("3 task reminders
      scheduled; the last one is on Thu, Dec 3 at 14:35").
- [x] Approximate alarms: `RTC_WAKEUP`, `flags=0x20`, a window of about 75% of the lead
      time (a daily one: capped at 1 h). Exact alarms: `RTC_WAKEUP`, `window=0`,
      `exactAllowReason=permission`, `flags=0x5` (`setExactAndAllowWhileIdle`), for task
      reminders, snoozes and the daily planning notification alike.
- [x] Revoking "Alarms & reminders" in system settings stopped the app (`am_kill:
      schedule_exact_alarm revoked`) and cancelled all its alarms, while Expo's stored
      list still held them; a reminder due meanwhile did not fire. Opening the app re-armed
      them as approximate before any JavaScript ran (Android 15+ sends `BOOT_COMPLETED`
      to an app leaving the stopped state, and Expo re-arms on it), dropping the one whose
      time had passed. Granting again from the app rescheduled them exact at once; the
      grant does not stop the app.
- [x] Reboot (app not opened afterwards): Expo's boot receiver re-armed a reminder and a
      snooze as exact about 40 s after boot; both arrived on time. A reminder that came
      due while the emulator was off was not delivered after boot (Expo drops one-time
      triggers in the past).
- [x] Reopening with an access token expired 80 minutes earlier: the profile, streaks,
      weekly-rate and sync requests all got 401, one token refresh followed, all four were
      retried and succeeded; no "Something went wrong" notice.

| Precision | App state | Requested | Delivered | Late by |
|---|---|---|---|---|
| Approximate | Foreground | 14:33, 14:34, 14:35 | 14:38:13.4 / 13.5 / 14.0 (batched) | 5 m 13 s / 4 m 13 s / 3 m 14 s |
| Approximate | Process killed, airplane mode, screen off, unplugged, forced deep Doze | 17:06, 17:07 | 17:11:05.63 / 05.65 (batched) | 5 m 6 s / 4 m 6 s |
| Exact | Foreground | 14:45 | 14:45:00.78 | 0.8 s |
| Exact | Background | 14:46 | 14:46:00.32 | 0.3 s |
| Exact | Process killed (`am kill`, as when removed from Recents) | 14:47 | 14:47:07.06 | 7.1 s (cold start of the app) |
| Exact | Background, airplane mode | 14:48 | 14:48:00.44 | 0.4 s |
| Exact | Background, screen off, three at once | 16:08 ×3 | 16:08:00.16–.18 | 0.2 s |
| Exact | Screen off | 16:09 | 16:09:00.13 | 0.1 s |
| Exact | Screen off, unplugged, forced deep Doze | 16:12 | 16:12:00.10 | 0.1 s |
| Exact | Snooze (tapped 16:13:18.99) | 16:23:18.99 | 16:23:19.22, after a reboot | 0.2 s |
| Exact | After reboot, app not opened | 16:20 | 16:20:00.77 | 0.8 s |
| Exact | After revoke, reopen and re-grant | 16:56 | 16:56:00.37 | 0.4 s |
| Exact | Daily planning, background | 16:58 | 16:58:00.26 | 0.3 s (re-armed exact for the next day) |

These are emulator figures; Android doesn't promise second-level delivery, and phones
with vendor battery managers may differ (physical-phone checklist below).
Not measured on the emulator: a screen lock with a PIN (the emulator has none set).

Pending-notification capacity (Phase 3 approval, 2026-12-08, same emulator and APK, a
temporary account with 20 daily tasks × 2 reminders, i.e. 560 in the 14-day horizon;
daily planning on). Repeat it with `adb shell dumpsys alarm`, counting
`Alarm{… com.taskapp.app}` entries.
- [x] `dumpsys alarm` reports `max_alarms_per_uid=500`. After signing in: 200 alarms
      for the app at 200 distinct times (199 task reminders, earliest first from the next
      one, plus daily planning), the last on the fifth day. Settings → Scheduled
      reminders: "199 task reminders scheduled; the last one is on Sun, Dec 13 at 13:45."
      with "This device keeps at most 200 notifications, so reminders after Sun, Dec 13
      at 13:45 are not scheduled yet."
- [x] Force-stop (0 alarms), then open: all 200 re-armed about 7 s after launch, the
      first appearing at 4.5 s (development build, bundle from Metro). Returning to the
      foreground left the same 200 times, no duplicates; no scheduling errors in logcat.
- [x] Granting "Alarms & reminders" rescheduled all 200 as exact (`window=0`); revoking
      it stopped the app and cancelled them, and reopening re-armed 200 approximate ones.
- [x] Airplane mode: completing a task showed "Offline. 1 change(s) will sync when you
      reconnect."; reconnecting synced it (one completion, one sync operation on the
      server).
- [x] Reopening after the 15-minute access token expired: one 401, one refresh, the
      sync retried and succeeded, then streaks and the weekly rate; no notice.
- [x] API on `127.0.0.1:8001` only: the emulator reached it as `10.0.2.2:8001`, and as
      `localhost:8001` through `adb reverse tcp:8001 tcp:8001` (the phone setup).

- [ ] **Untested:** a physical device (OEM battery savers), the lock screen with a
      screen lock set (content shows, actions require unlocking), TalkBack on the
      Reminders sheet and the precise timing section, a time zone or DST change on the
      device, iOS.

### Reminders on a physical phone

**None of these has been performed yet** (2026-12-03). Setup: "Physical Android phone"
above. Note the phone model, Android version and, for each delivery, the requested
time and the time it arrived (the notification shade shows minutes; for seconds run
`adb -d logcat -b events -v time -s notification_enqueue` while testing).

1. [ ] **Install or update:** step 5 of the setup; the app opens signed in, with its tasks
   and any unsynced changes still there.
2. [ ] **Backend:** Settings → Profile shows your account; creating a task makes the API
   terminal log `POST /api/v1/sync/`.
3. [ ] **Notification permission:** add a task with a reminder and save: Android asks
   once; Allow. Settings → Notifications reads "Permission: Allowed".
4. [ ] **Precise alarm access:** Settings → Notifications → "Precise reminder timing"
   reads "Off…" (Android 14+ default). Allow precise timing opens the "Alarms &
   reminders" page for Task App; turn it on and go back: it reads "On. Reminders arrive
   at the time you set." Declining instead leaves it Off with "Precise timing is still
   off…", and the app doesn't ask again by itself.
5. [ ] **Schedule a reminder:** a task due today about 5 minutes ahead with "At the due
   time". "Scheduled reminders" counts it and names its time. It arrives on the minute
   with precise timing on, or within about 75% of the lead time (at most an hour) late
   with it off.
6. [ ] **Screen locked** (with a PIN or pattern set): schedule one 3 minutes ahead and lock
   the phone. The lock screen shows the task title and "Due today at HH:MM", never the
   description; Complete and Snooze ask to unlock first (both open the app).
7. [ ] **Background:** press Home, wait for a reminder; then remove the app from Recents
   and wait for another. Both arrive.
8. [ ] **Offline:** airplane mode on, wait for a reminder: it arrives. Tap Complete: the
   occurrence shows Done. Airplane mode off: the completion syncs (the server's
   completion has `source: offline_sync`).
9. [ ] **Snooze:** tap Snooze 10 min: the app opens, the notification goes away and comes
   back 10 minutes later (on the minute with precise timing).
10. [ ] **Complete:** tap Complete: the app opens, the occurrence is Done, the
    notification is dismissed and the task's later reminders for that occurrence are
    cancelled.
11. [ ] **Battery saver and Doze:** turn on Battery Saver, schedule a reminder 10 minutes
    ahead, lock the phone and leave it unplugged and still. Record the delay with precise
    timing on and off. Note the app's battery setting (Settings → Apps → Task App →
    Battery: Optimized / Unrestricted) and any vendor battery manager.
12. [ ] **Permission revocation:**
    - Alarms & reminders off (system settings): Android stops the app. Reminders
      scheduled meanwhile don't fire until the app is opened; on opening, Precise
      reminder timing reads Off and reminders are rescheduled approximately. Turn it on
      again: On, rescheduled exactly.
    - Notifications off (system settings): back in the app, "Not allowed", and the
      "Scheduled reminders" summary is gone. On again: everything is scheduled again.
13. [ ] **Reboot:** schedule reminders 5 and 15 minutes ahead, restart the phone and unlock
    it without opening the app. Both arrive (re-armed by the boot receiver).
14. [ ] **Device time zone change:** Settings → System → Date & time → turn off automatic
    time zone, pick another zone, reopen the app. Task reminders keep the task's zone
    (a 09:00 Chicago task still fires at 09:00 Chicago time, a different time on the
    phone's clock); daily planning and review follow the phone's clock. Restore the
    automatic zone afterwards.
15. [ ] **TalkBack on reminder controls:** with TalkBack on, swipe through the task form's
    Reminders section (presets, Custom, each rule's Edit and Remove) and Settings →
    Notifications (switches, "Scheduled reminders", "Precise reminder timing" and its
    button). Each element is announced with a name and role; nothing is skipped.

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
