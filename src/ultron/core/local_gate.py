"""Grum Jarvis local-only safety gates.

Fork addition (modified by Grum Jarvis, 2026-12-24, Apache-2.0 §4(b)).

Grum Jarvis is a local, key-free Windows assistant. By default it must not
spend money, leave the machine for a cloud brain, or keep plaintext secrets:

* ``ALLOW_PAID`` (default ``false``) — paid providers (OpenAI, Claude,
  DeepSeek, GLM, Atlas Cloud, MiniMax) stay off unless explicitly ``true``.
* ``ULTRON_ALLOW_CLOUD`` (default ``0``) — the brain answers from local
  Ollama only; no cloud exit at all unless explicitly ``1``.
* ``ULTRON_ALLOW_KEY_FILE`` (default ``0``) — the legacy plaintext
  ``cloud-keys.env`` is never read unless explicitly opted in.
* ``ULTRON_ENABLE_GMAIL`` (default ``0``) — Gmail tools and the Gmail app
  password stay off unless explicitly opted in.

Process environment variables provided by the user are still honoured when
the matching gate is on. The settings file ``~/.openjarvis/jarvis.env`` only
carries non-secret settings: any name that looks like a secret is refused.
"""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path

logger = logging.getLogger(__name__)

_TRUTHY = ("1", "true", "yes", "on")

# A name that may hold a credential: *_API_KEY, *_KEY, *_TOKEN, *_PASSWORD,
# *_SECRET, *_ICS, *_CREDENTIAL(S) — as a whole underscore-separated word.
_SECRET_NAME = re.compile(
    r"(^|_)(API_KEY|KEY|TOKEN|PASSWORD|PASSWD|SECRET|CREDENTIAL|CREDENTIALS|ICS)($|_)",
    re.I,
)

# Providers that cost money. Free-tier keys (NVIDIA NIM, OpenRouter free
# models, Google Gemini free tier) are not in this set.
PAID_PROVIDERS = frozenset(
    {"openai", "claude", "anthropic", "deepseek", "glm", "atlascloud", "minimax"}
)


def _flag(name: str, default: str = "0") -> bool:
    return os.environ.get(name, default).strip().lower() in _TRUTHY


def allow_paid() -> bool:
    """True only when the user explicitly set ALLOW_PAID=true/1."""
    return _flag("ALLOW_PAID", "false")


def allow_cloud() -> bool:
    """True only when the user explicitly set ULTRON_ALLOW_CLOUD=1."""
    return _flag("ULTRON_ALLOW_CLOUD", "0")


def allow_key_file() -> bool:
    """True only when the user explicitly opted into the legacy key file."""
    return _flag("ULTRON_ALLOW_KEY_FILE", "0")


def gmail_enabled() -> bool:
    """True only when the user explicitly set ULTRON_ENABLE_GMAIL=1."""
    return os.environ.get("ULTRON_ENABLE_GMAIL", "").strip() == "1"


def google_enabled() -> bool:
    """True only when the user explicitly set ULTRON_ENABLE_GOOGLE=1 (Calendar ICS)."""
    return os.environ.get("ULTRON_ENABLE_GOOGLE", "").strip() == "1"


def is_secret_name(name: str) -> bool:
    """True when *name* looks like a credential and must not be stored on disk."""
    return bool(_SECRET_NAME.search((name or "").strip()))


def parse_env_text(text: str) -> dict[str, str]:
    """``KEY=value`` lines with quotes stripped (same rules the fork inherited)."""
    values: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        val = v.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
            val = val[1:-1]
        values[k.strip()] = val
    return values


def read_env_file(
    path: Path | str,
    *,
    allow_secrets: bool = False,
) -> dict[str, str]:
    """Read a plain ``KEY=value`` settings file.

    Secret-looking names (``*_API_KEY``, ``*_TOKEN``, ``*_PASSWORD``,
    ``*_SECRET``, ``*_ICS`` …) are skipped and logged unless *allow_secrets*.
    Missing/unreadable files give ``{}``.
    """
    try:
        text = Path(path).read_text(encoding="utf-8-sig")
    except OSError:
        return {}
    out: dict[str, str] = {}
    for key, value in parse_env_text(text).items():
        if is_secret_name(key):
            if allow_secrets:
                out[key] = value
            else:
                logger.warning(
                    "Ignoring secret-looking setting %s in %s "
                    "(plaintext secrets are off)",
                    key,
                    path,
                )
            continue
        out[key] = value
    return out


def is_paid_provider(provider: str) -> bool:
    return (provider or "").strip().lower() in PAID_PROVIDERS
