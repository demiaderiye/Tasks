from datetime import timedelta

MAX_OPERATIONS_PER_SYNC = 100

# The cursor is taken before the feed is read and the next sync re-reads this much
# earlier. A row saved by a transaction that commits just after the read (its updated_at
# is stamped before commit) is therefore still picked up next time; clients upsert, so
# re-sent rows are harmless.
SYNC_CURSOR_OVERLAP = timedelta(seconds=60)

# Recurring occurrences older than this are not sent to devices; full history is
# available online via GET /tasks/{id}/history/. One-time occurrences are always sent.
SYNC_OCCURRENCE_LOOKBACK_DAYS = 30
