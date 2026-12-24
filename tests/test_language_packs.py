"""Language packs hold the words and voices: moving them out changed no behaviour."""

import os
import re

import pytest

from ultron import languages, ultron_voice
from ultron.server import assistant_tools, ultron_brain


def test_english_loads_first_and_others_after_it():
    assert list(languages.packs()) == ["en", "hi", "ko"]
    assert all(p["checked_by"] for p in languages.packs().values())
    assert "PENDING OWNER REVIEW" in languages.get("ko")["checked_by"]


def test_the_confirmation_pattern_is_exactly_what_it_was_before_the_packs():
    old = (
        r"^\s*(yes|yeah|yep|yup|ok(ay)?|sure|send( it| now)?|go ahead|"
        r"confirm(ed)?|do it|"
        r"haan?|ha|ji|bhej( do|o)?|haan bhej( do)?|"
        r"응|네|예|그래|좋아|해|해줘|맞아|그래줘|오케이|ㅇㅇ)\b[\s.!,]*"
        r"((please|sir|ultron)[\s.!,]*){0,2}$"
    )
    assert ultron_brain._YES.pattern == old
    assert (
        ultron_brain._NO.pattern
        == r"^\s*(no|nope|nah|cancel|stop|don'?t|mat|nahi|rehne do|아니|아니야|안돼|취소|그만|하지\s*마)\b"
    )
    assert (
        ultron_brain._YES_AND.pattern
        == r"^\s*(yes|yeah|yep|ok(ay)?|sure|go ahead|haan?|응|네|그래|좋아)\b[\s,.!]*(.*)$"
    )


@pytest.mark.parametrize(
    "said",
    [
        "yes",
        "Yes, please, Ultron",
        "haan bhej do",
        "ji",
        "go ahead sir",
        "네",
        "그래",
        "응",
    ],
)
def test_yes_phrases_still_approve(said):
    assert ultron_brain._YES.match(said)


@pytest.mark.parametrize(
    "said", ["ok what will that do", "open notepad", "nahi", "아니", "취소", "하지 마"]
)
def test_other_phrases_do_not_approve(said):
    assert not ultron_brain._YES.match(said)


def test_remember_forget_remind_words_are_unchanged():
    for kind, said in [
        ("remember", "please remember my plate"),
        ("remember", "yaad rakh lo"),
        ("remember", "기억해 내 생일"),
        ("forget", "forget the code"),
        ("forget", "bhool jao"),
        ("forget", "잊어"),
        ("remind", "remind me at five"),
        ("remind", "yaad dila dena"),
        ("remind", "알려줘 다섯 시에"),
    ]:
        assert re.search(rf"\b({languages.phrases(kind)})\b", said, re.I), said
    assert not re.search(rf"\b({languages.phrases('forget')})\b", "open my mail")
    assert assistant_tools.languages is languages


def test_the_hindi_voice_and_detection_come_from_the_pack():
    assert ultron_voice.HINDI_VOICE == "hi-IN-MadhurNeural"
    assert ultron_voice.is_hindi("नमस्ते सर")
    assert ultron_voice.is_hindi("Haan, sir, Vishal sir ne kiya hai. Koi aur baat?")
    assert not ultron_voice.is_hindi("Open my email and read the latest message.")


def test_the_korean_pack_supplies_the_default_voice():
    assert languages.get("ko")["tts_voice"] == "ko-KR-HyunsuMultilingualNeural"
    assert languages.get("ko")["script"] == r"[\uAC00-\uD7A3]"
    # default voice is Korean unless ULTRON_VOICE overrides it
    assert os.environ.get("ULTRON_VOICE") or ultron_voice.VOICE == "ko-KR-HyunsuMultilingualNeural"
    assert ultron_voice.VOICE.startswith("ko-KR-") or os.environ.get("ULTRON_VOICE")


@pytest.mark.parametrize(
    "tool, args, refusal",
    [
        ("forget", {"fact": "x"}, "Only forget things when the user asks."),
        ("set_reminder", {"text": "x"}, "Only set reminders the user asked for."),
    ],
)
def test_the_tools_check_the_words_from_the_packs(tool, args, refusal):
    assert assistant_tools.run(tool, args, said="open my mail") == refusal
