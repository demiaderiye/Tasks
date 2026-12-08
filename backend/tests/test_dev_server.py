"""The development server's defaults (docs/development.md, network exposure)."""

from django.contrib.staticfiles.management.commands.runserver import (
    Command as StaticfilesRunserverCommand,
)
from django.core.management import get_commands, load_command_class


def test_runserver_listens_on_loopback_port_8001_by_default() -> None:
    app = get_commands()["runserver"]
    command = load_command_class(app, "runserver")

    assert app == "apps.core"
    assert command.default_addr == "127.0.0.1"
    assert command.default_addr_ipv6 == "::1"
    assert command.default_port == "8001"
    # Still serves static files in development, like the command it replaces.
    assert isinstance(command, StaticfilesRunserverCommand)
