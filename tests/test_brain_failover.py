"""ULTRON_PROVIDER=a,b,c: the brain tries providers in order and skips failed ones."""

import json

import httpx
import pytest

from ultron.server import provider_chain
from ultron.server import ultron_brain as b


@pytest.fixture(autouse=True)
def _providers(monkeypatch):
    provider_chain.reset()
    monkeypatch.setenv("ULTRON_PROVIDER", "claude,gemini,nvidia")
    for key in ("ANTHROPIC_API_KEY", "GEMINI_API_KEY", "NVIDIA_API_KEY"):
        monkeypatch.setenv(key, "k-" + key)
    monkeypatch.setattr(b, "_tools", lambda *a, **k: [])
    monkeypatch.setattr(
        b, "_local", lambda m, *a: {"role": "assistant", "content": "local"}
    )
    yield
    provider_chain.reset()


def _status(code, text="", headers=None):
    req = httpx.Request("POST", "https://x.test/chat/completions")
    return httpx.Response(code, text=text, headers=headers or {}, request=req)


def _answer(text):
    return httpx.Response(
        200,
        json={
            "model": "m",
            "choices": [{"message": {"role": "assistant", "content": text}}],
        },
        request=httpx.Request("POST", "https://x.test"),
    )


def test_targets_follow_the_order_and_skip_a_provider_without_a_key(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY")
    monkeypatch.setattr("ultron.server.cloud_router._load_keys", lambda: {})
    assert [t.provider for t in b._targets(b.CLOUD_MODEL)] == ["claude", "nvidia"]


def test_one_provider_or_none_is_exactly_what_it_was(monkeypatch):
    monkeypatch.setenv("ULTRON_PROVIDER", "gemini")
    (only,) = b._targets(b.CLOUD_MODEL)
    assert (only.url, only.model) == (
        b._endpoint(b.CLOUD_MODEL)[0],
        b.PROVIDERS["gemini"][2],
    )
    monkeypatch.delenv("ULTRON_PROVIDER")
    (router,) = b._targets(b.CLOUD_MODEL)
    assert router.provider == "router" and router.headers == {}


@pytest.mark.parametrize(
    ("status", "text", "blocks_provider"),
    [
        (401, "", True),  # bad key: the whole provider
        (429, "daily limit reached", True),  # quota: the whole provider
        (404, "", False),  # a missing model: only that model
        (503, "", False),  # a server error: only that model, briefly
    ],
)
def test_a_failure_moves_on_to_the_next_provider(
    monkeypatch, status, text, blocks_provider
):
    calls = []

    def post(url, json=None, headers=None, timeout=None):
        calls.append(json["model"])
        return _status(status, text) if len(calls) == 1 else _answer("from second")

    monkeypatch.setattr(b.httpx, "post", post)
    assert (
        b._chat([{"role": "user", "content": "hi"}], False)["content"] == "from second"
    )
    assert len(calls) == 2
    first = b._targets(b.CLOUD_MODEL)[0]
    assert provider_chain._blocked.get(
        first.provider if blocks_provider else f"{first.provider}/{first.model}"
    )


def test_a_blocked_provider_is_not_asked_again(monkeypatch):
    seen = []

    def post(url, json=None, headers=None, timeout=None):
        seen.append(url)
        return _status(401) if "anthropic" in url else _answer("ok")

    monkeypatch.setattr(b.httpx, "post", post)
    b._chat([], False)
    b._chat([], False)
    assert sum("anthropic" in u for u in seen) == 1


def test_when_every_provider_fails_the_local_model_answers(monkeypatch):
    monkeypatch.setattr(b.httpx, "post", lambda *a, **k: _status(500))
    assert b._chat([], False)["content"] == "local"


class _Stream:
    def __init__(self, status, lines):
        self.status_code, self._lines = status, lines

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return b""

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError(
                "bad",
                request=httpx.Request("POST", "https://x.test"),
                response=_status(self.status_code),
            )

    def iter_lines(self):
        return iter(self._lines)


def _chunk(text):
    return "data: " + json.dumps(
        {"model": "m", "choices": [{"delta": {"content": text}}]}
    )


def test_streaming_moves_on_only_if_nothing_arrived(monkeypatch):
    streams = iter([_Stream(503, []), _Stream(200, [_chunk("hello"), "data: [DONE]"])])
    monkeypatch.setattr(b.httpx, "stream", lambda *a, **k: next(streams))
    out = list(b._chat_stream([], model=b.CLOUD_MODEL))
    assert out == ["hello"]


def test_a_reply_is_never_continued_by_a_second_model(monkeypatch):
    class Broken(_Stream):
        def iter_lines(self):
            yield _chunk("half a sen")
            raise httpx.ReadTimeout("stalled")

    streams = iter([Broken(200, []), _Stream(200, [_chunk("tence"), "data: [DONE]"])])
    monkeypatch.setattr(b.httpx, "stream", lambda *a, **k: next(streams))
    got = []
    with pytest.raises(httpx.ReadTimeout):
        for piece in b._chat_stream([], model=b.CLOUD_MODEL):
            got.append(piece)
    assert got == ["half a sen"]  # the second model never spoke
