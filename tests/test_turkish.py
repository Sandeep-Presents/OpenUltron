"""Turkish: the words that approve or cancel, and which voice reads a reply."""

from types import SimpleNamespace

import pytest

from ultron.server import ultron_brain as b
from ultron.ultron_voice import is_hindi


@pytest.mark.parametrize(
    "said", ["evet", "Evet.", "tamam", "olur", "aynen", "onaylıyorum"]
)
def test_yes(said):
    assert b._YES.match(said)


@pytest.mark.parametrize("said", ["hayır", "HAYIR", "iptal", "dur", "yok"])
def test_no(said):
    assert b._NO.match(said) and not b._YES.match(said)


@pytest.mark.parametrize("said", ["evet ama önce bekle", "yoksa sonra"])
def test_neither(said):
    assert not b._YES.match(said) and not b._NO.match(said)


@pytest.mark.parametrize("said, ran", [("evet", True), ("hayır", False)])
def test_pending_action(monkeypatch, said, ran):
    done = []
    fake = SimpleNamespace(__name__="fake", execute=lambda a, x: done.append(a))
    monkeypatch.setattr(b, "_modules", lambda: (fake,))
    monkeypatch.setattr(b, "log_action", lambda *a: None)
    draft = {"kind": "pc", "action": "go", "args": {}, "mod": "fake", "say": "Go?"}
    reply = b._approved("t", draft, said)
    assert bool(done) is ran
    assert ran or reply == "Okay, cancelled."


def test_turkish_is_not_read_as_hindi():
    assert not is_hindi("Ne seçmek istersin?")
    assert not is_hindi("Ne var ki bunda?")
    assert is_hindi("haan sir, koi aur baat")


def test_only_letters_unique_to_turkish_pick_the_turkish_voice():
    from ultron.ultron_voice import HINDI_VOICE, TURKISH_VOICE, VOICE, pick_voice

    for english in ("Müller wrote about Gödel.", "A façade of glass."):
        assert pick_voice(english) == VOICE
    assert pick_voice("Bugün hava çok güzel, değil mi?") == TURKISH_VOICE
    assert pick_voice("Işık yandı.") == TURKISH_VOICE
    assert pick_voice("kya haal hai") == HINDI_VOICE
