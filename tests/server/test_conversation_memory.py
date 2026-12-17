import time

from ultron.server import conversation_memory as cm
from ultron.server import ultron_safety


def test_finished_session_becomes_summary(tmp_path, monkeypatch):
    monkeypatch.setattr(ultron_safety, "DB_PATH", tmp_path / "u.db")
    monkeypatch.setenv("ULTRON_CONVERSATION_MEMORY", "1")
    cm.record("I am porting a game to Roblox", "Sounds fun.")

    def chat(messages, tools):
        return {"content": "User is porting a game to Roblox."}

    cm.summarize_finished(chat)  # still the same session
    assert cm.context() == ""

    later = time.time() + cm.SESSION_GAP + 1
    monkeypatch.setattr(cm.time, "time", lambda: later)
    cm.summarize_finished(chat)
    assert "porting a game" in cm.context()
    assert cm.forget("Roblox") == 1
    assert cm.context() == ""


def test_switch_off(tmp_path, monkeypatch):
    monkeypatch.setattr(ultron_safety, "DB_PATH", tmp_path / "u.db")
    monkeypatch.setenv("ULTRON_CONVERSATION_MEMORY", "0")
    cm.record("hello", "hi")
    assert cm.context() == ""


def test_off_unless_switched_on(monkeypatch):
    monkeypatch.delenv("ULTRON_CONVERSATION_MEMORY", raising=False)
    assert not cm.enabled()
    monkeypatch.setenv("ULTRON_CONVERSATION_MEMORY", "1")
    assert cm.enabled()
