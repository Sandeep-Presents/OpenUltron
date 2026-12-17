"""Managed agents must not auto-approve tools that need a confirmation."""

from pathlib import Path

import ultron.server.agent_manager_routes as routes


def test_no_executor_auto_approves_confirmation_tools():
    src = Path(routes.__file__).read_text(encoding="utf-8")
    assert "confirm_callback=lambda" not in src
    assert "interactive=True" not in src
