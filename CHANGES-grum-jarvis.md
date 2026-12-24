# CHANGES — Grum Jarvis (구름 자비스) Phase 1

Fork of `codeWithNitish01/OpenUltron` @ `ccca2bf` (Apache-2.0), modified 2026-12-24.
Every file below was changed or added by the Grum Jarvis fork; the original
license and copyright notices remain in `LICENSE` and `NOTICE`.

## Added

- `src/ultron/core/local_gate.py` — local-only safety gates: `allow_paid()`
  (`ALLOW_PAID`, default false), `allow_cloud()` (`ULTRON_ALLOW_CLOUD`, default
  0), `allow_key_file()` (`ULTRON_ALLOW_KEY_FILE`, default 0), `gmail_enabled()`
  (`ULTRON_ENABLE_GMAIL`), `google_enabled()` (`ULTRON_ENABLE_GOOGLE`),
  `is_secret_name()`, `read_env_file()` (skips secret-looking keys).
- `src/ultron/languages/ko.json` — Korean language pack (phrases + Edge TTS
  voice `ko-KR-HyunsuMultilingualNeural`). `checked_by` is marked PENDING OWNER
  REVIEW until a native Korean speaker has checked every phrase.
- `README-GRUM.md`, `CHANGES-grum-jarvis.md` — Korean guide and change list.
- `tests/test_grum_jarvis_gates.py` — tests for the default-off gates,
  `gemma3:1b` defaults, NIM empty-key rejection and Gmail tool removal.

## Modified

- `NOTICE` — fork paragraph at the top (Apache-2.0 §4(b)).
- `src/ultron/engine/nim.py` — `health()` / `list_models()` return False / `[]`
  when the hosted NIM has no API key (was: public `/v1/models` 200 = healthy →
  chat 404).
- `src/ultron/engine/_discovery.py` — no `nim` probe unless `NIM_HOST` is set;
  `get_engine()` never falls back across the local/cloud boundary.
- `src/ultron/server/ultron_brain.py` — default `LOCAL_MODEL = gemma3:1b`;
  `_cloud_disabled()` (local-only by default) in `_chat` / `_chat_stream`;
  `_endpoint()` returns local for `local/ollama/none` and for paid providers
  without `ALLOW_PAID=true`; Gmail credential functions refuse without
  `ULTRON_ENABLE_GMAIL=1`; `check_email` / `draft_email` tools not registered by
  default.
- `src/ultron/server/cloud_router.py` — `_load_keys()` returns `{}` unless cloud
  or paid is allowed; plaintext `cloud-keys.env` only with
  `ULTRON_ALLOW_KEY_FILE=1`; `stream_cloud()` refuses by default and refuses
  paid providers without `ALLOW_PAID=true`.
- `src/ultron/server/routes.py` — `_uses_direct_cloud_router()` gated by
  `ULTRON_ALLOW_CLOUD` / `ALLOW_PAID`; local model tags (`gemma3:1b`) skip the
  server agent; `/v1/cloud/reload` gated and legacy file read opt-in only.
- `src/ultron/server/assistant_tools.py` — `VISION_MODEL` default empty (screen
  reading off; gemma3:1b is text-only); `_warm_vision()` and `read_screen()`
  no-op with a message when empty; Calendar requires `ULTRON_ENABLE_GOOGLE=1`.
- `src/ultron/server/pilot_mode.py` — `_stream()` uses the local stream when
  cloud is off.
- `src/ultron/server/vision_mode.py` — cloud vision needs `ULTRON_ALLOW_CLOUD=1`;
  local vision returns "" when no `ULTRON_VISION_MODEL` is set.
- `src/ultron/cli/serve.py` — `_load_cloud_env()` reads `jarvis.env` (non-secret
  only) and `cloud-keys.env` only with `ULTRON_ALLOW_KEY_FILE=1`; cloud engine
  only with `ALLOW_PAID=true`; Korean "Ollama를 켜세요" message on no engine;
  `qwen3.5:9b` → `gemma3:1b` copy.
- `src/ultron/first_run.py` — setup offers local Ollama (gemma3:1b) only, writes
  `~/.openjarvis/jarvis.env`, never asks for or stores API keys / tokens /
  Gmail app password / calendar ICS; vision default empty.
- `src/ultron/ultron_desktop.py` — `load_env()` loads only non-secret settings
  from `jarvis.env`; Korean default STT (`ko`), multilingual Whisper (`tiny`,
  `base`), Korean wake words (구름/자비스/울트론), Korean stop/hallucination
  patterns, Korean `Brain.SYSTEM`, Korean wake reply.
- `src/ultron/ultron_voice.py` — default Edge TTS voice
  `ko-KR-HyunsuMultilingualNeural`, pitch `0Hz` (env overridable).
- `src/ultron/core/config.py` — `recommend_model()` returns `gemma3:1b` (or
  `ULTRON_LOCAL_MODEL`) for the `ollama` engine.
- `src/ultron/intelligence/model_catalog.py` — added `gemma3:1b` spec.
- `src/ultron/engine/openai_compat_engines.py` — `OMNIROUTE_LOCAL_FALLBACK`
  default `gemma3:1b`.
- `src/ultron/launcher.py` — screen-reading check off unless
  `ULTRON_VISION_MODEL` is set.
- `src/ultron/cli/init_cmd.py`, `hints.py`, `quickstart_cmd.py`,
  `doctor_cmd.py` — `ollama pull gemma3:1b` copy.
- `frontend/src/pages/UltronPage.tsx` — default language `ko-KR` (+ option),
  default/local model `gemma3:1b`, Cloud-first route/option removed, Korean
  system prompt, Korean browser voice choice, Korean stop words, Whisper
  language passed, Korean labels.
- `frontend/src/lib/api.ts` — `transcribeAudio(blob, filename, language?)`.
- `frontend/src/lib/brain.ts` — paid keys only with `VITE_ALLOW_PAID=1`.
- `frontend/src/components/CommandPalette.tsx` — `gemma3:1b` first in catalogue.
- Tests updated/added: `tests/conftest.py` (suite-wide cloud opt-in so upstream
  cloud tests still run; gate tests remove it), `tests/test_language_packs.py`,
  `tests/test_desktop_language.py`, `tests/engine/test_nim.py`,
  `tests/engine/test_discovery.py`, `tests/test_first_run.py`,
  `tests/core/test_recommend_model.py`, `tests/test_launcher.py`,
  `tests/cli/test_serve_cloud_env.py`, `tests/cli/test_init_guidance.py`,
  `tests/test_vision_mode.py`, `tests/test_grum_jarvis_gates.py`.
