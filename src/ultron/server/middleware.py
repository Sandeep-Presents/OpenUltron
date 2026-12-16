"""Security middleware -- HTTP security headers and request guards."""

from __future__ import annotations

from typing import Any

__all__ = ["SECURITY_HEADERS", "LocalOnlyMiddleware", "create_security_middleware"]

_LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
_LOCAL_ORIGIN_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _host_name(host: str) -> str:
    """'127.0.0.1:8000' -> '127.0.0.1', '[::1]:8000' -> '[::1]'."""
    host = host.strip().lower()
    return host[: host.find("]") + 1] if host.startswith("[") else host.split(":")[0]


class LocalOnlyMiddleware:
    """CSRF + DNS-rebinding guard for a server with no API key (loopback only).

    Without a key nothing else stops a web page from using the API:
    - DNS rebinding: a page points its own domain at 127.0.0.1, so its
      requests carry that domain as Host. Only this PC's names are accepted.
    - CSRF / cross-site WebSocket: a page on another site sends its Origin.
      Only the configured origins and this PC's own pages are accepted.
    /webhooks/ keeps any Host (a tunnel forwards them); each webhook checks
    its own signature and refuses everything when no secret is set.
    """

    def __init__(self, app: Any, allowed_origins: Any = ()) -> None:
        self.app = app
        self.allowed_origins = set(allowed_origins)

    def _origin_ok(self, origin: str) -> bool:
        from urllib.parse import urlsplit

        if origin in self.allowed_origins:
            return True
        try:
            return urlsplit(origin).hostname in _LOCAL_ORIGIN_HOSTS
        except ValueError:
            return False

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        host = headers.get(b"host", b"").decode("latin-1")
        origin = headers.get(b"origin")
        why = None
        if (
            not scope.get("path", "").startswith("/webhooks/")
            and _host_name(host) not in _LOCAL_HOSTS
        ):
            why = "Host not allowed"
        elif origin is not None and not self._origin_ok(origin.decode("latin-1")):
            why = "Origin not allowed"
        if why is None:
            await self.app(scope, receive, send)
        elif scope["type"] == "websocket":
            from starlette.websockets import WebSocketClose

            await WebSocketClose(code=1008, reason=why)(scope, receive, send)
        else:
            from starlette.responses import JSONResponse

            await JSONResponse({"detail": why}, status_code=403)(scope, receive, send)


def create_security_middleware() -> Any:
    """Create a FastAPI middleware that adds security headers.

    Returns a middleware class/callable, or None if FastAPI is not available.

    Headers added:
    - X-Content-Type-Options: nosniff
    - X-Frame-Options: DENY
    - X-XSS-Protection: 1; mode=block
    - Strict-Transport-Security: max-age=31536000; includeSubDomains
    - Referrer-Policy: strict-origin-when-cross-origin
    - Permissions-Policy: camera=(), microphone=(), geolocation=()

    OPTIONS requests are passed through without headers so that
    CORS preflight is not blocked.
    """
    try:
        from starlette.middleware.base import BaseHTTPMiddleware
        from starlette.requests import Request
        from starlette.responses import Response
    except ImportError:
        return None

    class SecurityHeadersMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request: Request, call_next: Any) -> Response:
            # Let CORS preflight requests pass through without
            # security headers that would conflict with CORS.
            if request.method == "OPTIONS":
                return await call_next(request)

            response = await call_next(request)
            response.headers["X-Content-Type-Options"] = "nosniff"
            response.headers["X-Frame-Options"] = "DENY"
            response.headers["X-XSS-Protection"] = "1; mode=block"
            response.headers["Strict-Transport-Security"] = (
                "max-age=31536000; includeSubDomains"
            )
            response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
            # microphone=(self): the chat UI records voice input from this same
            # origin. An empty allowlist blocked its own feature.
            response.headers["Permissions-Policy"] = (
                "camera=(), microphone=(self), geolocation=()"
            )
            # media-src blob: lets the UI play synthesized speech, which arrives
            # as a blob URL; default-src alone refused it.
            response.headers["Content-Security-Policy"] = (
                "default-src 'self' 'unsafe-inline' 'unsafe-eval'; "
                "media-src 'self' blob:"
            )
            return response

    return SecurityHeadersMiddleware


# Also export the header values as constants for testing
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-XSS-Protection": "1; mode=block",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
    "Content-Security-Policy": (
        "default-src 'self' 'unsafe-inline' 'unsafe-eval'; media-src 'self' blob:"
    ),
}
