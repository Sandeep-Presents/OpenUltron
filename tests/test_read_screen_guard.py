"""Screen reading is gated: only when the user asks about their own screen.
The gate has to know the words people actually use ("my desktop", "the Chrome
browser"), or Ultron refuses a legitimate question and says its tool is broken.
"""

from PIL import Image, ImageGrab

from ultron.server import assistant_tools


def test_screen_reading_answers_the_users_own_askings(monkeypatch):
    monkeypatch.setattr(assistant_tools, "read_screen", lambda question: "seen")

    for said in (
        "what are you seeing on my desktop",
        "What is the website on the chrome browser",
        "what's on my screen",
    ):
        assert assistant_tools.run("read_screen", {}, said) == {"final": "seen"}, said


def test_screen_reading_stays_off_unless_asked(monkeypatch):
    looked = []
    monkeypatch.setattr(
        assistant_tools, "read_screen", lambda question: looked.append(question)
    )

    for said in (
        "send it",
        "what's the weather",
        "open notepad",
        "which browser is the fastest",
        "clean up my desktop icons",
    ):
        out = assistant_tools.run("read_screen", {}, said)
        assert out.startswith("Only") and "ask about their screen" in out, said
    assert looked == []


def test_screen_answers_say_when_the_thing_asked_about_is_hidden(monkeypatch):
    """A screenshot only shows what is on top. A window hidden behind others is not
    in the image. An answer invented from the window's name is worse than no answer.
    """
    sent = {}

    img = Image.new("RGB", (64, 64))

    class _Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {"message": {"content": "I can't see Chrome."}}

    monkeypatch.setattr(ImageGrab, "grab", lambda: img)
    monkeypatch.setattr(
        assistant_tools.httpx,
        "post",
        lambda *a, **kw: sent.update(kw["json"]) or _Response(),
    )

    assert (
        assistant_tools.read_screen("what site is open in Chrome?")
        == "I can't see Chrome."
    )
    (message,) = sent["messages"]
    assert "not visible" in message["content"] and "never guess" in message["content"]
