"""Business configuration for task scheduling and completion.

Kept separate from environment settings (config/settings.py): these are product rules
that change with design decisions, not with deployments. Future RPG rules (XP, gold,
level curves) belong in the progression app's own config module, not here.
"""

from datetime import timedelta

# How far ahead recurring occurrences are materialized. Large enough for offline use and
# upcoming-task views; small enough to keep the occurrence table bounded.
OCCURRENCE_WINDOW_DAYS = 30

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
