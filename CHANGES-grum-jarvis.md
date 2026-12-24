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

---

# CHANGES — Grum Jarvis (구름 자비스) Android APK + 구름(clover) 연결 + PersonaPlex 원리 3종

Fork of `codeWithNitish01/OpenUltron` @ `ccca2bf` (Apache-2.0), modified 2026-12-25.
License and copyright notices stay in `LICENSE` and `NOTICE`.

## App identity (coexists with the original Ultron app)
- `android/src-tauri/gen/android/app/build.gradle.kts` — `applicationId = "com.seacat.grumjarvis"`
  (namespace stays `com.ultron.phone`: MainActivity & plugins live there).
- `android/src-tauri/tauri.conf.json` — `identifier: com.seacat.grumjarvis`, `productName: Grum Jarvis`,
  window title `구름 자비스`.
- `android/src-tauri/gen/android/app/src/main/res/values/strings.xml` — app name / activity title
  `구름 자비스`, pilot name & description in Korean.

## Korean UI & voice defaults
- `frontend/index.html` — `lang="ko"`, title/description, old-WebView notice in Korean.
- `frontend/vite.config.ts` — PWA manifest `name`/`short_name` 구름 자비스, `lang: 'ko'`.
- `frontend/src/lib/persona.ts` (new) — Korean Grum Jarvis identity system prompt + role presets
  (`구름 자비스 비서` / `친한 친구` / `코칭 파트너`) + tones (차분/따뜻/활기) + TTS rate/pitch defaults.
- `frontend/src/pages/UltronPage.tsx` — language option `한국어 (대한민국)` (ko-KR, default), Korean
  settings drawer (역할·말투·목소리, 끼어들기, 풀듀플렉스 …), Korean main-screen status/labels,
  Korean wake words, TTS pitch, settings defaults `persona: 'jarvis'`, `tone: 'calm'`, `pitch: 1.0`.
- `frontend/src/components/PhoneHud.tsx`, `PhoneLink.tsx`, `PhoneSetup.tsx`, `PhoneVision.tsx` —
  Korean main screen, settings (link/clover) and onboarding.

## 구름(clover) connection
- `frontend/src/lib/brain.ts` — 구름(clover) preset: base `https://si-character-server.seacat.workers.dev/v1`,
  model `grum`, OpenAI-compatible SSE `/chat/completions` with `Authorization: Bearer <key>`.
  Free (no paid switch). **No API key/token is hardcoded** — the user types it in Settings.
- `frontend/src/components/PhoneLink.tsx` — 「구름(clover)·다른 AI 연결 (고급)」 section with the
  preset button, key/model/address fields and a connection test (`tryClover`).
- `frontend/src/lib/brain.test.ts` — clover route/SSE/tryClover tests; the two upstream paid-key
  tests now match the fork's `VITE_ALLOW_PAID=1` rule.

## PersonaPlex principles (rules only — no model download, no GPU, no paid/English-only API)
- `frontend/src/lib/voiceFlow.ts` (new) — full-duplex ear rule (`earsActive`), barge-in decision table
  (`decideHeard`, `shouldBargeOnPartial`), Korean+English `STOP_WORDS` (the old `\b` regex never matched
  Hangul), wake words (`구름아`/`자비스`/Ultron) + `stripWake`.
- `frontend/src/lib/echo.ts` — Hangul-aware `isPastEcho` / `isBargeIn` so its own Korean voice is not a barge-in.
- `frontend/src/lib/phone.ts` — `listenOnce(lang, onPartial?)` (Channel for partial words),
  `hushNative()` (stop TTS only), `speakNative(text, lang, {rate, pitch})`.
- `android/.../VoicePlugin.kt` — `onPartial` Channel + `EXTRA_PARTIAL_RESULTS`, `hush` command
  (TTS only), `rate`/`pitch` on `speak`. `android/src-tauri/build.rs` — `hush` command registered.
- `frontend/src/pages/UltronPage.tsx` — phone ear loop stays on while thinking/speaking (full duplex),
  partial barge-in stops TTS at once and takes the interrupted sentence as the new question,
  `interrupt()` uses `hushNative()` on the phone, persona/tone/pitch settings wired to prompt & TTS.

## Android APK build (free GitHub Actions)
- `.github/workflows/android-apk.yml` (new) — manual or push-to-main build on ubuntu-latest:
  Node 22 + npm 11, JDK 17, Rust + Android targets, Android SDK platform 37/build-tools 37/NDK 27,
  `tsc -b`, `vitest run`, `npm run build:tauri`, `tauri android build --apk --debug --target aarch64`,
  uploads `grum-jarvis-apk` artifact.

## Tests
- New: `frontend/src/lib/persona.test.ts`, `frontend/src/lib/voiceFlow.test.ts`.
- Updated: `frontend/src/lib/brain.test.ts`, `frontend/src/lib/echo.test.ts`, `frontend/src/components/PhoneLink.test.tsx`.
