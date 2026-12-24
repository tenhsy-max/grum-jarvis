"""Grum Jarvis Phase 1 gates: local-only default, ALLOW_PAID=false, no plaintext secrets."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest

from ultron.core import local_gate
from ultron.engine.nim import NIMEngine
from ultron.server import cloud_router, routes, ultron_brain as b

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def safe_defaults(monkeypatch):
    """Remove the suite-wide cloud opt-in to see the real Grum Jarvis defaults."""
    for name in (
        "ALLOW_PAID",
        "ULTRON_ALLOW_CLOUD",
        "ULTRON_ALLOW_KEY_FILE",
        "ULTRON_ENABLE_GMAIL",
        "ULTRON_ENABLE_GOOGLE",
        "ULTRON_PROVIDER",
        "NVIDIA_API_KEY",
        "NIM_API_KEY",
        "OPENAI_API_KEY",
    ):
        monkeypatch.delenv(name, raising=False)
    return monkeypatch


def test_local_gate_defaults_are_safe(safe_defaults):
    assert local_gate.allow_paid() is False
    assert local_gate.allow_cloud() is False
    assert local_gate.allow_key_file() is False
    assert local_gate.gmail_enabled() is False
    assert local_gate.google_enabled() is False


@pytest.mark.parametrize(
    "name,secret",
    [
        ("NVIDIA_API_KEY", True),
        ("OPENAI_API_KEY", True),
        ("GMAIL_APP_PASSWORD", True),
        ("TELEGRAM_BOT_TOKEN", True),
        ("GOOGLE_CALENDAR_ICS", True),
        ("MY_SECRET", True),
        ("OLLAMA_HOST", False),
        ("OMNIROUTE_LOCAL_FALLBACK", False),
        ("ULTRON_VISION_MODEL", False),
        ("ALLOW_PAID", False),
        ("ULTRON_CREATOR", False),
    ],
)
def test_secret_names(name, secret):
    assert local_gate.is_secret_name(name) is secret


def test_brain_is_local_only_by_default(safe_defaults, monkeypatch):
    assert b._cloud_disabled() is True
    called = {}

    def fake_local(messages):
        called["local"] = True
        return {"role": "assistant", "content": "로컬"}

    def forbidden_post(*a, **k):
        raise AssertionError("cloud must not be contacted when local-only")

    monkeypatch.setattr(b, "_local", fake_local)
    monkeypatch.setattr(b.httpx, "post", forbidden_post)
    out = b._chat([{"role": "user", "content": "안녕"}], False)
    assert called["local"] and out["content"] == "로컬"


def test_brain_local_only_can_be_opted_in(safe_defaults):
    safe_defaults.setenv("ULTRON_ALLOW_CLOUD", "1")
    assert b._cloud_disabled() is False


def test_endpoint_returns_local_for_local_provider_names(safe_defaults):
    safe_defaults.setenv("ULTRON_PROVIDER", "local")
    assert b._endpoint("gemma3:1b")[0] == ""


@pytest.mark.parametrize("name", ["openai", "claude", "deepseek", "glm"])
def test_paid_providers_are_off_unless_allow_paid_true(safe_defaults, name):
    safe_defaults.setenv("ULTRON_PROVIDER", name)
    url, headers, model = b._endpoint("some-model")
    assert url == "" and headers == {}
    safe_defaults.setenv("ALLOW_PAID", "true")
    url, headers, _ = b._endpoint("some-model")
    assert url.endswith("/chat/completions") and url != ""


def test_cloud_router_reads_no_key_file_by_default(safe_defaults, tmp_path):
    env_file = tmp_path / "cloud-keys.env"
    env_file.write_text("OPENAI_API_KEY=sk-test\n", encoding="utf-8")
    safe_defaults.setattr(cloud_router, "_CLOUD_ENV_FILE", env_file)
    safe_defaults.setenv("OPENAI_API_KEY", "sk-env")
    assert cloud_router._load_keys() == {}


def test_stream_cloud_refuses_by_default(safe_defaults):
    from ultron.core.types import Message

    async def run():
        return [
            t
            async for t in cloud_router.stream_cloud(
                "gpt-4o", [Message(role="user", content="hi")]
            )
        ]

    with pytest.raises(ValueError, match="switched off"):
        import asyncio

        asyncio.run(run())


def test_direct_cloud_router_refuses_by_default(safe_defaults):
    assert routes._uses_direct_cloud_router(None, "gpt-4o") is False
    safe_defaults.setenv("ULTRON_ALLOW_CLOUD", "1")
    assert routes._uses_direct_cloud_router(None, "gpt-4o") is False  # still paid
    safe_defaults.setenv("ALLOW_PAID", "1")
    assert routes._uses_direct_cloud_router(None, "gpt-4o") is True


def test_gmail_tools_are_not_registered_by_default(safe_defaults):
    names = {t["function"]["name"] for t in b._all_tools()}
    assert "check_email" not in names and "draft_email" not in names
    safe_defaults.setenv("ULTRON_ENABLE_GMAIL", "1")
    names = {t["function"]["name"] for t in b._all_tools()}
    assert "check_email" in names and "draft_email" in names


def test_gmail_creds_refuse_without_opt_in(safe_defaults):
    safe_defaults.setenv("GMAIL_ADDRESS", "me@example.com")
    safe_defaults.setenv("GMAIL_APP_PASSWORD", "pw")
    with pytest.raises(RuntimeError, match="switched off"):
        b._creds()


def test_nim_health_refuses_empty_key(safe_defaults, respx_mock):
    respx_mock.get("https://integrate.api.nvidia.com/v1/models").mock(
        return_value=httpx.Response(200, json={"data": []})
    )
    engine = NIMEngine()
    try:
        assert engine.is_cloud is True
        assert engine.health() is False
        assert engine.list_models() == []
    finally:
        engine.close()


def test_gemma3_1b_defaults_everywhere(safe_defaults):
    from ultron import first_run
    from ultron.core.config import HardwareInfo, recommend_model

    assert first_run.DEFAULT_LOCAL_MODEL == "gemma3:1b"
    assert b.LOCAL_MODEL == "gemma3:1b"
    hw = HardwareInfo(platform="win32", ram_gb=16.0, gpu=None)
    assert recommend_model(hw, "ollama") == "gemma3:1b"


def test_frontend_defaults_are_korean_local_gemma():
    page = (ROOT / "frontend/src/pages/UltronPage.tsx").read_text(encoding="utf-8")
    assert "const LOCAL_MODEL = 'gemma3:1b';" in page
    assert "lang: 'ko-KR'," in page
    assert "model: 'gemma3:1b'," in page
    assert "'qwen3.5:2b'" not in page
    brain_ts = (ROOT / "frontend/src/lib/brain.ts").read_text(encoding="utf-8")
    assert "VITE_ALLOW_PAID" in brain_ts
