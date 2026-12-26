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

---

# v3 — 속도·정확도·효율 묶음 (2026-12-25)

## 1. “구름아” 없이도 바로 말하기 (호출어 게이트 제거 강화)
- 원인: 이전 1회 플래그(`localStorage.ultron.grum.wakeOff`)만 보고 리셋했는데, 그 플래그가 이미 `1`인데도
  `ultron.settings`에 `wakeWord: true`가 남아 있으면 마이그레이션이 영영 건너뛰어져 호출어 안내가 계속 떴다.
- `frontend/src/lib/wakeWord.ts` 신규: 리셋 여부를 **설정 자체의 버전(`wakeOffV: 2`)**으로 판단.
  - 예전 빌드의 `wakeWord: true`는 새 버전 첫 실행에서 무조건 한 번 `false`로 저장되고 이전 플래그는 삭제.
  - 설정 체크박스로 사용자가 다시 켜면 `wakeOffV`가 함께 저장되어 유지됨.
  - 문자열 `"true"`·숫자 `1` 같은 비불리언 값은 절대 호출어로 인정하지 않음.
- `UltronPage.handleHeard`: `wakeWord === true`일 때만 호출어 검사 → `false`면 호출어 때문에 `넘겼어요`가 뜨지 않음.
- 구름(clover) 서버에는 `/v1/ultron/voice/check`가 없어 404가 나는데, 매 문장마다 두 번씩 왕복하던 것을
  한 번 404를 본 뒤엔 바로 통과하도록 캐시(`voiceCheck.ts`, `resetVoiceCheckCache`는 테스트용).

## 2. 초고속 0.1초 한글 단축 명령 (서버 호출 0회·무료)
- `frontend/src/lib/quickCommands.ts` 신규 (+ `quickCommands.test.ts` 52 cases):
  - 시각: “몇 시”, “지금 시간”, “시간 알려줘” … → 한국 시간(Asia/Seoul) 즉시 답·발화.
  - 날짜: “오늘 며칠”, “몇 월 며칠”, “무슨 요일”, “오늘 날짜” … → 정확한 한국 날짜·요일
    (`오늘은 2026년 12월 25일 금요일이에요.` — “2024년 5월 29일” 환각 차단).
  - 앱 열기: “카톡 열어”, “유튜브 열어”, “구름 열어”, “설정 열어”, “와이파이 설정 열어줘” …
    → 기존 `CommandPlugin.kt` `open`/`settings`로 연결.
  - 알람·타이머: “7시에 알람”, “오후 7시 알람 맞춰줘”, “10분 타이머”, “5분 후에 알려줘” …
    배터리·손전등·볼륨·음소거·음악 재생/멈춤/다음 곡도 한글 패턴으로 연결.
- `CommandPlugin.kt`가 돌려주는 안내 문구를 한국어로 바꿈 (`“오후 7시 0분에 알람을 맞췄어요.”` 등,
  새 `clockKo()`·`spanKo()`).

## 3. 날짜/시간 컨텍스트 주입 · 속도 최적화
- `quickCommands.nowContext()`: `[지금 시각] 2026년 12월 25일 금요일 12:34 (한국 시간, Asia/Seoul)` 한 줄을
  모든 질문의 시스템 메시지에 포함(구름 clover·무료 AI·PC 공통) — 서버 환각에 대한 이중 안전장치.
- 같은 문장이 0.9초 안에 두 번 들어오면(더블 탭·인식 중복) 한 번만 처리(`lastAskRef`).
- clover에는 목소리 확인 API가 없으므로 그 왕복을 1회로 줄임(위 1항).

## 4. 전기기기·자격증 ‘문제 풀이’ 모드
- `frontend/src/lib/problemSolve.ts` 신규 (+ test): 전용 프롬프트
  (`공식 → 대입 → 최종 답(굵게) → 자주 틀리는 함정`), 화면용 `problemDisplay()`(줄바꿈 유지·마크다운 기호 제거),
  음성용 `problemSpeech()`(‘최종 답’ 한 줄만, 두 문장·120자 이내).
- `UltronPage`: 토글(`ultron.grum.solve`) 상태를 시스템 프롬프트에 추가, 스트리밍 중에는 문장 발화를 멈추고
  끝나면 최종 답만 짧게 읽음. 결과 줄은 `rich`로 표시해 줄바꿈을 살려 표시(PC 로그 `.jv-rich`, 폰 `ph-rich`).
- UI: 폰 하단 독에 `문제 풀이`(BookOpen) 토글, 카메라 화면 칩 `문제 풀이`(한 번에 켜고 “이 문제 풀어 줘.” 전송),
  PC 코어 아래 `문제 풀이` pill, 시작 추천 칩에도 추가.

## 5. 노트북 `grum-worker` 연결 칸
- `frontend/src/lib/grumWorker.ts` 신규 (+ test): 주소 저장(`localStorage.ultron.grum.worker`),
  `http(s)`만 허용, `상태 확인`은 `/health` → 루트 순서로 **3초 타임아웃**(`AbortSignal.timeout(3000)`),
  연결/미연결 + 사유 + 마지막 확인 시각(`clockLabel`) 표시. **키 하드코딩 없음**.
- `UltronPage` 설정 드로어에 `노트북 (grum-worker)` 필드셋(주소 입력 + 상태 확인).
  원작자 PC 페어링(`PhoneLinkSettings`)은 그대로 두고 그 아래에 추가.

## 6. 구름 열쇠 하나로 파일럿까지 (clover 파일럿 패스스루)
- `frontend/src/lib/pilot.ts`: `CLOVER_PILOT_HOST`(`si-character-server.seacat.workers.dev`)를
  드라이빙 호스트에 추가, clover 경로에는 `mode: 'pilot'`을 실어 보냄. `pilotReady()`는 clover 열쇠만 있어도 허용.
- `PilotPlugin.kt`: `CLOUDS`에 clover 호스트 추가, `RouteArgs.mode` 전달.
- `PilotService.kt`: `PilotRoute.mode`가 있으면 `X-Grum-Mode: pilot` 헤더 + 본문 `mode: 'pilot'` 전송.
- clover 서버 패스스루가 아직 배포되지 않아 명령 형식이 아닌 답이 오면 친절한 한글 안내(`pilot.ts` `CLOVER_NOT_READY`).
- `pilot.test.ts` 갱신(clover 허용 + 미배포 안내).

## 7. 퀵타일 원탭 호출 · 바탕화면 파란 오브 (Android Kotlin, 1차)
- `QuickTileService.kt` 신규: 상단 빠른 설정 `구름 자비스` 타일. 누르면 `MainActivity.askListen()` +
  `startActivityAndCollapse(PendingIntent)`(Android 14+) / `Intent`(이하)로 앱을 열고 바로 듣기 시작.
  `MainActivity.listening`에 따라 STATE_ACTIVE/INACTIVE·부제 `듣는 중`/`탭해서 말하기`.
- `OrbOverlayService.kt` 신규: `SYSTEM_ALERT_WINDOW`가 있으면 작은 반투명 파란 오브(방사형 그라디언트 64dp)를
  `TYPE_APPLICATION_OVERLAY`로 띄움. 드래그 이동, 탭하면 앱 열고 바로 듣기. `onDraw`로 직접 그림.
- `MainActivity.kt`: `EXTRA_LISTEN`·`pendingListen`·`listening`, `askListen()`/`takePendingListen()` 추가
  (Activity 라이프사이클 override 없이 동작 — TauriActivity의 final 메서드 위험 회피).
- `VoicePlugin.kt`: `launch` 커맨드(신호 1회 소비), `listen` 때 `listening=true`, `stop` 때 `false`.
- `CommandPlugin.kt`: `orb` 커맨드(`status|on|off|permission`) — 권한 없으면 `Settings.ACTION_MANAGE_OVERLAY_PERMISSION`
  설정 화면을 엶.
- `AndroidManifest.xml`: `SYSTEM_ALERT_WINDOW` 권한, `QuickTileService`(`BIND_QUICK_SETTINGS_TILE` + `QS_TILE`),
  `OrbOverlayService` 등록. `strings.xml` `tile_name`.
- `build.rs`: InlinedPlugin 커맨드 목록에 `ultronvoice.launch`, `ultroncommand.orb` 추가.
- `UltronPage`: 폰에서 0.7초 간격 + 앱 복귀 시 `takeLaunchListen()`을 확인해 바로 듣기 시작,
  설정의 `바탕화면 오브` 필드셋으로 켜기/끄기(권한 없으면 안내 + 설정 열기).

## Tests
- 신규: `quickCommands.test.ts`(52), `problemSolve.test.ts`(3), `grumWorker.test.ts`(5), `wakeWord.test.ts`(3)
- 갱신: `pilot.test.ts`(clover 허용·미배포 안내), `voiceCheck.test.ts`(voice-check 404 캐시)
- `npx tsc -b --force` 통과 · `npx vitest run` 48 files / 393 tests 통과 · `npm run build:tauri` 통과
- Kotlin: `kotlinc` 컴파일 체크(android-36/android.jar + Tauri/ZXing/androidx 스텁) 0 errors —
  MainActivity, QuickTileService, OrbOverlayService, VoicePlugin, CommandPlugin, PilotPlugin, PilotService, PilotRules

---

# CHANGES — 🪂 구름 다이브(음성으로 모든 앱 조종) 포팅 — clover PR #490 반영

`aa7230-max/clover` PR #490(`d5abaa8`)의 최신 Dive를 `tenhsy-max/grum-jarvis` 안드로이드 레이어로 옮겼어요.
목표: 자비스 뉴럴 오브 화면에서 말로 켜면(`다이브`), A42 공기계의 어떤 앱이든 말로 조종(번호표·누르기·스크롤·뒤로·홈·입력·앱 열기).
기존 Pilot(PilotService/AI 명령)은 건드리지 않아 충돌이 없어요.

## Added (Android Kotlin)
- `android/.../java/com/ultron/phone/DiveRules.kt` — 순수 Kotlin 규칙(clover DiveParse·DiveVoice·DiveFastPath·DiveSkill 이식):
  `triggerGoal`("다이브"·"다이브 모드"·"다이브: ○○"), `isStop`("다이브 그만"·"멈춰"), `route`(stop/answer/next/redirect/ignore),
  `goalFrom`, `silenceCount`/`endsAfterSilence`, `phase`/`phaseLabel`/`partialLabel`/`completeMessage`, `isYes`,
  `navKind`(뒤로·홈·스크롤), `appQuery`+`matchApp`(앱 별칭 36종), `typeCommand`("○○ 검색해"), `clickTarget`, `isCancel`,
  `autoScroll`, `showNumbers`/`hideNumbers`/`numberPick`("3번 눌러"·"삼 번 클릭"), `badgeSpots`(번호표가 겹치지 않게 흩어 놓는 자리), `sortOrder`.
- `android/.../DiveSafety.kt` — 순수 Kotlin 안전 장치(clover DiveSafety 이식): 설치·권한·비밀번호 패키지 차단,
  민감 입력칸(비밀번호·OTP·카드번호) 차단, 결제·송금 낱말 `blockedWord`, 되돌리기 어려운 동작 `needsConfirm`, `dangerousText`,
  로그 가림 `maskLog`/`logLine`.
- `android/.../DiveOverlay.kt` — 다이브 화면 창(상태 배지 `🎙️ 듣는 중 / 🪂 실행 중 · 탭 멈춤`, 🔢 번호 단추, 번호표 1..N, 노란 고리, 말풍선).
  **clover PR #490 교훈을 처음부터 반영**: 모든 창을 프로세스 전역 `object` 참조로만 관리(유령 배지 없음), `attach/detach`·`dismissAll`로
  서비스 `onDestroy/onUnbind` 에서 남김없이 정리, 다이브가 꺼지면 늦은 배지·번호표·고리 요청 무시, 번호표가 배지·손 단추 사각형과
  겹치면 그 번호는 건너뛰어 '탭 멈춤' 터치를 가로채지 않음, '탭 멈춤' 클릭 즉시 `DiveService.stopFromHud()` 로 그 자리에서 정리.
  창 종류는 `TYPE_ACCESSIBILITY_OVERLAY` 라 '다른 앱 위에 표시' 권한이 따로 필요 없음.
- `android/.../DiveService.kt` — `AccessibilityService`(라벨 "구름 자비스 다이브"): UI 트리 수집(창 여러 개, 45개 핵심 노드 JSON),
  번호표 띄우기/누르기, `click_node`·`tap`·`scroll`·`type_text`·`back`·`home`·`open_app` 실행, 연속 음성(SpeechRecognizer ko-KR + 부분 결과),
  TTS 질문, 구름(clover) 서버 `POST {base}/v1/dive/step` 스텝 루프(LiveCloverStore 의 구름 연결·열쇠 사용), 10분 세션 자동 종료,
  세대(gen) 카운터로 새 말=즉시 방향 전환·멈춤(HTTP 연결 끊기), 되돌리기 어려운 버튼은 주인 확인("네") 뒤에만, 2회 연속 침묵 시 종료.
- `android/.../DivePlugin.kt` — Tauri 플러그인 `plugin:ultrondive` (state·allow·start·stop): HUD 가 켜고 끄고 상태를 읽음(열쇠·화면 글자 반환 없음).
- `android/.../res/xml/dive.xml` — 접근성 설정(창 읽기·제스처·윈도우 검색).
- `android/.../src/test/java/com/ultron/phone/DiveRulesTest.kt` — JVM JUnit 17개(말 규칙·번호표 자리·안전 장치).
- `frontend/src/lib/dive.ts` (+ `dive.test.ts`) — `diveState`/`allowDive`/`startDive`/`stopDive`, `diveTrigger`(앱 안 음성 명령),
  `diveStatusLine`, 접근성 안내 문구. fetch·AbortSignal 없음(구형 WebView A42 안전 — PR #8 `anySignal` 원칙).

## Modified
- `AndroidManifest.xml` — `.DiveService` 등록(`BIND_ACCESSIBILITY_SERVICE`, `@xml/dive`).
- `res/values/strings.xml` — `dive_name`("구름 자비스 다이브")·`dive_about`.
- `QuickTileService.kt` — 다이브가 켜져 있으면 타일 탭 = 다이브 즉시 멈춤(PR #490 '타일 끄기'), 부제 "🪂 다이브 중 · 탭 멈춤".
- `OrbOverlayService.kt` — 오브 메뉴에 "🪂 다이브 (음성으로 앱 조종)" 추가(켜기/끄기, 접근성 꺼짐이면 설정 안내).
- `android/src-tauri/src/lib.rs`, `build.rs`, `capabilities/default.json` — `ultrondive` 플러그인 등록(state·allow·start·stop).
- `frontend/src/components/PhoneHud.tsx` — 독·추천 칩의 다이브 단추, 다이브 카드(접근성 안내 → 설정 열기 / 다이브 시작), 상태 문구.
- `frontend/src/pages/UltronPage.tsx` — 다이브 상태·`beginDive`/`endDive`/`tapDive`, `respond()` 에서 "다이브…" 말 명령 가로채기,
  앱 복귀 시 상태 새로고침, 다이브 중 앱 마이크 중복 방지, 설정 드로어 "🪂 구름 다이브" 필드셋(시작/멈춤/접근성 설정 열기).

## Verification
- `npx tsc -b` 통과 · `TZ=UTC npx vitest run` **54 files / 485 tests 통과**(기존 476 + dive 9) · `npm run build:tauri` 통과(번들 `AbortSignal.any` 0건)
- Kotlin `kotlinc`(android-36 + Tauri 스텁) 23파일 0 errors · JUnit **54/54 통과**(기존 37 + DiveRulesTest 17)

---

# CHANGES — 🔇 다이브 삑 소리 끄기 · 🎙️ 계속 음성 듣기 (2026-12-26)

실기기 제보(A42): *"다이브모드에서 켰다가 꺼질 때마다 소리가 나는거 없애고, 계속 음성모드 켜지게 — 4번 정도 일하고 못 알아들으면 자동으로 꺼져"*.

## Fixed (Android Kotlin)
- **삑 소리 끄기** (`DiveService.kt` · `DiveRules.ChimeGuard`): SpeechRecognizer 가 듣기를 시작·종료할 때마다 내는 시스템 삑 소리를
  듣기 시작(`startListening` → `onReadyForSpeech`)과 끝(`onEndOfSpeech` · `onResults` · `onError`) 바로 그 순간에만
  `STREAM_SYSTEM` · `STREAM_NOTIFICATION` · `STREAM_MUSIC` 을 `ADJUST_MUTE` → `ADJUST_UNMUTE` 로 잠시 잠가요.
  - `STREAM_MUSIC` 은 삑 소리가 미디어 스트림으로 나는 기기(구글 음성 서비스가 많은 기기)도 덮으려고 넣었고,
    **지금 음악·영상이 나고 있으면(`isMusicActive`) 건드리지 않고, TTS 로 말하는 중(`isSpeaking`)에는 절대 잠그지 않아요** — TTS 목소리·음악이 끊기면 안 돼요.
  - `STREAM_ALARM` · `STREAM_RING` · `STREAM_VOICE_CALL` 은 건드리지 않아요.
  - 이미 주인이 꺼 둔 스트림(`isStreamMute`)은 건드리지 않고, 내가 끈 것만 한 번만 되돌려요(`ChimeGuard.drainUnmute`).
  - 방해 금지(DND)에서 `adjustStreamVolume` 이 던지는 `SecurityException` 은 `runCatching` 으로 삼키고 실패한 스트림은 `muteFailed` 로 기억에서 빼요.
  - TTS 전(`speak`) · 멈춤(`end` → 300ms 뒤 복구) · 시작 실패 · 서비스 종료(`onDestroy`) 에 반드시 되돌려요.
  - `AndroidManifest.xml` 에 `MODIFY_AUDIO_SETTINGS`(설치 때 자동 허용, 창 없음) 추가.
  - 듣기 인텐트에 `EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS`(800) · `EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS`(1200) ·
    `EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS`(600) 힌트를 넣어 조용한 방에서 1초마다 껐다 켜지 않게 했어요.
- **계속 음성 듣기** (`DiveService.kt` · `DiveRules.kt`):
  - 말없음(`ERROR_NO_MATCH` · `ERROR_SPEECH_TIMEOUT`) → 절대 `stopNow()` 하지 않아요. `silenceBackoffMs`: 350 → 600 → 1000ms(상한).
    말소리(발화 시작·부분 결과·알아들은 발화)를 들으면 `heardSpeech()` 가 0으로 되돌리고, 다시 듣기는 250ms(`LISTEN_AFTER_SPEECH_MS`).
  - 일시 오류(네트워크·오디오·서버·클라이언트·바쁨·요청 과다·서버 끊김) → `errRetry > 4` 로 끄던 것을 없앴어요.
    `retryBackoffMs`: 500 → 1s → 2s → 4s → 5s(상한), `onReadyForSpeech`·발화 성공 때 `errRetry = 0`.
  - `stopNow()` 는 다시 들어도 소용없는 오류(`ERROR_INSUFFICIENT_PERMISSIONS` · `ERROR_LANGUAGE_NOT_SUPPORTED` · `ERROR_LANGUAGE_UNAVAILABLE`)와
    주인 멈춤("멈춰"/"다이브 그만" · '탭 멈춤' 배지 · 타일)에만 남겼어요.
  - `endsAfterSilence()` 는 항상 `false`(연속 음성 모드). `MAX_STEPS` · `MAX_GOAL_MS` 는 그대로 `enterStandby()` → 다음 말을 계속 들어요.

## Verification
- Kotlin `kotlinc` 24파일 0 errors · JUnit **66/66 통과**(기존 61 + 신규 5: silence backoff · retry backoff · 오류 분류 · ChimeGuard 2건)
- `npx tsc -b` 통과 · `TZ=UTC npx vitest run` **57 files / 549 tests 통과**(dive.test.ts 15 → 21)


---

# CHANGES — 🔇 다이브 완전 무음 — 삼성 One UI 타이밍 · 미디어/알림 · 연속 잠금 (2026-12-26)

실기기 제보(A42, `v1.0.4-b21`): *"말할 때마다 소리나는데"* — `설정 → 소리 및 진동 → 음량 → 시스템`을 0으로 내려도 들림.
→ `STREAM_SYSTEM` 이 아니라 `STREAM_MUSIC` · `STREAM_NOTIFICATION` 쪽으로 나는 비프음 + 이전 `ChimeGuard` 의 짧은 홀드(700/450/600/350ms) · `isMusicActive` 예외가 원인이었어요.

## Fixed (Android Kotlin)
- **연속 무음 유지** (`DiveService.kt` · `DiveRules.kt`):
  - `startListen()` ~ `onResults`/`onError` 처리 + `CHIME_GRACE_MS`(1500ms) 동안 `STREAM_SYSTEM` · `STREAM_NOTIFICATION` · `STREAM_MUSIC` 을 **연속으로 잠가요**.
    콜백마다 `holdChime()` 으로 만료 시각을 늘리고, `chimeTick`(250ms) 이 `listening` 동안 만료를 계속 미뤄요. 안전 타이머: 듣는 중인데 인식기 콜백이 `CHIME_LISTEN_WATCHDOG_MS`(8000ms) 없으면 스스로 풀어요.
  - 홀드 시간 확대: `CHIME_START_HOLD_MS=1800` · `CHIME_READY_HOLD_MS=1200` · `CHIME_STOP_HOLD_MS=1200` · `CHIME_RESULT_HOLD_MS=1000` + 결과·오류 뒤 `chimeAfterResultMs()`=2500ms.
  - **ADJUST_MUTE → setStreamVolume(..., 0, 0)**: `ADJUST_MUTE` 를 먼저 보내고, 실제 음량(`getStreamVolume`)이 아직 0 이 아니면(삼성 One UI 에서 무시되는 경우) `setStreamVolume(s, 0, 0)` 으로 내려요.
    잠그기 전 원래 음량을 `ChimeGuard` 에 백업하고, 복원 때 `ADJUST_UNMUTE` + `setStreamVolume(원래 음량, 0)` 으로 한 번만 되돌려요(`drainRestore`).
  - **TTS 중 절대 안 잠금**: `speak()` 맨 앞에서 `restoreChime()`(즉시 복원) → TTS 가 끝나 다시 듣기 시작할 때 `holdChime()` 이 다시 잠가요. `chimeTick` 도 `isSpeaking()` 이면 즉시 복원.
  - **미디어 예외 최소화**: `isMusicActive` 잔여(직전 비프음) · TTS 는 음악으로 치지 않고, 사용자가 실제로 음악·영상을 `MUSIC_BUSY_MS`(2000ms) 넘게 계속 재생 중일 때만 `STREAM_MUSIC` 을 건드리지 않아요.
  - `android.speech.extra.DICTATE_BEEP=false` extra 를 듣기 인텐트에 추가(지원 기기는 비프음 자체가 꺼져요 · 모르는 기기는 무시).
  - `STREAM_ALARM` · `STREAM_RING` · `STREAM_VOICE_CALL` 은 여전히 건드리지 않고, `onDestroy` · `end()`(300ms 덮은 뒤) · 시작 실패 시 반드시 복원.
- `DiveRules.ChimeGuard`: `shouldMute(stream, blocked, originalVolume)` · `drainRestore(): List<Pair<Int, Int>>` · `originalVolume(stream)` 추가(2-인자 `shouldMute` · `drainUnmute` 도 유지).

## Tests
- JUnit `DiveRulesTest` +4건(23 → 27): 원래 음량 백업·1회 복원 · 홀드 상수/grace · 연속 잠금/말하는 중 잠금 금지/연장 · 음악 예외(비프음 잔여 vs 진짜 재생)
- `npx tsc -b` 통과 · `TZ=UTC npx vitest run` 통과(dive.test.ts 갱신: 연속 잠금 · setStreamVolume 백업/복원 · DICTATE_BEEP extra)
- Kotlin `kotlinc` 24파일 0 errors · JUnit 통과

---

# CHANGES — 🎙️ 다이브 듣기 = AudioRecord + RMS VAD + 구름 받아쓰기 (/v1/transcribe) — SpeechRecognizer 삑 소리 원천 제거 (2026-12-26)

실기기 확정(A42, `v1.0.4-b23`): `STREAM_SYSTEM` · `STREAM_NOTIFICATION` · `STREAM_MUSIC` 3개를 연속 0으로 잠가도 소리가 났고,
사용자는 **"듣기 모드 켰을 때만"** 소리가 난다고 확정. 원인은 `DiveService.kt` 가 `SpeechRecognizer` 를 0.35~1초마다 무한 재시작하며
OS 시스템 비프음을 반복 재생한 것. → 듣기를 통째로 `AudioRecord` + VAD + 기존 구름 서버 무료 받아쓰기 창구로 바꿈.

## Changed (Android Kotlin)
- **새 `DiveAudioRules.kt`** (순수 Kotlin, android.* 없음 — JVM JUnit `DiveAudioRulesTest.kt` 17건):
  - `SAMPLE_RATE=16000` · `CHANNELS=1` · `BITS_PER_SAMPLE=16` · 20ms 프레임(320샘플/640바이트).
  - `DiveAudioVad`: RMS dBFS(`rmsDbfs`) · 배경 소음 바닥 자동 적응(내릴 땐 빠르게 0.30, 올릴 땐 천천히 0.03 · `ABS_MIN_DB=-50` · `MARGIN_DB=9`) ·
    시작 3프레임(60ms) 확인 · 무음 `SILENCE_END_MS=1100` 종료 · 최소 `MIN_SPEECH_MS=350` 미만 `TOO_SHORT` 로 버림 ·
    최대 `MAX_SPEECH_MS=12000` 에서 끊음 · 0.2초 미리 담기(preroll) · 꼬리 0.1초 유지 · 시작 직후 12프레임 워밍업(가장 조용한 프레임으로 소음 바닥 결정).
  - `wavFromPcm` (44바이트 RIFF/WAVE/fmt/data · 16kHz 모노 16bit in-memory WAV) · `pcm16Le` · `sttUrl({base}/transcribe)` ·
    `sttRequestBody({audio: data:audio/wav;base64,…, language: ko})` · `parseTranscript` · `parseSttError` · `sttBackoffMs`(4→12→30→60초).
- **새 `DiveAudioListener.kt`**: `AudioRecord`(VOICE_RECOGNITION → MIC 폴백, 16kHz 모노 PCM16) 연속 스트림을 캡처 스레드("grum-dive-audio")에서 읽어요.
  - 말소리 시작 → `onSpeechStart` · 발화 끝 → 그 구간만 in-memory WAV 로 만들어 `POST {base}/transcribe`(`Authorization: Bearer 열쇠`, 앱 설정의 구름 열쇠 그대로) →
    `onTranscript(text)`. 받아쓰는 동안 AudioRecord 버퍼에 쌓인 소리는 비워요.
  - TTS 로 말하는 중(`isSpeaking`)에는 프레임을 버리고 VAD 를 초기화해 자기 목소리 에코를 막아요(+ 말 끝나고 `SPEECH_RESUME_MS=300` 여유).
  - 일시 오류(네트워크·429 한도 등)는 `sttBackoffMs` 만큼 쉬었다가 다시 보내요(폭주 루프 없음 · 안내 1회). 열쇠 거부(401/403)·마이크 권한 없음·마이크 실패만 `onFatal`.
  - 열쇠·소리·받아쓴 글자는 로그에 남기지 않고, redirect 를 따르지 않아요.
- **`DiveService.kt`**:
  - `SpeechRecognizer` · `RecognitionListener` · `RecognizerIntent` · `startListening` · `cancelListening` · 무한 재시작 루프(`listenNow`/`startListen`/`onSilence`/`handleListenError`)를 **모두 삭제**.
  - `ensureListening()`: 구름 열쇠가 있으면 `DiveAudioListener.start()`(이미 들으면 그대로) — 없으면 소리 없는 안내 한 번 + 3초마다 조용히 열쇠 재확인(`keyPoll`), `SpeechRecognizer` 로 돌아가지 않음.
  - `onSpeechStart` → 배지 "말 듣는 중…" · `onTranscript` → 기존 `handleUtterance` · `onListenNotice` → 말풍선 안내 · `onListenFatal` → `stopNow`.
  - `handleUtterance`: 빈 글자/`ROUTE_IGNORE` 는 조용히 돌아가요(계속 듣기). `end()` · `onDestroy()` 에서 `stopAudioListener()` 로 마이크를 반드시 놓음.
  - **볼륨 강제 조작 코드 삭제**: `ChimeGuard` 사용 · `holdChime`/`tickChime`/`applyChime`/`restoreChime`/`releaseChimeSoon` · `musicWatch` · `ADJUST_MUTE` · `setStreamVolume` 모두 제거 — 이제 어떤 스트림도 음소거하지 않아요.
- **`DiveRules.kt`**: `ChimeGuard` · `CHIME_*` · `musicIsReallyPlaying`/`MUSIC_BUSY_MS` · `EXTRA_DICTATE_BEEP` · `ERR_*`/`isSilenceError`/`isFatalListenError` · `silenceBackoffMs`/`retryBackoffMs`/`silenceCount`/`endsAfterSilence` · `LISTEN_*_LENGTH_MS` 정리. `LISTEN_AFTER_SPEECH_MS=250` 만 유지.
- **`frontend/src/lib/dive.test.ts`**: 옛 삑 소리/ChimeGuard 단언을 새 듣기 구조(AudioRecord 연속 스트림 · VAD 규칙 · `/v1/transcribe` 호출 · SpeechRecognizer 부재 · TTS 중 프레임 무시)로 교체.
- `README-GRUM.md` 다이브 항목 갱신. `build.gradle.kts` · `.github/workflows/android-apk.yml` · 고정 서명 지문은 건드리지 않음.

## Tests / 검증
- Kotlin `kotlinc` 0 errors · JUnit **77/77 통과** (`DiveAudioRulesTest` 신규 17건: 설정·타이밍·RMS·PCM16LE·WAV 헤더·무음 무시·시작/끝/잘라내기·0.35초 미만 버림·12초 강제 종료·소음 적응·절대 하한·리셋·워밍업·STT URL/본문/글자/오류/백오프)
- `npx tsc -b` 통과 · `TZ=UTC npx vitest run` **57 files / 547 tests 통과**
