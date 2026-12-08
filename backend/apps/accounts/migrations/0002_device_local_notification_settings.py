# Notification delivery preferences move to each device (owner decision, 2026-12-03):
# a server-wide switch silenced every device at once, and daily_reminder_time was never
# used. Task reminder rules stay account data (tasks.TaskReminder). Reversing restores the
# columns with their defaults (notifications on, no daily time).

from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0001_initial"),
    ]

    operations = [
        migrations.RemoveField(
            model_name="usersettings",
            name="daily_reminder_time",
        ),
        migrations.RemoveField(
            model_name="usersettings",
            name="notifications_enabled",
        ),
    ]
