"""First-time setup: the questions, skipping them, and the keys file they write."""

from __future__ import annotations

import pytest

from ultron import first_run
from ultron.server.ultron_brain import PROVIDERS


@pytest.fixture(autouse=True)
def home(monkeypatch, tmp_path):
    monkeypatch.setenv("OPENJARVIS_HOME", str(tmp_path))
    monkeypatch.delenv("OLLAMA_HOST", raising=False)
    monkeypatch.setattr(first_run, "ollama_list", ollama({DEFAULT: [QWEN]}))
    monkeypatch.setattr(first_run, "check_key", lambda base, key: True)
    return tmp_path


DEFAULT = "http://localhost:11434"
QWEN = first_run.LocalModel("qwen3.5:2b", 2.7, True)
CODER = first_run.LocalModel("qwen2.5-coder:7b", 4.7, False)
# The two Ollama answers when it is found with qwen3.5:2b: use it, keep that model.
OLLAMA_OK = ("", "")


def ollama(by_url):
    """A fake ollama_list: the models of each Ollama address that answers."""
    return lambda url=None: by_url.get(first_run.ollama_url(url))


def scripted(*answers):
    """An ask() that gives these answers in order, and records the questions."""
    asked, queue = [], list(answers)

    def ask(question):
        asked.append(question)
        if not queue:
            raise AssertionError(f"Unexpected question: {question}")
        answer = queue.pop(0)
        if isinstance(answer, BaseException):
            raise answer
        return answer

    ask.asked = asked
    return ask


def run(*answers, **kw):
    ask = scripted(*answers)
    return first_run.run(ask=ask, secret=ask, say=lambda s: None, **kw), ask


def test_every_choice_is_a_provider_the_brain_knows():
    for c in first_run.CHOICES:
        assert not c.provider or c.provider in PROVIDERS


def test_nvidia_setup():
    values, _ = run("1", "nvapi-test-key-123456", "", *OLLAMA_OK, "n", "")
    assert values["ULTRON_PROVIDER"] == "nvidia"
    assert values["NVIDIA_API_KEY"] == "nvapi-test-key-123456"
    assert values["ULTRON_BRAIN_MODEL"] == ""  # empty = the provider's default


def test_skip_at_the_first_question():
    values, _ = run("s")
    assert values is None


@pytest.mark.parametrize("stop", [KeyboardInterrupt(), EOFError()])
def test_ctrl_c_or_closed_input_skips(stop):
    values, _ = run("1", stop)
    assert values is None


def test_refused_key_can_be_typed_again(monkeypatch):
    results = iter([False, True])
    monkeypatch.setattr(first_run, "check_key", lambda base, key: next(results))
    values, _ = run(
        "1", "bad-key-123456789", "y", "good-key-123456789", "", *OLLAMA_OK, "n", ""
    )
    assert values["NVIDIA_API_KEY"] == "good-key-123456789"


def test_custom_provider_asks_for_its_address():
    values, _ = run(
        "8",
        "api.example.com",
        "https://api.example.com/v1",
        "sk-1",
        "m1",
        *OLLAMA_OK,
        "n",
        "",
    )
    assert values["ULTRON_PROVIDER"] == "custom"
    assert values["ULTRON_API_BASE"] == "https://api.example.com/v1"
    assert values["ULTRON_API_KEY"] == "sk-1"
    assert values["ULTRON_BRAIN_MODEL"] == "m1"


def test_local_only_clears_the_provider(home):
    first_run.write_keys({"ULTRON_PROVIDER": "nvidia", "NVIDIA_API_KEY": "k"})
    values, _ = run("10", *OLLAMA_OK, "n", "", first_time=False)
    assert values["ULTRON_PROVIDER"] == ""
    assert values["NVIDIA_API_KEY"] == "k"  # kept for later


def test_rerun_keeps_current_values_on_enter(home):
    first_run.write_keys({"ULTRON_PROVIDER": "gemini", "GEMINI_API_KEY": "g" * 20})
    values, ask = run("", "", "", *OLLAMA_OK, "n", "", first_time=False)
    assert values["ULTRON_PROVIDER"] == "gemini"
    assert values["GEMINI_API_KEY"] == "g" * 20
    assert any("Enter keeps gggggg...gggg" in q for q in ask.asked)


def test_extras():
    values, _ = run("1", "", "", *OLLAMA_OK, "y", "Asha", "Pune", "", "", "", "", "")
    assert values["ULTRON_CREATOR"] == "Asha"
    assert values["ULTRON_HOME_CITY"] == "Pune"


def test_declining_to_save():
    values, _ = run("1", "", "", *OLLAMA_OK, "n", "n")
    assert values is None


def test_file_has_every_setting_and_keeps_unknown_ones(home):
    path = first_run.write_keys({"NVIDIA_API_KEY": "abc", "MY_OWN": "x=1"})
    text = path.read_text(encoding="utf-8")
    for _, key_name, _ in PROVIDERS.values():
        assert f"\n{key_name}=" in text
    assert "\nULTRON_PROVIDER=\n" in text
    values = first_run.read_keys(path)
    assert values.pop("NVIDIA_API_KEY") == "abc"
    assert values.pop("MY_OWN") == "x=1"
    assert not any(values.values())  # everything else is there, empty


def test_first_start_without_a_console_makes_an_empty_file(home):
    path = first_run.ensure(interactive=False, say=lambda s: None)
    assert path.exists()
    assert not any(first_run.read_keys(path).values())


def test_existing_file_is_left_alone(home):
    path = first_run.write_keys({"NVIDIA_API_KEY": "keep"})
    first_run.ensure(interactive=False, say=lambda s: None)
    assert first_run.read_keys(path)["NVIDIA_API_KEY"] == "keep"


def test_mask_never_shows_a_short_secret():
    assert first_run.mask("") == "(not set)"
    assert first_run.mask("short") == "********"
    assert first_run.mask("nvapi-abcdefghijklmnop") == "nvapi-...mnop"


# -- local AI (Ollama) --------------------------------------------------------------


@pytest.mark.parametrize(
    ("typed", "url"),
    [
        ("", "http://localhost:11434"),
        ("localhost", "http://localhost:11434"),
        (":11435", "http://localhost:11435"),
        ("192.168.1.20", "http://192.168.1.20:11434"),
        ("0.0.0.0:11434", "http://localhost:11434"),  # Ollama's own bind form
        ("http://127.0.0.1:11434/", "http://127.0.0.1:11434"),
        ("https://ollama.example.com:443", "https://ollama.example.com:443"),
    ],
)
def test_ollama_addresses_people_type(typed, url):
    assert first_run.ollama_url(typed) == url


def test_found_ollama_is_saved_with_its_model():
    values, _ = run("10", *OLLAMA_OK, "n", "")
    assert values["OLLAMA_HOST"] == DEFAULT
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "qwen3.5:2b"
    assert values["ULTRON_VISION_MODEL"] == "qwen3.5:2b"  # it reads images too


def test_existing_model_without_vision_gets_a_screen_reader(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({DEFAULT: [CODER]}))
    pulled = []
    monkeypatch.setattr(
        first_run, "pull", lambda url, name, say: pulled.append((url, name)) or True
    )
    # use this Ollama, model 1 (coder), screen reader: d (download), yes download
    values, ask = run("10", "", "1", "d", "", "n", "")
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "qwen2.5-coder:7b"
    assert values["ULTRON_VISION_MODEL"] == "qwen3.5:2b"
    assert pulled == [(DEFAULT, "qwen3.5:2b")]


def test_ollama_on_another_port(monkeypatch):
    other = "http://localhost:11435"
    monkeypatch.setattr(first_run, "ollama_list", ollama({other: [QWEN]}))
    values, _ = run("10", ":11435", "", "n", "")
    assert values["OLLAMA_HOST"] == other
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "qwen3.5:2b"


def test_ollama_on_another_pc_by_choice(monkeypatch):
    """Ollama answers here, but the user points Ultron at another one."""
    lan = "http://192.168.1.20:11434"
    found = ollama({DEFAULT: [QWEN], lan: [CODER, QWEN]})
    monkeypatch.setattr(first_run, "ollama_list", found)
    values, _ = run("10", "n", "192.168.1.20", "1", "", "n", "")
    assert values["OLLAMA_HOST"] == lan
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "qwen2.5-coder:7b"
    assert values["ULTRON_VISION_MODEL"] == "qwen3.5:2b"  # the vision one, by default


def test_no_ollama_can_be_skipped(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({}))
    values, _ = run("10", "", "n", "")
    assert not values.get("OLLAMA_HOST")


def test_unreachable_address_can_be_saved_for_later(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({}))
    values, _ = run("10", "10.0.0.5", "n", "y", "n", "")
    assert values["OLLAMA_HOST"] == "http://10.0.0.5:11434"


def test_no_screen_reader_is_allowed(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({DEFAULT: [CODER]}))
    values, _ = run("10", "", "1", "-", "n", "")
    assert values["ULTRON_VISION_MODEL"] == ""


class FakeStream:
    def __init__(self, lines):
        self.lines = lines

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def raise_for_status(self):
        pass

    def iter_lines(self):
        return iter(self.lines)


def test_pull_shows_progress_and_finishes(monkeypatch):
    lines = [
        '{"status": "pulling manifest"}',
        '{"status": "pulling abc", "total": 100, "completed": 5}',
        '{"status": "pulling abc", "total": 100, "completed": 7}',
        '{"status": "pulling abc", "total": 100, "completed": 55}',
        '{"status": "success"}',
    ]
    monkeypatch.setattr(first_run.httpx, "stream", lambda *a, **k: FakeStream(lines))
    said = []
    assert first_run.pull(DEFAULT, "qwen3.5:2b", said.append) is True
    assert said == [
        "  pulling manifest",
        "  pulling abc 5%",
        "  pulling abc 55%",
        "  success",
    ]


def test_pull_reports_ollamas_error(monkeypatch):
    lines = ['{"error": "pull model manifest: file does not exist"}']
    monkeypatch.setattr(first_run.httpx, "stream", lambda *a, **k: FakeStream(lines))
    said = []
    assert first_run.pull(DEFAULT, "nope", said.append) is False
    assert "file does not exist" in said[-1]
