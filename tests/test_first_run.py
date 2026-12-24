"""Grum Jarvis first-time setup: local-only questions and a non-secret settings file."""

from __future__ import annotations

import pytest

from ultron import first_run
from ultron.core import local_gate

DEFAULT = "http://localhost:11434"
REAL_OLLAMA_LIST = first_run.ollama_list
GEMMA = first_run.LocalModel("gemma3:1b", 0.8, False)
QWEN_VL = first_run.LocalModel("qwen3.5:2b", 2.7, True)
CODER = first_run.LocalModel("qwen2.5-coder:7b", 4.7, False)


@pytest.fixture(autouse=True)
def home(monkeypatch, tmp_path):
    monkeypatch.setenv("OPENJARVIS_HOME", str(tmp_path))
    monkeypatch.delenv("OLLAMA_HOST", raising=False)
    monkeypatch.setattr(first_run, "ollama_list", ollama({DEFAULT: [GEMMA]}))
    return tmp_path


def ollama(by_url):
    """A fake ollama_list: the models of each Ollama address that answers."""
    return lambda url=None: by_url.get(first_run.ollama_url(url))


def scripted(*answers):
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


def test_default_local_model_is_gemma3_1b():
    assert first_run.DEFAULT_LOCAL_MODEL == "gemma3:1b"


def test_setup_offers_local_only_no_cloud_choice():
    assert len(first_run.CHOICES) == 1
    choice = first_run.CHOICES[0]
    assert choice.provider == "" and not choice.omniroute
    assert "Local" in choice.label and "gemma3:1b" in choice.label


def test_setup_asks_for_no_secret():
    assert first_run.PROVIDER_KEYS == ()
    assert first_run.key_names() == []
    assert [k for k, _, _ in first_run.EXTRAS] == ["ULTRON_CREATOR", "ULTRON_HOME_CITY"]
    assert all(not secret for _, _, secret in first_run.EXTRAS)


def test_found_ollama_is_saved_with_gemma_and_no_screen_reader():
    # use this Ollama (yes), model (default), extras (no), save (yes)
    values, ask = run("", "", "", "")
    assert values["OLLAMA_HOST"] == DEFAULT
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "gemma3:1b"
    assert values["ULTRON_VISION_MODEL"] == ""  # gemma3:1b cannot read images
    screen = "\n".join(ask.asked)
    assert "GMAIL" not in screen and "API_KEY" not in screen and "TOKEN" not in screen


def test_existing_vision_model_still_offered_when_ollama_has_one(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({DEFAULT: [GEMMA, QWEN_VL]}))
    # use this Ollama, model 1 (gemma), screen reader 1 (only vision model), extras no, save yes
    values, _ = run("", "1", "1", "", "")
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "gemma3:1b"
    assert values["ULTRON_VISION_MODEL"] == "qwen3.5:2b"


@pytest.mark.parametrize("stop", [KeyboardInterrupt(), EOFError()])
def test_ctrl_c_or_closed_input_skips(stop):
    values, _ = run(stop)
    assert values is None


def test_extras():
    values, _ = run("", "", "y", "승룡", "남양주", "")
    assert values["ULTRON_CREATOR"] == "승룡"
    assert values["ULTRON_HOME_CITY"] == "남양주"


def test_declining_to_save():
    values, _ = run("", "", "", "n")
    assert values is None


def test_settings_file_is_jarvis_env(home):
    assert first_run.keys_file() == home / "jarvis.env"


def test_file_has_no_secret_lines_and_drops_secret_values(home):
    path = first_run.write_keys(
        {
            "NVIDIA_API_KEY": "nvapi-secret",
            "GMAIL_APP_PASSWORD": "app-password",
            "TELEGRAM_BOT_TOKEN": "tg",
            "MY_OWN": "x=1",
        }
    )
    text = path.read_text(encoding="utf-8")
    for secret in ("nvapi-secret", "app-password", "NVIDIA_API_KEY", "GMAIL_APP_PASSWORD"):
        assert secret not in text
    assert "\nALLOW_PAID=false\n" in text
    assert "\nULTRON_ALLOW_CLOUD=0\n" in text
    assert "\nULTRON_DISABLE_PILOT=1\n" in text
    assert "\nOMNIROUTE_LOCAL_FALLBACK=\n" in text
    values = first_run.read_keys(path)
    assert values["MY_OWN"] == "x=1"
    assert "NVIDIA_API_KEY" not in values


def test_read_keys_ignores_secret_lines(home):
    path = home / "jarvis.env"
    path.write_text(
        "OLLAMA_HOST=http://localhost:11434\n"
        "NVIDIA_API_KEY=nvapi-leak\n"
        "GMAIL_APP_PASSWORD=pw\n"
        "TELEGRAM_BOT_TOKEN=tg\n",
        encoding="utf-8",
    )
    values = first_run.read_keys(path)
    assert values == {"OLLAMA_HOST": "http://localhost:11434"}


def test_first_start_without_a_console_makes_a_non_secret_file(home):
    path = first_run.ensure(interactive=False, say=lambda s: None)
    assert path.exists()
    values = first_run.read_keys(path)
    assert not any(local_gate.is_secret_name(k) for k in values)
    assert values["ALLOW_PAID"] == "false"
    assert values["ULTRON_ALLOW_CLOUD"] == "0"


def test_existing_file_is_left_alone(home):
    path = first_run.write_keys({"OMNIROUTE_LOCAL_FALLBACK": "gemma3:1b"})
    first_run.ensure(interactive=False, say=lambda s: None)
    assert first_run.read_keys(path)["OMNIROUTE_LOCAL_FALLBACK"] == "gemma3:1b"


def test_mask_never_shows_a_short_secret():
    assert first_run.mask("") == "(not set)"
    assert first_run.mask("short") == "********"
    assert first_run.mask("fifteen-letters") == "********"


# -- local AI (Ollama) --------------------------------------------------------------


@pytest.mark.parametrize(
    ("typed", "url"),
    [
        ("", "http://localhost:11434"),
        ("localhost", "http://localhost:11434"),
        (":11435", "http://localhost:11435"),
        ("192.168.1.20", "http://192.168.1.20:11434"),
        ("0.0.0.0:11434", "http://localhost:11434"),
        ("http://127.0.0.1:11434/", "http://127.0.0.1:11434"),
        ("https://ollama.example.com:443", "https://ollama.example.com:443"),
    ],
)
def test_ollama_addresses_people_type(typed, url):
    assert first_run.ollama_url(typed) == url


@pytest.mark.parametrize(
    ("env", "url"),
    [
        ("", "http://localhost:11434"),
        ("0.0.0.0", "http://localhost:11434"),
        ("http://0.0.0.0:11434", "http://localhost:11434"),
        ("127.0.0.1:11435", "http://127.0.0.1:11435"),
        ("https://ollama.example.com/", "https://ollama.example.com"),
        ("http://box/ollama", "http://box/ollama"),
    ],
)
def test_ollama_host_accepts_ollamas_own_short_form(monkeypatch, env, url):
    monkeypatch.setenv("OLLAMA_HOST", env)
    assert first_run.ollama_host() == url


def test_ollama_on_another_port(monkeypatch):
    other = "http://localhost:11435"
    monkeypatch.setattr(first_run, "ollama_list", ollama({other: [GEMMA]}))
    values, _ = run(":11435", "", "", "")
    assert values["OLLAMA_HOST"] == other
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "gemma3:1b"


def test_no_ollama_can_be_skipped(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({}))
    values, _ = run("", "n", "")
    assert not values.get("OLLAMA_HOST")


def test_unreachable_address_can_be_saved_for_later(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({}))
    values, _ = run("10.0.0.5", "n", "y", "", "")
    assert values["OLLAMA_HOST"] == "http://10.0.0.5:11434"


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
    assert first_run.pull(DEFAULT, "gemma3:1b", said.append) is True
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


class FakeResponse:
    def __init__(self, status_code=200, payload=None):
        self.status_code, self.payload = status_code, payload

    @property
    def is_success(self):
        return 200 <= self.status_code < 300

    def raise_for_status(self):
        if not self.is_success:
            raise first_run.httpx.HTTPStatusError("bad", request=None, response=None)

    def json(self):
        return self.payload


def test_ollama_list_reads_names_sizes_and_vision(monkeypatch):
    tags = {
        "models": [
            {"name": "gemma3:1b", "size": 800_000_000, "capabilities": ["completion"]},
            {"name": "old:7b", "size": None},
        ]
    }
    monkeypatch.setattr(
        first_run.httpx, "get", lambda url, **kw: FakeResponse(200, tags)
    )
    assert REAL_OLLAMA_LIST(DEFAULT) == [
        first_run.LocalModel("gemma3:1b", 0.8, False),
        first_run.LocalModel("old:7b", 0.0, None),
    ]


def test_ollama_list_is_none_when_nothing_answers(monkeypatch):
    monkeypatch.setattr(first_run.httpx, "get", lambda url, **kw: FakeResponse(500))
    assert REAL_OLLAMA_LIST(DEFAULT) is None


def test_model_picker_asks_again_after_a_wrong_answer(monkeypatch):
    monkeypatch.setattr(first_run, "ollama_list", ollama({DEFAULT: [GEMMA, CODER]}))
    # use ollama, out-of-range, two words, 2 (coder), extras no, save yes
    values, ask = run("", "7", "two words", "2", "", "")
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "qwen2.5-coder:7b"
    assert sum(q.startswith("Choose [") for q in ask.asked) >= 3


def test_a_dash_clears_a_saved_value(home):
    first_run.write_keys({"ULTRON_CREATOR": "승룡"})
    # use ollama yes, model 1, extras yes, creator '-' clears, city empty, save yes
    values, _ = run("", "1", "y", "-", "", "")
    assert values["ULTRON_CREATOR"] == ""
    assert values["OMNIROUTE_LOCAL_FALLBACK"] == "gemma3:1b"
