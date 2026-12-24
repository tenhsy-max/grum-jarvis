from __future__ import annotations

import pytest

ultron_desktop = pytest.importorskip("ultron.ultron_desktop")


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, "ko"),
        ("", "ko"),
        ("   ", "ko"),
        ("pt", "pt"),
        (" PT ", "pt"),
        ("es", "es"),
    ],
)
def test_stt_language(monkeypatch, value, expected):
    if value is None:
        monkeypatch.delenv("ULTRON_STT_LANGUAGE", raising=False)
    else:
        monkeypatch.setenv("ULTRON_STT_LANGUAGE", value)
    assert ultron_desktop._stt_language() == expected


def test_the_desktop_brain_speaks_korean_by_default():
    assert "구름 자비스" in ultron_desktop.Brain.SYSTEM
    assert "존댓말" in ultron_desktop.Brain.SYSTEM
    assert not ultron_desktop.Brain.SYSTEM.startswith("You are Ultron")


def test_the_wake_word_understands_korean_names():
    for said in ("구름아 메모장 열어줘", "자비스 오늘 날씨", "헤이 구름 계산기", "야 자비스"):
        assert ultron_desktop._WAKE_ANY.search(said), said
    assert ultron_desktop._STOP.match("그만")
    assert ultron_desktop._STOP.match("멈춰")


def test_system_prompt_without_reply_language(monkeypatch):
    monkeypatch.delenv("ULTRON_REPLY_LANGUAGE", raising=False)
    assert ultron_desktop.Brain.system_prompt() == ultron_desktop.Brain.SYSTEM


def test_system_prompt_with_reply_language(monkeypatch):
    monkeypatch.setenv("ULTRON_REPLY_LANGUAGE", "Brazilian Portuguese")
    prompt = ultron_desktop.Brain.system_prompt()
    assert prompt.startswith(ultron_desktop.Brain.SYSTEM)
    expected_suffix = (
        "Always reply in Brazilian Portuguese, whatever language the request is in."
    )
    assert prompt.endswith(expected_suffix)


@pytest.mark.parametrize(
    ("text", "spoken"),
    [
        ("Hello, sir.", True),
        ("Привет, сэр.", True),  # Russian
        ("नमस्ते सर।", True),  # Hindi, Devanagari
        ("42.", True),
        ("...", False),  # punctuation only: nothing to say
        ("___ ", False),
    ],
)
def test_mouth_speaks_sentences_in_any_script(text, spoken):
    mouth = ultron_desktop.Mouth.__new__(ultron_desktop.Mouth)  # no voice threads
    mouth.q, mouth.gen = ultron_desktop.queue.Queue(), 0
    mouth.say(text)
    assert (not mouth.q.empty()) == spoken
