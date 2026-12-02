"""The mobile app's generated definitions stay in step with the backend's."""

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from apps.core import client_definitions
from apps.core.client_definitions import render_client_definitions


def test_generated_client_definitions_are_current():
    """Fails when a backend limit or identifier changed without regenerating the app file."""
    call_command("export_client_definitions", "--check")


def test_rendering_uses_the_backend_values():
    rendered = render_client_definitions()

    assert "export const TASK_DIFFICULTY_MAX = 5;" in rendered
    assert "export const FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;" in rendered
    assert "export const PRIORITIES = [1, 2, 3, 4] as const;" in rendered


def test_long_lists_wrap_like_prettier():
    # No current list is long enough; a future one must still pass the app's format check.
    words = [f"identifier_{n}" for n in range(8)]
    long_list = client_definitions._Constant("LONG", words, "a test")

    assert client_definitions._render(long_list).endswith("  'identifier_7',\n] as const;")


def test_check_reports_a_stale_file(tmp_path, monkeypatch):
    stale = tmp_path / "generatedDefinitions.ts"
    stale.write_text("// old\n", encoding="utf-8")
    monkeypatch.setattr(client_definitions, "CLIENT_DEFINITIONS_PATH", stale)
    monkeypatch.setattr(
        "apps.core.management.commands.export_client_definitions.CLIENT_DEFINITIONS_PATH", stale
    )

    with pytest.raises(CommandError, match="out of date"):
        call_command("export_client_definitions", "--check")

    call_command("export_client_definitions")
    assert stale.read_text(encoding="utf-8") == render_client_definitions()
