"""Status frames for the HUD orb: thinking effort and tool use in the reply stream."""

from __future__ import annotations

import json

import pytest

pytest.importorskip("fastapi")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from ultron.server import assistant_tools, ultron_brain  # noqa: E402


def _script(rounds: int):
    """A fake model that calls one tool for `rounds` rounds, then answers."""
    state = {"n": 0}

    def chat_stream(_convo, *_a, **_k):
        state["n"] += 1
        if state["n"] <= rounds:
            call = {
                "id": f"c{state['n']}",
                "function": {"name": "open_app", "arguments": '{"name": "calc"}'},
            }
            return {"content": "", "tool_calls": [call]}
            yield  # pragma: no cover - makes this a generator
        yield "Here you go, "
        yield "sir."
        return {"content": "Here you go, sir."}

    return chat_stream


@pytest.fixture
def brain(monkeypatch):
    monkeypatch.setattr(ultron_brain, "_instant", lambda *a, **k: None)
    monkeypatch.setattr(ultron_brain, "_prefetch", lambda *a, **k: None)
    monkeypatch.setattr(
        ultron_brain, "_run_tool", lambda conv, name, args, said="": "ok"
    )
    monkeypatch.setattr(assistant_tools, "memory_facts", lambda: [])
    ultron_brain._DRAFTS.clear()
    ultron_brain._FINAL.clear()
    return ultron_brain


MSGS = [{"role": "user", "content": "open the calculator"}]


@pytest.mark.parametrize(
    ("rounds", "levels"),
    [(0, ["easy"]), (1, ["easy", "normal"]), (3, ["easy", "normal", "normal", "hard"])],
)
def test_effort_grows_with_tool_rounds(brain, monkeypatch, rounds, levels):
    monkeypatch.setattr(brain, "_chat_stream", _script(rounds))
    items = list(brain.reply_events("t", MSGS))
    efforts = [
        i["level"] for i in items if isinstance(i, dict) and i["type"] == "effort"
    ]
    assert efforts == levels
    tools = [
        (i["name"], i["phase"])
        for i in items
        if isinstance(i, dict) and i["type"] == "tool"
    ]
    assert tools == [("open_app", "start"), ("open_app", "end")] * rounds
    assert (
        "".join(i for i in items if isinstance(i, str)).strip() == "Here you go, sir."
    )


def test_reply_stream_is_text_only(brain, monkeypatch):
    monkeypatch.setattr(brain, "_chat_stream", _script(2))
    parts = list(brain.reply_stream("t", MSGS))
    assert all(isinstance(p, str) for p in parts)
    assert "".join(parts).strip() == "Here you go, sir."


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(ultron_brain.ultron_router)
    return TestClient(app, base_url="http://127.0.0.1")


def test_route_sends_frames_only_when_asked(brain, monkeypatch):
    monkeypatch.setattr(brain, "_chat_stream", _script(1))
    client = _client()
    plain = client.post("/v1/ultron/reply/stream", json={"messages": MSGS})
    assert plain.status_code == 200
    assert brain.EVENT_MARK not in plain.text
    assert plain.text.strip() == "Here you go, sir."

    monkeypatch.setattr(brain, "_chat_stream", _script(1))
    rich = client.post(
        "/v1/ultron/reply/stream", json={"messages": MSGS, "events": True}
    )
    text, frames = _split(rich.text, brain.EVENT_MARK)
    assert {"type": "tool", "name": "open_app", "phase": "start"} in frames
    assert {"type": "effort", "level": "normal", "round": 1} in frames
    assert text.strip() == "Here you go, sir."


def _split(body: str, mark: str) -> tuple[str, list[dict]]:
    """Separate answer text from status frames (mark + one JSON line)."""
    head, *rest = body.split(mark)
    text, frames = [head], []
    for chunk in rest:
        line, _, tail = chunk.partition("\n")
        frames.append(json.loads(line))
        text.append(tail)
    return "".join(text), frames


def test_route_reports_actionable_model_connection_errors(brain, monkeypatch, caplog):
    import httpx

    def fail_connect(*_a, **_k):
        raise httpx.ConnectError("connection refused")
        yield  # pragma: no cover

    monkeypatch.setattr(brain, "reply_events", fail_connect)
    res = _client().post(
        "/v1/ultron/reply/stream", json={"messages": MSGS, "events": True}
    )
    text, frames = _split(res.text, brain.EVENT_MARK)
    assert {"type": "error"} in frames
    assert "OmniRoute or Ollama" in text

    def fail_404(*_a, **_k):
        req = httpx.Request("POST", "http://localhost:11434/v1/chat/completions")
        resp = httpx.Response(404, request=req)
        raise httpx.HTTPStatusError("not found", request=req, response=resp)
        yield  # pragma: no cover

    monkeypatch.setattr(brain, "reply_events", fail_404)
    res404 = _client().post("/v1/ultron/reply/stream", json={"messages": MSGS})
    assert "ollama pull" in res404.text

    def fail_500(*_a, **_k):
        req = httpx.Request("POST", "http://localhost:11434/v1/chat/completions")
        why = "model requires more system memory (5.6 GiB) than is available"
        why += " for key sk-abcdefghijklmnopqrstu"  # bodies can echo the request
        resp = httpx.Response(500, json={"error": why}, request=req)
        raise httpx.HTTPStatusError("server error", request=req, response=resp)
        yield  # pragma: no cover

    monkeypatch.setattr(brain, "reply_events", fail_500)
    with caplog.at_level("WARNING", logger=brain.logger.name):
        res500 = _client().post("/v1/ultron/reply/stream", json={"messages": MSGS})
    assert "Check your provider key" in res500.text
    assert "5.6 GiB" not in res500.text  # spoken generic, the reason is logged
    assert "requires more system memory (5.6 GiB)" in caplog.text
    assert "sk-abcdefghijklmnopqrstu" not in caplog.text  # redacted before logging

    # A streamed error body that was never read still gets the generic line.
    req = httpx.Request("POST", "http://localhost:11434/v1/chat/completions")
    unread = httpx.Response(502, request=req, stream=httpx.ByteStream(b"bad gateway"))
    err = httpx.HTTPStatusError("bad gateway", request=req, response=unread)
    assert "Check your provider key" in brain._stream_error_reply(err)
    timeout = httpx.ReadTimeout("slow", request=req)
    assert "timed out" in brain._stream_error_reply(timeout)

    def fail_generic(*_a, **_k):
        raise RuntimeError("boom")
        yield  # pragma: no cover

    monkeypatch.setattr(brain, "reply_events", fail_generic)
    res_err = _client().post("/v1/ultron/reply/stream", json={"messages": MSGS})
    assert res_err.text.strip() == "Sorry, something went wrong there."
