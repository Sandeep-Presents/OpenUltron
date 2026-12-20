"""The desktop app starts even when a service can't: it says why instead of hanging."""

from __future__ import annotations

import logging

import pytest

ultron_desktop = pytest.importorskip("ultron.ultron_desktop")


class FakeProc:
    def __init__(self, cmd, exit_code=None):
        self.cmd, self.pid, self.returncode = cmd, 1, exit_code

    def poll(self):
        return self.returncode


@pytest.fixture
def services(monkeypatch, tmp_path):
    """Fake ports and processes: a started server's port opens unless told not to."""
    state = {"spawned": [], "server_exit": None, "server_opens": True, "omni_up": False}

    def popen(cmd, **kw):
        if state.get("fail") and state["fail"] in " ".join(cmd):
            raise FileNotFoundError(2, "The system cannot find the file specified")
        is_server = "serve" in cmd
        proc = FakeProc(cmd, state["server_exit"] if is_server else None)
        state["spawned"].append(cmd)
        return proc

    def port_open(port):
        if port == 20128:  # OmniRoute: up once launched, or already running
            return state["omni_up"] or any("--no-open" in c for c in state["spawned"])
        server_started = any("serve" in c for c in state["spawned"])
        return port == 8000 and server_started and state["server_opens"]

    monkeypatch.setattr(ultron_desktop, "HOME_DIR", tmp_path)
    monkeypatch.setattr(ultron_desktop.subprocess, "Popen", popen)
    monkeypatch.setattr(ultron_desktop, "_port_open", port_open)
    monkeypatch.setattr(ultron_desktop, "_is_hud", lambda port: False)
    monkeypatch.setattr(ultron_desktop, "_pick_port", lambda first, ours, env: first)
    monkeypatch.setattr(ultron_desktop.time, "sleep", lambda s: None)
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: True)
    monkeypatch.setattr(ultron_desktop, "_CHILDREN", [])
    return state


def _spawned(state, word):
    return [c for c in state["spawned"] if any(word in part for part in c)]


def test_missing_omniroute_is_a_warning_not_a_crash(services, monkeypatch, caplog):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: None)
    with caplog.at_level(logging.WARNING, logger="ultron.desktop"):
        problems = ultron_desktop.ensure_services()
    assert problems == ["No cloud brain set up: answering from the local model"]
    assert "OmniRoute isn't installed" in caplog.text
    assert not _spawned(services, "omniroute")
    assert _spawned(services, "serve") and _spawned(services, "gui")


def test_installed_omniroute_is_started(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: "omniroute.cmd")
    assert ultron_desktop.ensure_services() == []
    assert services["spawned"][0] == ["omniroute.cmd", "--no-open"]


def test_running_omniroute_is_not_started_again(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: "omniroute.cmd")
    services["omni_up"] = True
    assert ultron_desktop.ensure_services() == []
    assert not _spawned(services, "omniroute")


def test_omniroute_that_wont_launch_is_skipped(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_omniroute_cmd", lambda: "omniroute.cmd")
    services["fail"] = "omniroute"
    problems = ultron_desktop.ensure_services()
    assert problems == ["OmniRoute didn't start: answering from the local model"]
    assert _spawned(services, "serve")  # the rest still starts


def test_server_that_wont_launch_is_reported(services, monkeypatch, caplog):
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    services["fail"] = "ultron.cli"
    with caplog.at_level(logging.ERROR, logger="ultron.desktop"):
        problems = ultron_desktop.ensure_services()
    assert problems == ["The Ultron server didn't start"]
    assert "Could not start the Ultron server" in caplog.text


def test_server_that_exits_is_reported_at_once(services, monkeypatch):
    monkeypatch.setattr(ultron_desktop, "_uses_local_omniroute", lambda: False)
    services.update(server_exit=1, server_opens=False)
    problems = ultron_desktop.ensure_services()
    assert problems == ["The Ultron server stopped while starting"]


def test_every_state_has_a_colour_tip_and_orb_look():
    app = ultron_desktop.UltronApp
    assert set(app.COLORS) == set(app.TIPS) == set(ultron_desktop.Widget.ALPHA)
