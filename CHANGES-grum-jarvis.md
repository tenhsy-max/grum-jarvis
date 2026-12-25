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

---

# CHANGES — 구름 자비스 수정: TTS 무음 · 호출어 기본 끔 · 후원/유료 UI 제거 · 파일럿 오류

Fork of `codeWithNitish01/OpenUltron` @ `ccca2bf` (Apache-2.0), modified 2026-12-25 (2차).

## TTS 무음 (한국어 답변에 소리가 안 나던 원인)
- **근본 원인** `frontend/src/pages/UltronPage.tsx` `respond()`의 문장 필터
  `if (!/[a-z0-9\u0900-\u097f]/i.test(clean)) return;` — 라틴 문자·숫자·데바나가리만 통과시켜
  **한글만 있는 문장(예: “일어나시는 시간을 확인하고…”)은 `speak()`가 즉시 반환** → `speakNative`가
  아예 호출되지 않음. `frontend/src/lib/voiceFlow.ts` `hasSpeech()`(`[\p{L}\p{N}]` 유니코드)로 교체.
- 에러 삼킴 제거: `playBrowser()`의 `.catch(() => undefined)` → `reportTtsError()`가
  `음성(TTS): …` 짧은 한글 상태 줄을 대화에 표시(15초 내 같은 메시지 중복 생략). `phone.ts` `ttsErrorMessage()`.
- `android/.../VoicePlugin.kt`: TextToSpeech 초기화 시 `AudioAttributes`(USAGE_MEDIA +
  CONTENT_TYPE_SPEECH) 지정, 한국어(ko-KR) 우선 `setLanguage` + 반환값(`LANG_MISSING_DATA`/
  `LANG_NOT_SUPPORTED`) 확인 후 `voices`에서 ko-KR 보이스 선택, 실패 시 한글 안내.
  `speak()`는 엔진이 막 시작했으면 최대 3초(100ms×30) 재시도, `TextToSpeech.speak()` 반환 `ERROR`와
  `UtteranceProgressListener.onError(id, code)`·`onError(id)`를 한국어 메시지로 reject.
  (확인: `ultronvoice` 플러그인은 `android/src-tauri/src/lib.rs` `register_android_plugin("com.ultron.phone", "VoicePlugin")`,
  `build.rs` InlinedPlugin(`speak` 포함), `capabilities/default.json`의 `ultronvoice:default`로 정상 등록돼 있음.)

## 호출어(웨이크 워드) 기본 끔 · 한글 안내
- `loadSettings()`: `ultron.grum.wakeOff` 1회 마이그레이션 — 이전 빌드에서 저장된 `wakeWord: true`를
  `false`로 되돌려 저장. 설정 체크박스로 다시 켜면 그대로 유지됨.
- “Ignored … (no wake word …)” 등 무시 안내를 한글로: `“said”은(는) 호출어가 없어 넘겼어요 …`,
  `잡음 같아서 넘겼어요.`, `제 목소리 같아서 넘겼어요.`, `voiceCheck.ts`의 `ignoredNote`/`isIgnoredNote`도 한글.

## 원작자 후원·유료 UI 제거
- 설정 화면의 `후원` 섹션(`후원 키`·`PRO1....`·`키 추가`·후원 혜택 문구)과 `구름 자비스 후원 ♥` 버튼 삭제.
- 시작 시 뜨던 후원 팝업(UPI/USDT QR·GitHub 별표)과 관련 CSS 삭제.
- 파일럿 팝업: `파일럿은 유료 기능이지만, 무료로 드려요.` / `별표 주기` / `커피 한 잔` 제거 →
  제목 `파일럿`, 안전 수칙과 `파일럿 시작`만 남김(`PhoneHud.tsx`).
- `useSupporter`/`license`(`PRO1` 키)·`monthStats` UI 참조 제거(라이브러리 파일 자체는 유지).
  Supabase/텔레메트리 동의 창은 포크에서 이미 무동작(`analytics-invitation.ts`)이라 UI 노출 없음.

## 파일럿 오류 한글화 · 구름(clover) 연결 안내
- `frontend/src/lib/pilot.ts`: `pilotRoutes()`는 `PilotPlugin.kt`의 `CLOUDS` 화이트리스트 호스트만 넘김.
  구름(clover) `/v1/chat/completions`는 시스템 프롬프트를 무시하고 구름 말투로 답하므로 파일럿
  명령(`click #N "…"`)을 만들지 못한다 → `pilotReady()`가 이유를 한글로 안내
  (“파일럿은 구름(clover) 대화 연결로는 화면을 조작할 수 없어요. 설정 → 내 AI 키에서 무료 키…”).
- `Pilot couldn’t start. Check your AI key in Settings.` 등 영어 오류 → 한글(`pilot.ts`).
- `PilotService.kt`/`PilotPlugin.kt`의 사용자에게 보이는 멈춤·안내 문구 한글화(화면 조작 도구 결과
  `ok`/`tapped` 등 AI가 읽는 문자열은 그대로 유지).

## Tests
- `frontend/src/lib/voiceFlow.test.ts` `hasSpeech` (한글·힌디어·라틴 통과, 문장부호·이모지만 제외)
- `frontend/src/lib/phone.test.ts` `ttsErrorMessage`
- `frontend/src/lib/voiceCheck.test.ts` 한글 ignoredNote
- `frontend/src/lib/pilot.test.ts` 한글 안내 + 구름(clover) 제외
