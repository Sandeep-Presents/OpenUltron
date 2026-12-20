"""Start Ultron.cmd's launcher: its checks, and how it reads the app starting up."""

from __future__ import annotations

import pytest

from ultron import first_run, launcher


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    monkeypatch.setattr(launcher, "say", lambda text="": None)
    monkeypatch.setattr(launcher.time, "sleep", lambda s: None)


def texts(checks):
    return [(c.ok, c.text) for c in checks]


def test_provider_without_its_key_warns():
    found = launcher.check_ai({"ULTRON_PROVIDER": "nvidia"})
    assert (False, "NVIDIA_API_KEY is empty: cloud answers will fail") in texts(found)


def test_provider_with_its_key_is_fine():
    found = launcher.check_ai({"ULTRON_PROVIDER": "nvidia", "NVIDIA_API_KEY": "k"})
    assert all(c.ok for c in found)


def test_unknown_provider_warns():
    assert not launcher.check_ai({"ULTRON_PROVIDER": "nope"})[0].ok


def test_no_provider_and_no_omniroute_means_local_only(monkeypatch):
    monkeypatch.setattr(first_run, "omniroute_installed", lambda: False)
    (check,) = launcher.check_ai({})
    assert not check.ok and "local model only" in check.text


@pytest.fixture
def ollama(monkeypatch):
    """Fake Ollamas: address -> model names; nothing answers anywhere else."""
    found: dict[str, list[str]] = {}
    monkeypatch.setattr(
        first_run,
        "ollama_models",
        lambda url=None: found.get(first_run.ollama_url(url)),
    )
    monkeypatch.delenv("OLLAMA_HOST", raising=False)
    return found


def test_missing_local_model_says_how_to_get_it(ollama):
    ollama["http://localhost:11434"] = ["other:latest"]
    checks = launcher.check_local({})
    assert texts(checks) == [
        (True, "Ollama at http://localhost:11434"),
        (False, "Local model qwen3.5:2b isn't in this Ollama"),
    ]
    assert checks[1].fix.endswith("ollama pull qwen3.5:2b")


def test_saved_ollama_and_models_are_checked(ollama):
    ollama["http://192.168.1.20:11434"] = ["coder:7b", "qwen3.5:2b"]
    keys = {
        "OLLAMA_HOST": "http://192.168.1.20:11434",
        "OMNIROUTE_LOCAL_FALLBACK": "coder:7b",
        "ULTRON_VISION_MODEL": "qwen3.5:2b",
    }
    assert texts(launcher.check_local(keys)) == [
        (True, "Ollama at http://192.168.1.20:11434"),
        (True, "Local model: coder:7b"),
        (True, "Screen-reading model: qwen3.5:2b"),
    ]


def test_missing_screen_reader_is_reported(ollama):
    ollama["http://localhost:11434"] = ["coder:7b"]
    keys = {"OMNIROUTE_LOCAL_FALLBACK": "coder:7b"}
    assert (False, "Screen-reading model qwen3.5:2b isn't in this Ollama") in texts(
        launcher.check_local(keys)
    )


def test_no_ollama_is_reported(ollama):
    (check,) = launcher.check_local({})
    assert not check.ok and "No Ollama at http://localhost:11434" in check.text


def test_ollamas_own_host_form_in_windows_is_flagged(ollama, monkeypatch):
    monkeypatch.setenv("OLLAMA_HOST", "0.0.0.0")
    ollama["http://localhost:11434"] = ["qwen3.5:2b"]
    first = launcher.check_local({})[0]
    assert not first.ok and "'0.0.0.0'" in first.text
    assert "http://localhost:11434" in first.fix


class Proc:
    def __init__(self, code=None):
        self.returncode = code

    def poll(self):
        return self.returncode


def line(level, msg):
    return f"2026-12-20 20:00:00,000 {level} ultron.desktop: {msg}\n"


def test_follow_succeeds_once_the_server_and_mic_are_up(tmp_path, monkeypatch):
    log = tmp_path / "desktop.log"
    log.write_text(line("INFO", "Starting Ultron server") + line("INFO", "Ears ready"))
    monkeypatch.setattr(launcher, "server_up", lambda port=8000: True)
    assert launcher.follow(Proc(), log, 0) is True


def test_follow_fails_on_the_apps_error(tmp_path, monkeypatch):
    log = tmp_path / "desktop.log"
    log.write_text(
        line("ERROR", "Ultron isn't running: The Ultron server didn't start")
    )
    monkeypatch.setattr(launcher, "server_up", lambda port=8000: False)
    assert launcher.follow(Proc(), log, 0) is False


def test_follow_fails_when_the_app_exits(tmp_path, monkeypatch):
    log = tmp_path / "desktop.log"
    log.write_text("")
    monkeypatch.setattr(launcher, "server_up", lambda port=8000: False)
    assert launcher.follow(Proc(code=1), log, 0) is False


def test_follow_reads_only_new_whole_lines(tmp_path):
    log = tmp_path / "desktop.log"
    log.write_bytes(b"old line\nnew line\npartial")
    lines, offset = launcher.new_lines(log, len(b"old line\n"))
    assert lines == ["new line"]
    assert offset == len(b"old line\nnew line\n")
