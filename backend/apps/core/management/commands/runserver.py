"""`runserver` that listens on 127.0.0.1:8001 unless told otherwise.

Loopback only, as Django's own default: the Android emulator reaches the host's loopback
as 10.0.2.2, and a USB-connected phone through `adb reverse`, so the API never needs to
listen on the network (docs/development.md). Port 8001 leaves 8000 to the original RPG
project running beside this one.
"""

from django.contrib.staticfiles.management.commands.runserver import (
    Command as StaticfilesRunserverCommand,
)


class Command(StaticfilesRunserverCommand):
    default_port = "8001"
