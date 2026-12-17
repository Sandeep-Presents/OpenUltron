"""Desktop control picks the window the user meant, never just the one in front."""

from __future__ import annotations

import sys
from types import SimpleNamespace

import pytest

pytestmark = pytest.mark.skipif(sys.platform != "win32", reason="Windows UI only")


@pytest.fixture
def dc():
    pytest.importorskip("uiautomation")
    import ultron.server as pkg

    key = "ultron.server.desktop_control"
    had = key in sys.modules
    from ultron.server import desktop_control

    yield desktop_control
    if not had:  # other tests swap in a fake module; don't leave ours attached
        sys.modules.pop(key, None)
        if hasattr(pkg, "desktop_control"):
            delattr(pkg, "desktop_control")


def _fake_win(name="OMEN Gaming Hub", hwnd=111):
    return SimpleNamespace(Name=name, NativeWindowHandle=hwnd)


def test_close_without_a_window_name_is_refused(dc, monkeypatch):
    monkeypatch.setattr(dc, "_window", lambda app: _fake_win())
    monkeypatch.setattr(
        dc, "execute", lambda *a, **k: pytest.fail("must not click anything")
    )
    out = dc.run("desktop_click", {"name": "Fermer", "app": ""}, "")
    assert "desktop_windows" in out and "OMEN Gaming Hub" in out


def test_click_keeps_the_window_it_found(dc, monkeypatch):
    monkeypatch.setattr(dc, "_window", lambda app: _fake_win("Sécurité Windows", 222))
    monkeypatch.setattr(
        dc, "_find", lambda win, name: dc._El("Annuler", "Button", 10, 20, False)
    )
    sent = {}
    monkeypatch.setattr(dc, "execute", lambda action, args: sent.update(args) or "ok")
    assert (
        dc.run("desktop_click", {"name": "Annuler", "app": "Sécurité Windows"}, "")
        == "ok"
    )
    assert sent["hwnd"] == 222


def test_execute_clicks_in_the_given_window_not_the_front_one(dc, monkeypatch):
    import uiautomation as auto

    clicks = []
    monkeypatch.setattr(dc, "_user32", SimpleNamespace(IsWindow=lambda h: h == 222))
    monkeypatch.setattr(
        auto, "ControlFromHandle", lambda h: _fake_win("Sécurité Windows", h)
    )
    monkeypatch.setattr(
        dc, "_window", lambda app: pytest.fail("must not look for the front window")
    )
    monkeypatch.setattr(
        dc, "_find", lambda win, name: dc._El("Annuler", "Button", 10, 20, False)
    )
    monkeypatch.setattr(dc, "focus", lambda hwnd: True)
    monkeypatch.setattr(dc, "click_at", lambda x, y, **k: clicks.append((x, y)))
    out = dc.execute("click", {"name": "Annuler", "app": "", "hwnd": 222})
    assert clicks == [(10, 20)] and "Sécurité Windows" in out
    assert (
        dc.execute("click", {"name": "Annuler", "hwnd": 333}) == "That window is gone."
    )


@pytest.mark.parametrize(
    "app", ["Sécurité Windows", "identifiants", "Windows Security"]
)
def test_credentials_prompt_aliases(dc, monkeypatch, app):
    seen = []
    monkeypatch.setattr(dc, "_find_hwnd", lambda want, alias: seen.append(alias))
    dc._window(app)
    assert seen == ["credentialuibroker"]


def test_windows_list_is_plain_data(dc):
    wins = dc._windows()
    assert isinstance(wins, list)
    assert all(set(x) == {"title", "app"} for x in wins)


def test_close_window_needs_a_name_and_a_yes(dc, monkeypatch):
    monkeypatch.setattr(dc, "_window", lambda app: _fake_win("Sécurité Windows", 222))
    assert "desktop_windows" in dc.run("desktop_close_window", {"app": ""}, "")
    out = dc.run("desktop_close_window", {"app": "Sécurité Windows"}, "")
    assert out["action"] == "close" and out["args"]["hwnd"] == 222


def test_close_window_posts_wm_close_to_that_window(dc, monkeypatch):
    import uiautomation as auto

    open_windows = {222}
    posted = []

    def post(h, msg, wp, lp):
        posted.append((h, msg))
        open_windows.discard(h)

    monkeypatch.setattr(
        dc,
        "_user32",
        SimpleNamespace(IsWindow=lambda h: h in open_windows, PostMessageW=post),
    )
    monkeypatch.setattr(
        auto, "ControlFromHandle", lambda h: _fake_win("Sécurité Windows", h)
    )
    out = dc.execute("close", {"app": "Sécurité Windows", "hwnd": 222})
    assert posted == [(222, 0x0010)] and out == "Closed “Sécurité Windows”."


def test_windows_security_prompt_closes_with_sc_close(dc, monkeypatch):
    import uiautomation as auto

    open_windows = {222}
    posted = []

    def post(h, msg, wp, lp):
        posted.append((msg, wp))
        if (msg, wp) == (0x0112, 0xF060):  # only the system-menu Close works
            open_windows.discard(h)

    monkeypatch.setattr(
        dc,
        "_user32",
        SimpleNamespace(IsWindow=lambda h: h in open_windows, PostMessageW=post),
    )
    monkeypatch.setattr(dc, "time", SimpleNamespace(sleep=lambda s: None))
    monkeypatch.setattr(dc, "click_at", lambda *a, **k: pytest.fail("no clicks"))
    monkeypatch.setattr(dc, "type_text", lambda *a: pytest.fail("never type a PIN"))
    monkeypatch.setattr(
        auto, "ControlFromHandle", lambda h: _fake_win("Sécurité Windows", h)
    )
    out = dc.execute("close", {"app": "Sécurité Windows", "hwnd": 222})
    assert posted == [(0x0010, 0), (0x0112, 0xF060)]
    assert out == "Closed “Sécurité Windows”."


def test_windows_security_prompt_that_stays_is_left_to_the_user(dc, monkeypatch):
    import uiautomation as auto

    monkeypatch.setattr(
        dc,
        "_user32",
        SimpleNamespace(IsWindow=lambda h: True, PostMessageW=lambda *a: 1),
    )
    monkeypatch.setattr(dc, "_gone", lambda h, wait_s=2.0: False)
    monkeypatch.setattr(dc, "_exe", lambda h: "credentialuibroker")
    monkeypatch.setattr(dc, "type_text", lambda *a: pytest.fail("never type a PIN"))
    monkeypatch.setattr(
        auto, "ControlFromHandle", lambda h: _fake_win("Sécurité Windows", h)
    )
    out = dc.execute("close", {"app": "Sécurité Windows", "hwnd": 222})
    assert "click Cancel or enter their PIN themselves" in out


def test_the_app_itself_beats_a_title_that_contains_its_name(dc, monkeypatch):
    """'edge' must close Edge, not a Notepad titled 'Pledge.txt' above it."""
    # z-order: the Notepad first, then Edge; neither is in front.
    wins = {1: ("Pledge.txt - Bloc-notes", 10), 2: ("Nouvel onglet - Edge", 20)}
    exes = {10: "notepad.exe", 20: "msedge.exe"}

    class User32:
        def GetForegroundWindow(self):
            return 99

        def GetWindowTextLengthW(self, h):
            return len(wins[h][0])

        def IsWindowVisible(self, h):
            return True

        def GetWindowTextW(self, h, buf, n):
            buf.value = wins[h][0]

        def GetWindowThreadProcessId(self, h, ref):
            ref._obj.value = wins[h][1]

        def EnumWindows(self, cb, _lp):
            for h in wins:
                cb(h, 0)

    monkeypatch.setattr(dc, "_user32", User32())
    monkeypatch.setattr(
        dc.psutil, "Process", lambda pid: SimpleNamespace(name=lambda: exes[pid])
    )
    monkeypatch.setattr(dc, "_HWNDS", {})
    assert dc._find_hwnd("edge", "msedge") == 2
    # A title match is still found when no app has that name.
    assert dc._find_hwnd("pledge", "pledge") == 1
