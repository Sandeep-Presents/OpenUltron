"""LocalOnlyMiddleware: the CSRF + DNS-rebinding guard of a keyless server."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi import FastAPI, WebSocket  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from starlette.websockets import WebSocketDisconnect  # noqa: E402

from ultron.server.middleware import LocalOnlyMiddleware  # noqa: E402

_WS = "ws://127.0.0.1:8000/v1/chat/stream"  # TestClient's default Host is "testserver"


@pytest.fixture()
def client() -> TestClient:
    app = FastAPI()

    @app.get("/v1/sessions")
    def sessions() -> dict:
        return {"sessions": ["private"]}

    @app.post("/v1/cloud/reload")
    def reload() -> dict:
        return {"ok": True}

    @app.post("/webhooks/twilio")
    def twilio() -> dict:
        return {"ok": True}

    @app.websocket("/v1/chat/stream")
    async def stream(ws: WebSocket) -> None:
        await ws.accept()
        await ws.send_text("hi")
        await ws.close()

    app.add_middleware(LocalOnlyMiddleware, allowed_origins=["tauri://localhost"])
    return TestClient(app, base_url="http://127.0.0.1:8000")


@pytest.mark.parametrize("host", ["127.0.0.1:8000", "localhost:8000", "[::1]:8000"])
def test_this_pc_is_allowed(client, host):
    assert client.get("/v1/sessions", headers={"Host": host}).status_code == 200


@pytest.mark.parametrize(
    "host", ["evil.example", "evil.example:8000", "localhost.evil.example", ""]
)
def test_dns_rebinding_host_is_refused(client, host):
    resp = client.get("/v1/sessions", headers={"Host": host})
    assert resp.status_code == 403
    assert "private" not in resp.text


@pytest.mark.parametrize(
    "origin",
    [
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://[::1]:5173",
        "tauri://localhost",
    ],
)
def test_local_and_configured_origins_are_allowed(client, origin):
    resp = client.post("/v1/cloud/reload", headers={"Origin": origin})
    assert resp.status_code == 200


@pytest.mark.parametrize(
    "origin", ["https://evil.example", "null", "http://localhost.evil.example"]
)
def test_cross_site_post_is_refused(client, origin):
    resp = client.post(
        "/v1/cloud/reload",
        headers={"Origin": origin, "Content-Type": "text/plain"},
        content='{"keys": {"OPENROUTER_API_KEY": "attacker"}}',
    )
    assert resp.status_code == 403


def test_webhooks_keep_a_tunnel_host(client):
    resp = client.post("/webhooks/twilio", headers={"Host": "abc.ngrok.app"})
    assert resp.status_code == 200


def test_websocket_from_this_pc_connects(client):
    with client.websocket_connect(
        _WS, headers={"Origin": "http://127.0.0.1:5173"}
    ) as ws:
        assert ws.receive_text() == "hi"


def test_cross_site_websocket_is_refused(client):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(
            _WS, headers={"Origin": "https://evil.example"}
        ) as ws:
            ws.receive_text()


def test_create_app_installs_the_guard_only_when_asked():
    from ultron.core.config import UltronConfig
    from ultron.server.app import create_app

    engine = MagicMock()
    engine.engine_id = "mock"
    engine.list_models.return_value = ["m"]
    cfg = UltronConfig()
    cfg.traces.enabled = False

    def classes(app):
        return {m.cls.__name__ for m in app.user_middleware}

    assert "LocalOnlyMiddleware" in classes(
        create_app(engine, "m", config=cfg, local_only=True)
    )
    assert "LocalOnlyMiddleware" not in classes(create_app(engine, "m", config=cfg))
