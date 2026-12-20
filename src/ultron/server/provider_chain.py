"""Cool-downs for the voice brain's ordered provider list.

``ULTRON_PROVIDER=claude,gemini,nvidia`` makes the brain try those providers in that
order. When one fails it is skipped for a while, depending on why, so a bad key or a
used-up quota is not retried on every sentence. A reply is never continued by a second
model: the brain only moves on when nothing has arrived from the failed one.
"""

from __future__ import annotations

import logging
import re
import time

import httpx

logger = logging.getLogger(__name__)

_blocked: dict[str, float] = {}  # "provider" or "provider/model" -> blocked until
_last_limit: dict[
    str, tuple[str, float]
] = {}  # provider -> (model, when) of its last 429
_QUOTA = re.compile(
    r"daily|per day|per-day|\bcredits?\b|monthly|quota exceeded|insufficient", re.I
)


def reset() -> None:
    _blocked.clear()
    _last_limit.clear()


def _block(key: str, seconds: float, why: str) -> None:
    _blocked[key] = time.time() + seconds
    logger.warning("Skipping %s for %d min: %s", key, seconds // 60, why)


def usable(provider: str, model: str) -> bool:
    now = time.time()
    return (
        _blocked.get(provider, 0) < now and _blocked.get(f"{provider}/{model}", 0) < now
    )


def succeeded(provider: str) -> None:
    _last_limit.pop(provider, None)


def failed(provider: str, model: str, exc: Exception) -> str:
    """Block what the failure applies to and return the reason."""
    key = f"{provider}/{model}"
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        try:
            exc.response.read()
            body = exc.response.text[:500]
        except Exception:
            body = ""
        if status in (401, 403):
            _block(provider, 3600, f"key or account refused (HTTP {status})")
            return "auth"
        if status == 402 or (status == 429 and _QUOTA.search(body)):
            _block(provider, 3600, f"account quota used up (HTTP {status})")
            return "account-quota"
        if status == 429:
            previous = _last_limit.get(provider)
            _last_limit[provider] = (model, time.time())
            wait = exc.response.headers.get("retry-after", "")
            seconds = int(wait) if wait.isdigit() else 60
            # A second model limited right after the first: the limit is the account's.
            if previous and previous[0] != model and time.time() - previous[1] < 90:
                _block(provider, max(seconds, 120), "several models rate limited")
                return "provider-rate-limit"
            _block(key, seconds, "model rate limited")
            return "model-rate-limit"
        if status in (404, 410):
            _block(key, 6 * 3600, f"model not available (HTTP {status})")
            return "model-gone"
        if status in (400, 422):  # our request was refused, not the provider's fault
            logger.warning("%s rejected the request: %s", key, body[:200])
            return "bad-request"
        _block(key, 120, f"server error (HTTP {status})")
        return "model-error"
    if isinstance(exc, httpx.ConnectError):
        _block(provider, 60, "cannot connect")
        return "network"
    _block(key, 120, type(exc).__name__)  # a timeout or a broken stream
    return "model-error"
