# 구름 자비스 (Grum Jarvis) — Phase 1 안내

`codeWithNitish01/OpenUltron` @ `ccca2bf` (Apache-2.0)를 포크해 만든 **로컬 전용·한국어 우선** Windows 비서입니다.
변경 목록은 `CHANGES-grum-jarvis.md`, 라이선스 원문은 `LICENSE`, 원 저작자 표시는 `NOTICE`에 있습니다.

## 무엇이 바뀌었나 (Phase 1)

| 항목 | 내용 |
|---|---|
| NVIDIA 404 제거 | 키 없는 NVIDIA NIM은 `health()`가 **False**(공개 `/v1/models` 200을 건강으로 보지 않음). `get_engine()`은 로컬 기본(`ollama`)이 죽어도 **클라우드로 조용히 넘어가지 않고** `None`(서버 종료)을 돌려줍니다. `NIM_HOST`가 없으면 NIM 자체를 프로브하지 않습니다. |
| 기본 모델 | `qwen3.5:2b/4b` 기본값 → **`gemma3:1b`** (약 0.8 GB, CPU에서 빠름, **텍스트 전용**). 화면 읽기는 `ULTRON_VISION_MODEL`을 직접 지정하기 전까지 꺼짐. |
| 한국어 기본 | HUD 언어 `ko-KR` 기본, 새 언어 팩 `src/ultron/languages/ko.json`(문구 검수 대기 표시), Whisper 다국어 `tiny`/`base` + `language=ko`, Edge TTS 기본 `ko-KR-HyunsuMultilingualNeural`. |
| 평문 비밀 제거 | 첫 설정은 클라우드 키·Gmail 앱 비밀번호·텔레그램 토큰·캘린더 ICS를 묻지도 저장하지도 않습니다. 설정 파일은 `~/.openjarvis/jarvis.env`(비밀로 보이는 이름은 읽기·쓰기 거부). Gmail/캘린더 툴 기본 꺼짐. |
| 유료·클라우드 차단 | `ALLOW_PAID=false`, `ULTRON_ALLOW_CLOUD=0` 기본. 유료 제공자(OpenAI·Claude·DeepSeek·GLM 등)와 클라우드 뇌는 명시적으로 켤 때만 동작. |
| 라이선스 | `LICENSE` 원문 유지, `NOTICE` 머리에 포크·변경 요약, `CHANGES-grum-jarvis.md`에 수정 파일 목록. |

## 안전 기본값 (환경 변수)

| 변수 | 기본 | 뜻 |
|---|---|---|
| `ALLOW_PAID` | `false` | `true`일 때만 유료 제공자(OpenAI·Claude·DeepSeek·GLM·Atlas·MiniMax) 호출 |
| `ULTRON_ALLOW_CLOUD` | `0` | `1`일 때만 뇌가 클라우드/OmniRoute를 시도 (아니면 로컬 Ollama만) |
| `ULTRON_ALLOW_KEY_FILE` | `0` | `1`일 때만 옛 평문 `cloud-keys.env` 읽기 (비밀 줄 포함) |
| `ULTRON_ENABLE_GMAIL` | `0` | `1`일 때만 Gmail 툴과 `GMAIL_APP_PASSWORD` 사용 |
| `ULTRON_ENABLE_GOOGLE` | `0` | `1`일 때만 캘린더 ICS 사용 |
| `ULTRON_DISABLE_PILOT` | `1` (jarvis.env에 기록) | 데스크톱 자동조작 Pilot은 끄는 것을 기본으로 기록 |
| `OMNIROUTE_LOCAL_FALLBACK` | `gemma3:1b` | 로컬 답변 모델 |
| `ULTRON_STT_LANGUAGE` | `ko` | 데스크톱 Whisper 언어 |
| `ULTRON_VISION_MODEL` | (빈 값) | 화면 읽기 모델. gemma3:1b는 이미지를 못 읽으므로 비워 둠 |
| `ULTRON_VOICE` | `ko-KR-HyunsuMultilingualNeural` | Edge TTS 목소리 |

설정 파일 `~/.openjarvis/jarvis.env`에는 **비밀 아닌 값만** 들어갑니다(키·토큰·비밀번호 이름은 거부).

## Windows 노트북에 적용하기

이 작업 환경에서는 푸시하지 않았습니다. 아래는 노트북에서의 적용 절차입니다.

### 1) 저장소 준비 (`@tenhsy-max/grum-jarvis`)

```powershell
cd $HOME
git clone https://github.com/tenhsy-max/grum-jarvis.git grum-jarvis   # 아직 비어 있으면 아래처럼 원격 추가
cd grum-jarvis
# 이미 다른 폴더에서 작업했다면:
# git remote add origin https://github.com/tenhsy-max/grum-jarvis.git
# git remote add upstream https://github.com/codeWithNitish01/OpenUltron.git

# 이번 작업 결과(패치)를 받아 적용하는 경우:
git clone https://github.com/codeWithNitish01/OpenUltron.git grum-jarvis
cd grum-jarvis
git checkout -b feat/grum-jarvis-phase1
git apply ..\grum-jarvis-phase1.patch
git remote add origin https://github.com/tenhsy-max/grum-jarvis.git
git remote add upstream https://github.com/codeWithNitish01/OpenUltron.git
git push -u origin feat/grum-jarvis-phase1
```

### 2) Ollama와 모델

```powershell
# Ollama 설치: https://ollama.com/download
ollama serve
ollama pull gemma3:1b
ollama list          # gemma3:1b 확인
```

> gemma3:1b는 Google의 Gemma 약관(Terms of Use)을 따릅니다.

### 3) 의존성 설치·실행

```powershell
cd $HOME\grum-jarvis
uv sync --extra desktop --extra voice --extra ultron-desktop --extra browser
cd frontend; npx -y npm@11.19.0 install; cd ..
uv run ultron serve --port 8011
# 정상: Ollama가 떠 있으면 로컬 엔진으로 시작. Ollama가 꺼져 있으면
# "No inference engine available ... 로컬 엔진(Ollama)을 켜세요"로 즉시 종료 (NVIDIA로 안 감)
```

HUD(또는 `Start Ultron.cmd`)를 켜고 Settings에서 **Brain = 로컬 (gemma3:1b)**, **Language = 한국어**인지 확인합니다.
첫 설정은 `uv run ultron ...` 또는 `Start Ultron.cmd --setup`에서 진행되며 `%USERPROFILE%\.openjarvis\jarvis.env`를 만듭니다.

### 4) 기존 노트북의 평문 비밀 정리 (1회, 원본 백업 후)

```powershell
$c="$HOME\.openjarvis"
Get-Content "$c\cloud-keys.env" | Select-String -Pattern "KEY=|PASSWORD|TOKEN|ICS"   # 무엇이 평문인지 확인
Copy-Item "$c\cloud-keys.env" "$c\cloud-keys.env.bak-$(Get-Date -Format yyyyMMddHHmm)"
$keep='^(OLLAMA_HOST|OMNIROUTE_LOCAL_FALLBACK|ULTRON_VISION_MODEL|ULTRON_STT_LANGUAGE|ULTRON_REPLY_LANGUAGE|ULTRON_VOICE|ULTRON_ALLOW_CLOUD|ALLOW_PAID|PC|PC_MODEL|ULTRON_DISABLE_PILOT|ULTRON_CREATOR|ULTRON_HOME_CITY|#)'
(Get-Content "$c\cloud-keys.env") | Where-Object { $_ -match $keep -or $_ -match '^\s*#' } | Set-Content "$c\jarvis.env"
Remove-Item "$c\cloud-keys.env","$c\credentials.toml","$c\phone.key" -ErrorAction SilentlyContinue
Select-String -Path "$c\jarvis.env" -Pattern 'KEY=|PASSWORD|TOKEN'   # 0줄이어야 함
```

### 5) 확인 명령

```powershell
# 단위 테스트
uv run pytest -q tests/test_language_packs.py tests/test_desktop_language.py tests/engine/test_nim.py tests/engine/test_discovery.py tests/test_grum_jarvis_gates.py tests/test_first_run.py tests/core/test_recommend_model.py tests/test_launcher.py

# 404 회귀: 서버 엔진이 ollama/gemma3:1b인지
uv run ultron doctor
Invoke-RestMethod http://127.0.0.1:8000/v1/chat/completions -Method Post -ContentType 'application/json' `
  -Body '{"model":"gemma3:1b","messages":[{"role":"user","content":"한 문장으로 인사해"}],"stream":false}' | ConvertTo-Json -Depth 5
```

## 다음 단계 (Phase 2·3, 이번 범위 밖)

- Phase 2: clover `grum-worker` `PC=1` 브리지와 루프백 `/v1/grum/pc` 연동.
- Phase 3: Pilot 안전 화이트리스트(셸 앱 차단, 보호 창 가드, 한국어 위험 단어 확인).

---

## B안 — 구름 자비스 안드로이드 앱 (한글화 · 구름 연결 · PersonaPlex 원리)

### 앱 정보
| 항목 | 값 |
|---|---|
| 표시 이름 | **구름 자비스** (`strings.xml`), Tauri productName `Grum Jarvis` |
| applicationId | `com.seacat.grumjarvis` — 원본 `Ultron` 앱과 나란히 공존 (namespace는 `com.ultron.phone` 유지) |
| 기본 언어/음성 | `ko-KR` (`한국어 (대한민국)`), Whisper/STT `ko`, Edge TTS `ko-KR-HyunsuMultilingualNeural` |
| 기본 두뇌 | 로컬 `gemma3:1b` + 무료 키(OpenRouter·NVIDIA·Google) + 구름(clover) |
| 유료 API | `ALLOW_PAID=false`, `VITE_ALLOW_PAID` 미설정 → 유료 경로는 켜기 전까지 동작하지 않음 |

### 구름(clover) 연결 (API 키 하드코딩 없음)
설정 → **구름(clover)·다른 AI 연결 (고급)** → **구름(clover) 프리셋 맞추기** →
**API 키(구름 열쇠)를 직접 입력** → **저장** → **연결 확인**.

- 주소 `https://si-character-server.seacat.workers.dev/v1` (OpenAI 호환 `/chat/completions`, SSE)
- 모델 `grum`, 인증 `Authorization: Bearer <사용자가 입력한 키>` (clover Worker의 `GLASSES_API_KEY` 또는 파생 `gk_…` 열쇠)
- 구름 주소는 무료 경로로 다뤄지므로 유료 스위치 없이 답합니다. 키는 휴대폰 vault(`cloudKey`)에만 저장됩니다.
- **선행 조건 (clover 쪽 1줄)**: 앱의 WebView 출처 `http://tauri.localhost`가 clover Worker의
  `CORS_ORIGINS`(`server/src/index.js`)에 있어야 브라우저 응답이 허용됩니다. 별도 PR로 준비했습니다.

### PersonaPlex 원리 3종 (모델·설치·유료 없음 — 원리만)
| 원리 | 반영 |
|---|---|
| ① 풀듀플렉스 | 설정 `풀듀플렉스`(기본 켜짐). 듣기/말하기 상태를 분리 — 휴대폰 `phoneEarLoop`이 `thinking`·`speaking` 중에도 계속 듣고, Android 인식기의 부분 결과(`onPartial`)를 받습니다. |
| ② 즉시 끼어들기 | 말하는 중 사용자가 정말 말을 걸면(정지어 또는 한국어 포함 barge-in 판별) **TTS만 즉시 중단(`hush`)** → 남은 답변 취소 → 방금 말한 문장을 새 질문으로 받습니다. 인식기는 끊지 않아 새 문장을 그대로 듣습니다. |
| ③ 역할·목소리 프롬프트 | 설정 **역할**(구름 자비스 비서 / 친한 친구 / 코칭 파트너) + **말투**(차분/따뜻/활기) → 시스템 프롬프트, **말 속도·높낮이** → TTS(`SpeechSynthesisUtterance` / Android TTS `setSpeechRate`·`setPitch`)에 반영. 역할/말투를 바꾸면 권장 음성 값이 함께 맞춰집니다. |

### Android APK 빌드 (무료)
**① GitHub Actions (자동)** — `.github/workflows/android-apk.yml`
테스트 저장소 `tenhsy-max/grum-jarvis`는 공개라서 표준 러너가 무료입니다.
Actions 탭 → **Android APK (구름 자비스)** → *Run workflow*(또는 main에 push) → 산출물 `grum-jarvis-apk` (debug, arm64-v8a)

**② 노트북에서 한 줄 빌드** (JDK 17, Android SDK platform 37·build-tools 37·NDK 27, Rust Android targets 필요)
```powershell
cd frontend; npm ci; npm run build:tauri; cd ..\android
..\frontend\node_modules\.bin\tauri android build --apk --debug --target aarch64
# APK: android\src-tauri\gen\android\app\build\outputs\apk\**
```

---

## 🪂 구름 다이브 — 말로 모든 앱 조종 (A42 '구름집')

clover PR #490의 최신 Dive를 자비스에 옮겼습니다.

1. **한 번만 허용**: Android 설정 → 접근성 → **구름 자비스 다이브** 켜기
   (설정 → 🪂 구름 다이브 → *Android 접근성 설정 열기* 버튼, 또는 오브 메뉴/다이브 카드의 안내).
2. **켜기**: 자비스 HUD 독의 다이브 단추(손가락 아이콘) · 추천 칩 "다이브: 음성으로 앱 조종" · 오브 메뉴 "🪂 다이브" ·
   또는 자비스에게 **"다이브"** 라고 말하기.
3. **말로 조종** (다른 앱으로 가서 말해도 됩니다):
   - 즉시: "유튜브 켜줘" · "뒤로" · "홈" · "스크롤 내려" · "날씨 검색해" · "번호 보여줘" → "3번 눌러" · "취소"
   - AI 단계(구름 clover `/v1/dive/step`, 앱 설정의 구름 열쇠 사용): 그 밖의 모든 목표 — "유튜브에서 잔잔한 재즈 틀어줘" 등
   - 화면에는 상태 배지 **🎙️ 듣는 중 / 🪂 실행 중 · 탭 멈춤**, 🔢 번호 단추, 누를 자리의 노란 고리가 떠요.
4. **멈춤**: 배지 **탭 멈춤** 누르기 · **"멈춰" / "다이브 그만"** · 상단 빠른 설정의 구름 자비스 타일(다이브 중엔 탭=멈춤).
   질문이나 확인 없이 10분이 지나면 자동 종료돼요.
   - **계속 듣기 (AudioRecord + VAD)**: `SpeechRecognizer` 를 0.35~1초마다 다시 켜지 않아요.
     `AudioRecord`(16kHz 모노 PCM16) **연속 스트림**을 열고 RMS 에너지 VAD(`DiveAudioVad`)로 말소리 구간만 잘라요
     (배경 소음 자동 적응 · 말소리 시작 3프레임 확인 · 무음 1.1초에 끝 · 최소 0.35초 미만은 버림 · 최대 12초에서 끊음 · 첫 자음을 살리는 0.2초 미리 담기).
     말소리가 없거나 받아쓰기가 잠깐 안 돼도 다이브는 스스로 꺼지지 않고 계속 들어요(받아쓰기 실패는 4→12→30→60초 백오프).
   - **삑 소리 없음**: OS 의 `SpeechRecognizer` 삑 소리 자체가 없어요 — 시스템·알림·미디어 음량을 잠그거나 건드리지 않습니다.
     TTS 로 말하는 동안에는 마이크 프레임을 버려 자기 목소리 에코를 막아요(음소거 아님, 말 끝나고 0.3초 여유).
   - **받아쓰기**: 말소리 구간만 in-memory WAV(16kHz 모노 16bit)로 만들어 구름(clover) 서버의 기존 무료 창구
     `POST {base}/transcribe` (앱 설정의 구름 열쇠 · `Authorization: Bearer`)로 보내요. 파일로 저장하지 않아요.
     구름 열쇠가 없으면 소리 없는 안내만 띄우고 3초마다 열쇠를 조용히 확인해요(무한 재시작 루프 없음).
5. **안전**: 설치·권한·비밀번호 화면은 멈추고 직접 하도록 안내 · 결제/송금 낱말 버튼은 누르지 않음 ·
   보내기·삭제·주문 같은 되돌리기 어려운 버튼은 "네"라고 확인해야 한 번 누름 · 비밀번호 칸 입력 안 함.
