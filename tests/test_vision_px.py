"""A Retina screenshot squeezed to 896 px blurs small text, and the vision model
then misreads or invents what is on screen. ULTRON_VISION_PX sets how large the
screenshot stays."""

import base64
import io
import os
import subprocess
import sys

from PIL import Image, ImageGrab

from ultron.server import assistant_tools


def _post_capturing(sent: dict):
    class _Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {"message": {"content": "a desktop"}}

    def post(*args, **kwargs):
        sent.update(kwargs["json"])
        return _Response()

    return post


def test_screenshot_keeps_the_configured_longest_side(monkeypatch):
    # A 16-inch MacBook screen: 4112 px wide, far more than the model needs.
    monkeypatch.setattr(assistant_tools, "VISION_PX", 1792)
    monkeypatch.setattr(ImageGrab, "grab", lambda: Image.new("RGB", (4112, 2658)))
    sent: dict = {}
    monkeypatch.setattr(assistant_tools.httpx, "post", _post_capturing(sent))

    assistant_tools.read_screen("what is on my screen?")

    (message,) = sent["messages"]
    (image,) = message["images"]
    shot = Image.open(io.BytesIO(base64.b64decode(image)))
    assert max(shot.size) == 1792


def test_vision_px_comes_from_the_environment():
    def vision_px(value: str | None) -> int:
        env = {k: v for k, v in os.environ.items() if k != "ULTRON_VISION_PX"}
        if value is not None:
            env["ULTRON_VISION_PX"] = value
        out = subprocess.run(
            [
                sys.executable,
                "-c",
                "import ultron.server.assistant_tools as a; print(a.VISION_PX)",
            ],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        return int(out.stdout.strip().splitlines()[-1])

    assert vision_px(None) == 896  # the documented default
    assert vision_px("2048") == 2048
