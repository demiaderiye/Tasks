"""Business configuration for task scheduling and completion.

Kept separate from environment settings (config/settings.py): these are product rules
that change with design decisions, not with deployments.
"""

from datetime import timedelta

# How far ahead devices receive (virtual) occurrences when they sync. Large enough for
# offline use and upcoming-task views; nothing is stored for these dates.
OCCURRENCE_WINDOW_DAYS = 30

# How far back the latest instance of a recurring task is looked for when deciding what
# is overdue. Bounds read-time expansion; an older pending recurring instance is history.
OVERDUE_LOOKBACK_DAYS = 90

# Color of a category created without one (clients normally send their own pick).
DEFAULT_CATEGORY_COLOR = "#6B7280"

TASK_DIFFICULTY_MIN = 1
TASK_DIFFICULTY_MAX = 5
TASK_DIFFICULTY_DEFAULT = 2

MAX_RECURRENCE_INTERVAL = 99

# Offline completions carry the device's timestamp. Accept a bounded amount of backdating
# so a phone that was offline for a few days can sync, without letting a client complete
# arbitrarily old occurrences.
MAX_COMPLETION_BACKDATE = timedelta(days=7)
# Tolerated device clock drift for completion timestamps that appear to be in the future.
COMPLETION_CLOCK_SKEW = timedelta(minutes=5)

# Per-task reminders. The server stores the settings; devices schedule the local
# notifications (they must work offline). A repeating reminder fires every N minutes until
# the occurrence is completed, the occurrence's day ends, or MAX_REMINDER_REPEATS extra
# reminders have fired, whichever comes first, so a forgotten task cannot nag all night.
REMINDER_REPEAT_INTERVAL_MIN_MINUTES = 5
REMINDER_REPEAT_INTERVAL_MAX_MINUTES = 240
MAX_REMINDER_REPEATS = 12

# How far back streaks are computed from virtual occurrences (bounds the work done on each
# completion and streak read). Streaks longer than this keep their recorded longest value;
# the current count caps here.
STREAK_LOOKBACK_DAYS = 366
