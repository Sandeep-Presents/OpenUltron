"""The desktop launcher starts OmniRoute only when Ultron is configured to use it,
and waits for it only in that case."""

from __future__ import annotations

import pytest

ultron_desktop = pytest.importorskip("ultron.ultron_desktop")


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        (None, True),
        ("http://127.0.0.1:20128", True),
        ("http://localhost:20128/", True),
        ("http://127.0.0.1:4000", False),
        ("http://router.example:20128", False),
        ("https://api.example.com/201280", False),
    ],
)
def test_uses_local_omniroute(monkeypatch, url, expected):
    if url is None:
        monkeypatch.delenv("OMNIROUTE_URL", raising=False)
    else:
        monkeypatch.setenv("OMNIROUTE_URL", url)
    assert ultron_desktop._uses_local_omniroute() is expected


def _fake_ports(monkeypatch, open_when):
    """`_port_open` answered by `open_when(port)`, recording every probe. No sleeps."""
    probed: list[int] = []

    def fake(port: int) -> bool:
        probed.append(port)
        return open_when(port)

    monkeypatch.setattr(ultron_desktop, "_port_open", fake)
    monkeypatch.setattr(ultron_desktop.time, "sleep", lambda _s: None)
    return probed


def test_wait_skips_omniroute_when_provider_is_set(monkeypatch):
    """#82: with a direct provider OmniRoute never starts, so never wait for it."""
    monkeypatch.setenv("ULTRON_PROVIDER", "nvidia")
    probed = _fake_ports(monkeypatch, lambda port: port == 8000)
    ultron_desktop._wait_for_services(8000)
    assert probed == [8000]


def test_wait_skips_omniroute_when_url_is_remote(monkeypatch):
    monkeypatch.delenv("ULTRON_PROVIDER", raising=False)
    monkeypatch.setenv("OMNIROUTE_URL", "http://router.example:20128")
    probed = _fake_ports(monkeypatch, lambda port: port == 8000)
    ultron_desktop._wait_for_services(8000)
    assert probed == [8000]


def test_wait_still_waits_for_omniroute_when_ultron_uses_it(monkeypatch):
    monkeypatch.delenv("ULTRON_PROVIDER", raising=False)
    monkeypatch.delenv("OMNIROUTE_URL", raising=False)
    omni_up = {"now": False}
    probed = _fake_ports(monkeypatch, lambda port: port == 8000 or omni_up["now"])

    # OmniRoute never opens: the wait spends its whole 180 s budget.
    ultron_desktop._wait_for_services(8000)
    assert probed.count(20128) == 180
    assert probed.count(8000) == 0  # API answers, but OmniRoute is still required

    omni_up["now"] = True
    ultron_desktop._wait_for_services(8000)
    assert probed[-2:] == [20128, 8000]
