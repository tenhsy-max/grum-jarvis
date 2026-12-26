package com.ultron.phone

import kotlin.math.abs
import kotlin.math.hypot

/**
 * 🪂 구름 다이브 규칙 — Android에 기대지 않는 순수 Kotlin (JVM 시험: DiveRulesTest.kt).
 *
 * `aa7230-max/clover` PR #490(`d5abaa8`)의 DiveParse · DiveVoice · DiveFastPath · DiveSkill 가운데
 * 폰 안에서 서버 왕복 없이 곧바로 끝낼 수 있는 말 알아듣기와 번호표 자리만 옮겼어요.
 *  - "다이브" · "다이브 모드" · "다이브: ○○" → 시작과 목표 (triggerGoal)
 *  - "다이브 그만" · "멈춰" → 종료 (isStop)
 *  - 듣기 상태 전이: stop / answer / next / redirect / ignore (route)
 *  - 즉시 명령: 뒤로·홈·스크롤 / ○○ 켜줘(앱 열기) / ○○ 검색해(입력) / 번호 보여줘 / 3번 눌러
 * 확신이 없으면 null·0 을 돌려줘서 DiveService 의 AI 단계(/v1/dive/step)가 이어서 판단해요.
 */
object DiveRules {
    /** 한 세션 10분 뒤 자동 종료 (clover DiveSafety.SESSION_MS). */
    const val SESSION_MS = 10L * 60L * 1000L
    const val MAX_STEPS = 24
    const val MAX_GOAL_MS = 3L * 60L * 1000L
    const val MAX_TARGETS = 40

    const val ROUTE_IGNORE = "ignore"
    const val ROUTE_STOP = "stop"
    const val ROUTE_ANSWER = "answer"
    const val ROUTE_NEXT = "next"
    const val ROUTE_REDIRECT = "redirect"

    fun clean(s: String?, max: Int): String {
        if (s == null) return ""
        val t = s.replace(Regex("\\s+"), " ").trim()
        return if (t.length > max) t.substring(0, max) else t
    }

    private fun firstLine(goal: String?): String = goal?.split('\n')?.firstOrNull()?.trim().orEmpty()

    // ───────────── 시작·종료 말 (clover DiveParse · DiveVoice) ─────────────

    private val STOP = Regex(
        "^\\s*(?:(?:구름\\s*)?다이브\\s*(?:를\\s*)?(?:그만(?:해|둬|하기)?|끝(?:내|내기)?|종료(?:해|하기)?|멈춰(?:\\s*줘|\\s*주세요)?|중지(?:해)?|정지(?:해)?)\\s*[.!?~]*\\s*$" +
            "|(?:그만|그만해|그만둬|그만하기|멈춰|멈춰\\s*줘|멈춰\\s*주세요|중지|정지)\\s*[.!?~]*\\s*$)"
    )

    /** "다이브 그만" · "다이브 끝" · "그만해" · "멈춰" 같은 짧은 종료 말. */
    fun isStop(text: String?): Boolean {
        val s = text?.trim().orEmpty()
        return s.isNotEmpty() && STOP.matches(s)
    }

    /** "다이브 켜줘" 처럼 목표 없이 켜기만 하는 말. */
    private val START_ONLY = setOf("켜줘", "켜", "시작", "시작해", "시작해줘", "시작할게", "on", "start")
    private val LEAD_PUNCT = Regex("^[\\s:,\\-!]+")

    /**
     * 다이브 시작 명령이면 목표(빈 문자열 = 목표 없이 켜기만)를, 아니면 null.
     * - "다이브 설정에서 Wi-Fi 켜 줘" · "구름 다이브: 사진 보내 줘" → 목표
     * - "다이브" · "다이브 모드" · "다이브 켜줘" → ""
     * - "다이브를 해줘" · "다이브영상" 처럼 모드 명령이 아니면 null
     */
    fun triggerGoal(text: String?): String? {
        if (text == null) return null
        val s = text.replace(Regex("\\s+"), " ").trim()
        if (s.isEmpty()) return null
        for (h in arrayOf("구름 다이브", "다이브 모드", "다이브")) {
            if (!s.startsWith(h)) continue
            if (s.length == h.length) return ""
            val n = s[h.length]
            if (n == ' ' || n == ':' || n == ',' || n == '-' || n == '!' || n == '\t') {
                var rest = LEAD_PUNCT.replace(s.substring(h.length), "").trim()
                if (h == "다이브" && rest.startsWith("모드")) rest = LEAD_PUNCT.replace(rest.substring(2), "").trim()
                return if (rest.replace(" ", "") in START_ONLY) "" else rest
            }
            // "다이브모드"처럼 붙여 쓴 경우
            if (h == "다이브" && s.startsWith("다이브모드")) {
                val rest = LEAD_PUNCT.replace(s.substring("다이브모드".length), "").trim()
                return if (rest.replace(" ", "") in START_ONLY) "" else rest
            }
            // "다이브를", "다이브가" … 조사가 붙거나 다른 말이 붙으면 보통 명사로 본다
            return null
        }
        return null
    }

    /** 말을 알아들었을 때 지금 상태에 맞는 다음 동작. TTS 로 읽는 동안(speaking)에는 자기 목소리를 무시해요. */
    fun route(text: String?, active: Boolean, standby: Boolean, waiting: Boolean, speaking: Boolean): String {
        if (speaking) return ROUTE_IGNORE
        val s = text?.trim().orEmpty()
        if (s.isEmpty() || !active) return ROUTE_IGNORE
        if (isStop(s)) return ROUTE_STOP
        if (waiting) return ROUTE_ANSWER
        if (standby) return ROUTE_NEXT
        return ROUTE_REDIRECT
    }

    /** 다음 목표 말에서 '다이브 …' 같은 시작 말을 뗀다. "다이브"만 → "". */
    fun goalFrom(text: String?): String {
        val s = clean(text, 800)
        if (s.isEmpty()) return ""
        return triggerGoal(s) ?: s
    }

    // ───────────── 연속 음성 듣기 · 삑 소리 끄기 규칙 ─────────────
    // 실기기 제보(2026-12-26): "다이브모드에서 켰다가 꺼질 때마다 소리가 나는거 없애고,
    // 계속 음성모드 켜지게 — 4번 정도 일하고 못 알아들으면 자동으로 꺼져"
    //  → 말이 없거나 일시 오류가 이어져도 다이브는 스스로 꺼지지 않아요. 다시 듣는 간격만 천천히 늘려요.

    /** 말을 못 알아들었을 때(ERROR_NO_MATCH · ERROR_SPEECH_TIMEOUT) 다시 듣기까지 간격: 350 → 600 → 1000ms(상한). */
    fun silenceBackoffMs(consecutive: Int): Long = when {
        consecutive <= 1 -> 350L
        consecutive == 2 -> 600L
        else -> 1000L
    }

    /** 말소리를 들은(부분 결과 포함) 바로 뒤 다시 듣기까지 간격 — 바로 듣는 느낌을 지켜요. */
    const val LISTEN_AFTER_SPEECH_MS = 250L

    /** 일시 오류(네트워크·오디오·서버·바쁨 등) 재시도 간격: 500 → 1000 → 2000 → 4000 → 5000ms(상한). */
    fun retryBackoffMs(retry: Int): Long = when {
        retry <= 1 -> 500L
        retry == 2 -> 1000L
        retry == 3 -> 2000L
        retry == 4 -> 4000L
        else -> 5000L
    }

    // android.speech.SpeechRecognizer 오류 번호와 같은 값 — Android 없이 JUnit 으로 시험하려고 적어 둬요.
    const val ERR_NETWORK_TIMEOUT = 1
    const val ERR_NETWORK = 2
    const val ERR_AUDIO = 3
    const val ERR_SERVER = 4
    const val ERR_CLIENT = 5
    const val ERR_SPEECH_TIMEOUT = 6
    const val ERR_NO_MATCH = 7
    const val ERR_RECOGNIZER_BUSY = 8
    const val ERR_INSUFFICIENT_PERMISSIONS = 9
    const val ERR_TOO_MANY_REQUESTS = 10
    const val ERR_SERVER_DISCONNECTED = 11
    const val ERR_LANGUAGE_NOT_SUPPORTED = 12
    const val ERR_LANGUAGE_UNAVAILABLE = 13

    /** 가만히 있어서 못 알아들은 오류 — 다이브를 끄지 않고 천천히 다시 들어요. */
    fun isSilenceError(error: Int): Boolean = error == ERR_NO_MATCH || error == ERR_SPEECH_TIMEOUT

    /** 다시 들어도 소용없는 오류 — 이때만 다이브 듣기를 멈춰요(마이크 권한 없음·한국어 인식 없음). */
    fun isFatalListenError(error: Int): Boolean =
        error == ERR_INSUFFICIENT_PERMISSIONS || error == ERR_LANGUAGE_NOT_SUPPORTED || error == ERR_LANGUAGE_UNAVAILABLE

    /** 연속으로 말을 못 알아들은 횟수. 다시 듣는 간격을 늘리는 데만 쓰고, 이 값으로 다이브를 끄지 않아요. */
    fun silenceCount(prev: Int): Int = maxOf(0, prev) + 1

    /** 말이 없어도(대기·질문 중이어도) 다이브는 스스로 꺼지지 않아요 — 예전 "2회 연속 침묵이면 종료" 정책을 없앴어요. */
    fun endsAfterSilence(consecutive: Int, awaitingUser: Boolean): Boolean = false

    // 듣기 인텐트의 문장 끝(endpointer) 힌트 — 조용한 방에서 1초마다 껐다 켜지 않게 여유를 둬요.
    // (음성 인식기·기기에 따라 무시될 수 있어요)
    const val LISTEN_MIN_LENGTH_MS = 800
    const val LISTEN_COMPLETE_SILENCE_MS = 1200
    const val LISTEN_POSSIBLY_COMPLETE_SILENCE_MS = 600

    /** 비프음 관련 알려진(비공개) extra — 지원하는 인식기(구글 음성 서비스 등)에선 시작·종료 비프음이 꺼져요. 모르는 기기는 그냥 무시해요. */
    const val EXTRA_DICTATE_BEEP = "android.speech.extra.DICTATE_BEEP"

    // 삑 소리(알림음) 잠금 시간 — 삼성 One UI(갤럭시 A42) 실기기 제보(2026-12-26 "말할 때마다 소리나는데") 뒤로
    // 실제 비프음이 콜백보다 늦게 나는 기기까지 덮도록 넉넉하게 잡았어요.
    // 듣는 동안(startListen ~ onResults/onError + CHIME_GRACE_MS)에는 계속 이어서 잠그고(chimeTick),
    // TTS 로 말하기 전(speak) · 멈춤(end) · 서비스 종료(onDestroy)에는 반드시 되돌려요.
    const val CHIME_START_HOLD_MS = 1800L
    const val CHIME_READY_HOLD_MS = 1200L
    const val CHIME_STOP_HOLD_MS = 1200L
    const val CHIME_RESULT_HOLD_MS = 1000L
    /** 결과·오류 콜백 처리 뒤에도 이만큼 더 덮어요 — 다음 듣기가 시작되기 전 갭의 삑까지 막아요. */
    const val CHIME_GRACE_MS = 1500L
    /** 듣는 동안 잠금을 잇는 심장 박동 간격. */
    const val CHIME_TICK_MS = 250L
    /** 듣는 중인데 인식기 콜백이 이만큼 없으면(멈춘 인식기 등) 안전하게 잠금을 스스로 풀어요. */
    const val CHIME_LISTEN_WATCHDOG_MS = 8000L
    /** isMusicActive 가 이만큼 넘게 계속 켜져 있어야 '사용자가 진짜 음악을 듣는 중'으로 봐요 — 비프음 잔여·TTS 는 짧거나 걸러져요. */
    const val MUSIC_BUSY_MS = 2000L
    /** 백업한 원래 음량을 모를 때 표시. */
    const val VOLUME_UNKNOWN = -1

    /** 결과·오류 콜백 뒤 잠금 유지 시간 = 결과 홀드 + 여유(다음 듣기 시작 전 갭까지 덮어요). */
    fun chimeAfterResultMs(): Long = CHIME_RESULT_HOLD_MS + CHIME_GRACE_MS

    /**
     * 지금 잠금을 유지할 때인가 — 다이브가 켜져 있고 TTS 로 말하는 중이 아니며,
     * 듣고 있거나(listening) 잠금 만료(holdUntil) 전일 때.
     */
    fun chimeShouldHold(active: Boolean, speaking: Boolean, listening: Boolean, holdUntil: Long, now: Long): Boolean =
        active && !speaking && (listening || now < holdUntil)

    /** 듣는 중이면 잠금 만료 시각을 지금부터 CHIME_READY_HOLD_MS 뒤로 계속 미뤄요. 아니면 그대로. */
    fun chimeExtendUntil(now: Long, holdUntil: Long, listening: Boolean): Long =
        if (listening) maxOf(holdUntil, now + CHIME_READY_HOLD_MS) else holdUntil

    /** isMusicActive 가 MUSIC_BUSY_MS 넘게 계속 켜져 있어야 '사용자가 진짜 음악을 듣는 중' — 비프음 잔여는 이보다 짧아요. */
    fun musicIsReallyPlaying(active: Boolean, activeForMs: Long): Boolean = active && activeForMs >= MUSIC_BUSY_MS

    /**
     * 삑 소리를 잠그는 동안의 상태 기계 — AudioManager 없이 시험하는 순수 Kotlin.
     * 실제 음량 조절(ADJUST_MUTE → setStreamVolume(0), 복원)은 DiveService 가 하고, 여기서는
     * "내가 잠근 것만, 한 번만, 원래 음량 그대로 되돌린다"는 짝만 지켜요.
     * - streams 에 넘긴 스트림(예: STREAM_SYSTEM · STREAM_NOTIFICATION · STREAM_MUSIC)만 잠글 수 있어요.
     *   STREAM_ALARM · STREAM_RING · STREAM_VOICE_CALL 은 넣지 않아요.
     * - 이미 주인이 꺼 둔 스트림이나 지금 소리가 나고 있는 스트림(blocked)은 건드리지 않아요 —
     *   나중에 되돌리며 주인 설정을 켜 버리거나 듣던 소리를 끊으면 안 돼요.
     * - 잠그지 못한 스트림(방해 금지 DND 등)은 muteFailed 로 빼요.
     * - drainRestore / drainUnmute 는 한 번만 돌려줘요(두 번 불러도 두 번 풀지 않아요).
     */
    class ChimeGuard(val streams: List<Int>) {
        /** 잠근 스트림 → 잠그기 전 사용자 음량(VOLUME_UNKNOWN = 모름). 잠근 순서를 지켜요. */
        private val muted = LinkedHashMap<Int, Int>()

        /** true 면 지금 잠글 것. blocked(주인이 이미 꺼 둠 · 진짜 음악 재생 중)이면 false. 원래 음량은 모름으로 기록해요. */
        fun shouldMute(stream: Int, blocked: Boolean): Boolean = shouldMute(stream, blocked, VOLUME_UNKNOWN)

        /** true 면 지금 이 스트림을 잠글 것. originalVolume 은 내가 건드리기 전 사용자 음량(setStreamVolume 복원용). */
        fun shouldMute(stream: Int, blocked: Boolean, originalVolume: Int): Boolean {
            if (stream !in streams) return false
            if (blocked) return false
            if (muted.containsKey(stream)) return false
            muted[stream] = originalVolume
            return true
        }

        /** 잠그지 못했어요 → 기억에서 빼서 나중에 엉뚱하게 풀지 않게 해요. */
        fun muteFailed(stream: Int) {
            muted.remove(stream)
        }

        /** 되돌릴 (스트림, 원래 음량) 목록. 돌려주면 기억이 비워져요 — 두 번 불러도 한 번만 복원해요. */
        fun drainRestore(): List<Pair<Int, Int>> {
            if (muted.isEmpty()) return emptyList()
            val out = muted.entries.map { it.key to it.value }
            muted.clear()
            return out
        }

        /** 되돌릴 스트림 목록. 돌려주면 기억이 비워져요(원래 음량은 drainRestore 로 받아요). */
        fun drainUnmute(): List<Int> = drainRestore().map { it.first }

        /** 지금 잠가 둔 스트림이 있나. */
        fun isHolding(): Boolean = muted.isNotEmpty()

        fun holds(stream: Int): Boolean = muted.containsKey(stream)

        /** 잠그기 전 기억해 둔 원래 음량. 모르면 VOLUME_UNKNOWN. */
        fun originalVolume(stream: Int): Int = muted[stream] ?: VOLUME_UNKNOWN
    }

    /** "off" · "running" · "listening" */
    fun phase(active: Boolean, standby: Boolean, waiting: Boolean): String = when {
        !active -> "off"
        standby || waiting -> "listening"
        else -> "running"
    }

    /** HUD 배지에 보여 줄 말. */
    fun phaseLabel(phase: String): String = when (phase) {
        "listening" -> "🎙️ 듣는 중"
        "running" -> "🪂 실행 중"
        else -> ""
    }

    /** 말하는 중 부분 인식 글자를 배지에 짧게 보여 줄 한 줄(빈 값이면 ""). */
    fun partialLabel(partial: String?, max: Int = 18): String {
        val s = clean(partial, if (max <= 0) 18 else max)
        return if (s.isEmpty()) "" else "듣는 중: $s"
    }

    /** 한 목표가 끝났을 때: 짧게 완료를 알리고 다음 말을 이어서 듣게 한다. */
    fun completeMessage(summary: String?): String {
        val s = clean(summary, 110)
        if (s.isEmpty() || s == "다 됐어." || s == "다 됐어") return "완료! 다음 뭐 할까요?"
        return "완료! $s 다음 뭐 할까요?"
    }

    /** 되돌리기 어려운 동작 확인 창에서 "네"라고 답했나. */
    fun isYes(text: String?): Boolean {
        val n = norm(text)
        if (n.isEmpty()) return false
        if (n in setOf("네", "예", "응", "어", "해줘", "해", "눌러", "눌러줘", "좋아", "확인", "그래", "당연", "ㅇㅇ", "yes", "ok", "okay", "sure")) return true
        return n.startsWith("네") || n.startsWith("예") || n.startsWith("응") || n.startsWith("눌러") || n.startsWith("해줘") || n == "그래"
    }

    // ───────────── 로컬 즉시 명령 (clover DiveFastPath) ─────────────

    /** 소문자·글자·숫자만 남긴 비교용 정규화. */
    fun norm(s: String?): String {
        if (s == null) return ""
        val out = StringBuilder(s.length)
        for (c in s.lowercase()) if (c.isLetterOrDigit()) out.append(c)
        return out.toString()
    }

    private val NAV: Map<String, String> = HashMap<String, String>().apply {
        for (s in listOf(
            "뒤로", "뒤로가", "뒤로가기", "뒤로가줘", "뒤로가기해줘", "뒤로가기해", "뒤로돌아가", "뒤로돌아가줘", "뒤로돌아가기", "back", "뒤",
            "이전", "이전으로", "이전으로가", "이전으로가줘", "이전화면", "이전화면으로", "이전화면으로가", "이전화면으로가줘",
            "전화면", "전화면으로", "전화면으로가", "돌아가", "돌아가줘", "돌아가기", "돌아가줄래", "돌아가봐",
        )) put(s, "back")
        for (s in listOf("홈", "홈으로", "홈화면", "홈화면으로", "바탕화면", "바탕화면으로", "홈으로가", "홈으로가줘", "초기화면", "초기화면으로", "home")) put(s, "home")
        for (s in listOf(
            "내려", "내려줘", "아래로", "아래로내려", "아래로내려줘", "아래로스크롤", "스크롤내려", "스크롤내려줘", "스크롤다운", "아래",
            "밑으로", "밑으로내려", "down", "scrolldown", "스크롤아래",
        )) put(s, "scroll_down")
        for (s in listOf("올려", "올려줘", "위로", "위로올려", "위로스크롤", "스크롤올려", "스크롤올려줘", "스크롤업", "위", "up", "scrollup", "스크롤위")) put(s, "scroll_up")
    }

    private val NAV_FILLERS = listOf(
        "한번더", "해주세요", "해줘요", "주세요", "가줘",
        "또", "다시", "더", "한번", "계속", "좀", "조금", "많이", "쭉", "지금", "바로",
        "스크롤", "화면", "페이지", "내용", "해줘", "해", "줘", "줘요", "가",
    )
    private val NAV_OTHER = listOf(
        "찾", "보내", "입력", "검색", "설치", "삭제", "변경", "바꿔", "켜", "꺼", "열어", "실행", "틀어",
        "전화", "문자", "메시지", "예약", "주문", "결제", "만들", "지워", "저장", "공유", "알려", "말해",
    )

    private fun hasOtherAction(n: String): Boolean = NAV_OTHER.any { n.contains(it) }

    private fun navOf(n0: String): String? {
        NAV[n0]?.let { return it }
        var cur = n0
        for (pass in 0 until 5) {
            if (cur.isEmpty()) break
            var cut = false
            for (f in NAV_FILLERS) {
                if (cur.length > f.length && cur.startsWith(f)) { cur = cur.substring(f.length); cut = true }
                if (cur.length > f.length && cur.endsWith(f)) { cur = cur.substring(0, cur.length - f.length); cut = true }
            }
            if (!cut) break
            NAV[cur]?.let { return it }
        }
        return null
    }

    /** "뒤로 가" → "back" · "홈" → "home" · "스크롤 내려" → "scroll_down" · "올려" → "scroll_up". 아니면 null. */
    fun navKind(goal: String?): String? {
        val line = firstLine(goal)
        if (line.isEmpty() || line.length > 28) return null
        val n = norm(line)
        if (n.isEmpty()) return null
        navOf(n)?.let { return it }
        if (n.endsWith("보여줘") || n.endsWith("보여주세요") || n.endsWith("보여줘요") || n.endsWith("내려가") || n.endsWith("내려가줘")) {
            if (n.startsWith("더") || n.startsWith("아래") || n.startsWith("밑") || n.startsWith("스크롤")) return "scroll_down"
        }
        if (n.startsWith("더") && (n.endsWith("올려") || n.endsWith("올려줘") || n.endsWith("올려주세요"))) return "scroll_up"
        if (hasOtherAction(n)) return null
        val back = (n.startsWith("이전") && !n.startsWith("이전에")) || n.contains("이전으로") || n.contains("이전화면") ||
            n.contains("돌아가") || n.contains("전화면") || n.startsWith("뒤로") || n == "뒤"
        if (back) return "back"
        if (n.contains("홈으로") || n.contains("홈화면") || n.contains("바탕화면") || n.contains("초기화면")) return "home"
        // 볼륨·밝기·소리는 화면 스크롤이 아니에요
        if (n.contains("볼륨") || n.contains("소리") || n.contains("밝기") || n.contains("음량")) return null
        if (n.contains("올려") || n.contains("위로") || n.contains("위쪽")) return "scroll_up"
        if (n.contains("내려") || n.contains("아래") || n.contains("밑으로") || n.contains("아래쪽")) return "scroll_down"
        return null
    }

    // ───────────── 앱 이름 → 패키지 (별칭 포함) ─────────────

    private val ALIASES = arrayOf(
        "구름안경,구름글래스,안경앱,grumeyes:com.seacat.grumeyes",
        "구름,구름이,구름앱,구름어플,클로버,clover,grum:com.seacat.clover",
        "카톡,카카오톡,카카오톡앱,카카오,kakaotalk:com.kakao.talk",
        "유튜브뮤직,유튜브뮤직앱,유튜브 음악:com.google.android.apps.youtube.music",
        "유튜브,유튜브앱,youtube:com.google.android.youtube",
        "네이버,네이버앱,naver:com.nhn.android.search",
        "설정,세팅,설정앱,settings:com.android.settings,com.samsung.android.settings",
        "크롬,chrome:com.android.chrome",
        "전화,전화앱,다이얼,dialer,phone:com.samsung.android.dialer,com.google.android.dialer,com.android.dialer",
        "카메라,camera:com.sec.android.app.camera,com.android.camera2",
        "테르무스,터뮥스,터먹스,텀엑스,termux:com.termux",
        "문자,메시지,문자앱,메시지앱,sms:com.samsung.android.messaging,com.google.android.apps.messaging",
        "계산기,calculator:com.sec.android.app.popupcalculator,com.google.android.calculator",
        "시계,알람,clock:com.sec.android.app.clockpackage,com.google.android.deskclock",
        "갤러리,사진,사진첩,gallery:com.sec.android.gallery3d,com.google.android.apps.photos",
        "캘린더,달력,삼성캘린더,calendar:com.samsung.android.calendar,com.google.android.calendar",
        "네이버지도:com.nhn.android.nmap",
        "구글지도,지도앱:com.google.android.apps.maps",
        "카카오맵:net.daum.android.map",
        "카카오내비,내비:com.locnall.KimGiSa",
        "티맵,tmap:com.skt.tmap.ku,com.skt.mob.tmap",
        "지도,맵,maps:com.google.android.apps.maps,com.nhn.android.nmap",
        "플레이스토어,구글플레이,플레이,playstore:com.android.vending",
        "인스타,인스타그램,instagram:com.instagram.android",
        "페이스북,facebook:com.facebook.katana",
        "텔레그램,telegram:org.telegram.messenger",
        "슬랙,slack:com.Slack",
        "노션,notion:notion.id",
        "지메일,gmail,메일:com.google.android.gm",
        "드라이브,구글드라이브,drive:com.google.android.apps.docs",
        "쿠팡,coupang:com.coupang.mobile",
        "토스,toss:viva.republica.toss",
        "배달의민족,배민,baemin:com.baemin.order",
        "멜론,melon:com.iloen.melon",
        "스포티파이,spotify:com.spotify.music",
        "삼성노트,노트,메모:com.samsung.android.app.notes",
        "음악,뮤직,삼성뮤직:com.sec.android.app.music",
        "브라우저,인터넷,삼성인터넷:com.sec.android.app.sbrowser",
    )

    private fun aliasPkgs(q: String): String? {
        if (q.isEmpty()) return null
        for (row in ALIASES) {
            val c = row.indexOf(':')
            if (c <= 0) continue
            for (k in row.substring(0, c).split(",")) if (q == norm(k)) return row.substring(c + 1).trim()
        }
        var best: String? = null
        var bestKey = ""
        for (row in ALIASES) {
            val c = row.indexOf(':')
            if (c <= 0) continue
            for (k in row.substring(0, c).split(",")) {
                val nk = norm(k)
                if (nk.length < 2) continue
                if (q.contains(nk) && nk.length > bestKey.length) { bestKey = nk; best = row.substring(c + 1).trim() }
            }
        }
        return best
    }

    /** 앱 이름(또는 별칭)을 설치된 앱 목록에서 찾아 패키지를 돌려줘요. 못 찾으면 null. */
    fun matchApp(query: String?, labels: List<String>, pkgs: List<String>): String? {
        val q = norm(query)
        if (q.isEmpty()) return null
        val n = minOf(labels.size, pkgs.size)
        val hasList = n > 0
        val ap = aliasPkgs(q)
        if (ap != null) {
            for (c0 in ap.split(",")) {
                val c = c0.trim()
                if (c.isEmpty()) continue
                if (!hasList) return c
                for (i in 0 until n) if (c == pkgs[i]) return c
            }
        }
        if (!hasList) return null
        var exact = -1
        var starts = -1
        var contains = -1
        var startsLen = Int.MAX_VALUE
        var containsLen = Int.MAX_VALUE
        for (i in 0 until n) {
            val nl = norm(labels[i])
            if (nl.isEmpty()) continue
            if (nl == q) { if (exact < 0) exact = i }
            else if (nl.length >= 2 && (nl.startsWith(q) || q.startsWith(nl)) && q.length >= 2) {
                if (nl.length < startsLen) { startsLen = nl.length; starts = i }
            } else if (nl.length >= 2 && q.length >= 2 && (nl.contains(q) || q.contains(nl))) {
                if (nl.length < containsLen) { containsLen = nl.length; contains = i }
            }
        }
        val pick = if (exact >= 0) exact else if (starts >= 0) starts else contains
        return if (pick >= 0) pkgs[pick] else null
    }

    private val LAUNCH_SUFFIX = listOf(
        "켜줄수있어요", "켜줄수있어", "켜줄수있니", "켜줄래", "켜줘요", "켜주세요", "켜줘", "켜줄게",
        "열어줄수있어", "열어줄래", "열어줘요", "열어주세요", "열어줘", "열어봐", "열어볼래", "열어",
        "실행해줄래", "실행해줘요", "실행해주세요", "실행해줘", "실행해", "실행",
        "틀어줄래", "틀어줘요", "틀어주세요", "틀어줘", "틀어봐", "틀어",
        "시작해줄래", "시작해줘요", "시작해주세요", "시작해줘", "시작해", "시작",
        "켜줘라", "켜봐", "켜", "열게", "띄워줘", "띄워", "들어가줘", "들어가",
    )
    private val FILLERS = listOf("좀", "한번", "다시", "빨리", "지금", "바로", "제발", "당장", "내가", "나")
    private val PARTICLES = listOf("를", "을", "이", "가", "는", "은", "만", "도", "앱", "어플")
    private val NOT_APP_WORDS = listOf("에서", "으로", "하고", "꺼", "끄", "찾", "보내", "입력", "검색", "설치", "삭제", "변경", "바꿔", "켜져", "해줘", "줘")

    /** "구름이 켜줘" → "구름이" 처럼 앱 실행 명령이면 앱 이름을 돌려줘요. 아니면 null. */
    fun appQuery(goal: String?): String? {
        val line = firstLine(goal)
        if (line.isEmpty()) return null
        val compact = norm(line)
        if (compact.isEmpty() || compact.length > 40) return null
        val suf = LAUNCH_SUFFIX.firstOrNull { compact.endsWith(it) } ?: return null
        var q = compact.substring(0, compact.length - suf.length)
        var changed = true
        while (changed) {
            changed = false
            for (f in FILLERS) {
                if (q.endsWith(f) && q.length > f.length) { q = q.substring(0, q.length - f.length); changed = true }
                if (q.startsWith(f) && q.length > f.length) { q = q.substring(f.length); changed = true }
            }
            for (p in PARTICLES) {
                if (q.endsWith(p) && q.length >= 3) { q = q.substring(0, q.length - p.length); changed = true }
            }
        }
        if (q.isEmpty() || q.length > 14) return null
        for (bad in NOT_APP_WORDS) if (q.contains(bad)) return null
        return q
    }

    // ───────────── 로컬 즉시 입력: "○○ 검색해" · "○○ 입력해" ─────────────

    private val SEARCH_SUFFIX = listOf("검색해줄래요", "검색해줄래", "검색해주세요", "검색해줘요", "검색해줘", "검색해", "검색")
    private val INPUT_SUFFIX = listOf(
        "입력해줄래요", "입력해줄래", "입력해주세요", "입력해줘요", "입력해줘", "입력해",
        "쳐줘요", "쳐주세요", "쳐줘", "써줘요", "써주세요", "써줘", "적어줘요", "적어주세요", "적어줘", "적어",
    )
    private val TYPE_BLOCK = listOf("에서", "한테", "에게", "누르고", "클릭하고", "들어가", "열어서", "켜서", "찾아서", "보내", "전화", "설치", "삭제")

    private fun cutTrailingCompact(line: String, suffixCompact: String): String? {
        val need = suffixCompact.length
        var seen = 0
        var i = line.length
        while (i > 0 && seen < need) {
            if (line[i - 1].isLetterOrDigit()) seen++
            i--
        }
        if (seen < need) return null
        return line.substring(0, i).trim()
    }

    private fun cleanTypeText(raw: String?): String {
        var s = raw?.trim().orEmpty()
        var ch = true
        var guard = 0
        while (ch && guard++ < 8) {
            ch = false
            s = s.replace(Regex("[\\s,]+$"), "").trim()
            for (tail in listOf("라고요", "이라고요", "라구요", "이라고", "라고")) {
                if (s.endsWith(tail) && s.length > tail.length) { s = s.substring(0, s.length - tail.length).trim(); ch = true }
            }
            for (q in listOf("\"", "'", "”", "’", "」", "』")) {
                if (s.endsWith(q) && s.length > q.length) { s = s.substring(0, s.length - q.length).trim(); ch = true }
            }
            for (f in FILLERS) {
                if (s.endsWith(" $f") && s.length > f.length + 1) { s = s.substring(0, s.length - f.length).trim(); ch = true }
            }
            for (p in listOf("를", "을")) {
                if (s.endsWith(p) && s.length >= 3) { s = s.substring(0, s.length - p.length).trim(); ch = true }
            }
        }
        while (s.length > 1 && "\"“'‘「『".indexOf(s[0]) >= 0) s = s.substring(1).trim()
        return s
    }

    /** "날씨 검색해" → ("날씨", "search") · "생일 축하해 입력해" → ("생일 축하해", "input"). 아니면 null. */
    fun typeCommand(goal: String?): Pair<String, String>? {
        val line = firstLine(goal)
        if (line.isEmpty() || line.length > 90) return null
        val compact = norm(line)
        if (compact.isEmpty()) return null
        var mode: String? = null
        var suf: String? = null
        for (s in SEARCH_SUFFIX) {
            if (compact.endsWith(s) && s.length < compact.length) { mode = "search"; suf = s; break }
        }
        if (mode == null) {
            for (s in INPUT_SUFFIX) {
                if (compact.endsWith(s) && s.length < compact.length) { mode = "input"; suf = s; break }
            }
        }
        if (mode == null || suf == null) return null
        val head = cutTrailingCompact(line, suf) ?: return null
        val text = cleanTypeText(head)
        if (text.isEmpty() || text.length > 200) return null
        for (bad in TYPE_BLOCK) if (text.contains(bad) || compact.contains(bad)) return null
        if (DiveSafety.blockedText(text)) return null
        return text to mode
    }

    // ───────────── "○○ 눌러" — 화면에서 딱 하나 맞는 누를 곳 ─────────────

    private val CLICK_SUFFIX = listOf(
        "눌러줄래", "눌러줘요", "눌러주세요", "눌러줘", "눌러봐", "눌러",
        "클릭해줄래", "클릭해줘요", "클릭해주세요", "클릭해줘", "클릭해", "클릭",
        "선택해줄래", "선택해줘요", "선택해주세요", "선택해줘", "선택해", "선택",
        "골라줄래", "골라줘요", "골라주세요", "골라줘", "골라",
        "탭해줘", "탭해", "탭", "터치해줘", "터치해", "터치",
    )
    private val MULTI_STEP = listOf(
        "에서", "으로", "하고", "한뒤", "한다음", "후에", "찾아", "보내", "입력", "검색", "설치", "삭제",
        "추가", "변경", "바꿔", "켜줘", "꺼줘", "켜", "꺼", "열어", "누르고", "클릭하고",
    )

    /** 이 말이 분명한 클릭 명령("○○ 눌러")인가. */
    fun isExplicitClick(goal: String?): Boolean {
        val compact = norm(firstLine(goal))
        return CLICK_SUFFIX.any { compact.endsWith(it) && compact.length > it.length }
    }

    /** 목표에서 '누를 대상' 낱말을 뽑아요. 클릭 명령이 아니면 null. (clover DiveFastPath.clickTarget) */
    fun clickTarget(goal: String?): String? {
        val line = firstLine(goal)
        if (line.isEmpty() || line.length > 40) return null
        val compact = norm(line)
        if (compact.isEmpty()) return null
        for (s in CLICK_SUFFIX) {
            if (compact.endsWith(s) && compact.length > s.length) {
                var q = compact.substring(0, compact.length - s.length)
                var ch = true
                while (ch) {
                    ch = false
                    for (f in FILLERS) if (q.endsWith(f) && q.length > f.length) { q = q.substring(0, q.length - f.length); ch = true }
                    for (p in PARTICLES) if (q.endsWith(p) && q.length >= 2) { q = q.substring(0, q.length - p.length); ch = true }
                }
                return if (q.isNotEmpty()) q else null
            }
        }
        // 짧은 한 낱말 목표("확인", "와이파이")만 직접 대상으로 본다 — 여러 단계 문장은 AI 가 판단
        if (compact.length <= 14) {
            for (bad in MULTI_STEP) if (compact.contains(bad)) return null
            return compact
        }
        return null
    }

    // ───────────── 취소 · 번호표 · 계속 스크롤 (clover DiveSkill) ─────────────

    private val CANCEL = setOf(
        "취소", "취소해", "취소해줘", "취소해요", "잠깐", "잠깐만", "잠깐만요", "스톱", "stop", "보내지마", "보내지말아줘",
        "보내지마요", "안보내", "보내지말고", "그만내려", "그만올려", "그만스크롤", "스크롤그만", "거기까지", "거기서멈춰", "됐어", "됐어요",
        "이제그만내려", "그만넘겨",
        "멈춰", "멈춰줘", "멈춰요", "멈춰주세요", "멈춰라", "그만", "그만해", "그만해줘", "그만둬", "중지", "중지해", "정지", "정지해",
        "다이브그만", "다이브그만해", "다이브멈춰", "다이브끝", "다이브종료", "다이브중지", "다이브정지",
    )

    /** "취소 · 잠깐 · 보내지 마 · 됐어" → 하던 일만 멈추고 다이브는 켜 둔 채 다음 말을 들어요. */
    fun isCancel(text: String?): Boolean {
        val n = norm(firstLine(text))
        if (n.isEmpty() || n.length > 12) return false
        return n in CANCEL
    }

    /** "계속 내려" · "쭉 내려줘" · "천천히 내려" → "down"/"up". 아니면 null. */
    fun autoScroll(goal: String?): String? {
        val n = norm(firstLine(goal))
        if (n.isEmpty() || n.length > 16) return null
        val lead = n.startsWith("계속") || n.startsWith("쭉") || n.startsWith("천천히") || n.startsWith("자동") || n.startsWith("쭈욱") || n.startsWith("주욱")
        if (!lead) return null
        if (n.contains("볼륨") || n.contains("소리") || n.contains("밝기")) return null
        if (n.contains("올려") || n.contains("위로")) return "up"
        if (n.contains("내려") || n.contains("아래") || n.contains("스크롤") || n.contains("넘겨")) return "down"
        return null
    }

    /** "번호 보여줘" · "번호 붙여줘" · "숫자 보여줘" → true. */
    fun showNumbers(goal: String?): Boolean {
        val n = norm(firstLine(goal))
        if (n.isEmpty() || n.length > 14) return false
        val noun = n.startsWith("번호") || n.startsWith("숫자") || n.startsWith("번호표")
        val verb = listOf("보여", "붙여", "매겨", "띄워", "표시", "달아", "켜").any { n.contains(it) }
        return noun && verb
    }

    /** "번호 꺼" · "번호 지워" · "번호 그만" → true. */
    fun hideNumbers(goal: String?): Boolean {
        val n = norm(firstLine(goal))
        if (n.isEmpty() || n.length > 12) return false
        val noun = n.startsWith("번호") || n.startsWith("숫자")
        return noun && listOf("꺼", "지워", "그만", "없애", "숨겨", "치워", "끄").any { n.contains(it) }
    }

    /**
     * "3번" · "3번 눌러" · "삼 번 클릭" → 3 (번호표 고르기). "3번째"는 아니면 0.
     * clover DiveSkill.numberPick.
     */
    fun numberPick(goal: String?): Int {
        val n = norm(firstLine(goal))
        if (n.isEmpty() || n.length > 12 || n.contains("번째")) return 0
        val tails = listOf(
            "번눌러줘", "번눌러주세요", "번눌러", "번클릭해줘", "번클릭해", "번클릭", "번선택해줘", "번선택", "번틀어줘", "번틀어",
            "번열어줘", "번열어", "번켜줘", "번켜", "번재생해줘", "번재생", "번입력", "번이요", "번요", "번",
        )
        val tail = tails.firstOrNull { n.endsWith(it) && n.length > it.length } ?: return 0
        var head = n.substring(0, n.length - tail.length)
        if (head.startsWith("숫자")) head = head.substring(2)
        if (Regex("\\d{1,2}").matches(head)) {
            val v = head.toInt()
            return if (v in 1..60) v else 0
        }
        // 한글 숫자만 있는 짧은 말은 "눌러·클릭" 같은 동사가 붙을 때만 번호로 봐요
        if (tail.length <= 3 && !listOf("눌", "클릭", "선택", "틀어", "열어", "켜", "재생", "입력").any { tail.contains(it) }) return 0
        val kor = listOf("일", "이", "삼", "사", "오", "육", "칠", "팔", "구", "십")
        for (i in kor.indices) if (head == kor[i]) return i + 1
        if (head.length in 2..3 && head.contains("십")) {
            val at = head.indexOf('십')
            var tens = 1
            var ones = 0
            if (at == 1) {
                tens = 0
                for (i in 0 until 9) if (head.substring(0, 1) == kor[i]) tens = i + 1
                if (tens < 2) return 0
            } else if (at != 0) return 0
            val rest = head.substring(at + 1)
            if (rest.isNotEmpty()) {
                ones = 0
                for (i in 0 until 9) if (rest == kor[i]) ones = i + 1
                if (ones == 0) return 0
            }
            val v = tens * 10 + ones
            return if (v in 1..60) v else 0
        }
        val kor2 = listOf("하나", "둘", "셋", "넷", "다섯", "여섯", "일곱", "여덟", "아홉", "열")
        for (i in kor2.indices) if (head == kor2[i]) return i + 1
        return 0
    }

    // ───────────── 번호표 자리 (clover DiveSkill.badgeSpots) ─────────────

    /**
     * 번호표 자리 — 한쪽에 몰리지 않게 화면 여기저기로 흩어요.
     * rects: 각 항목의 [l, t, r, b] (화면 px). 항목이 오른쪽 반이면 오른쪽 위, 왼쪽 반이면 왼쪽 위에서 시작하고
     * 이미 놓인 번호와 겹치면 다른 모서리·가운데 줄을 차례로 봐요. 돌려줌: [xs, ys] (번호 가운데).
     */
    fun badgeSpots(rects: List<IntArray>, w: Int, h: Int, size: Int): Array<IntArray> {
        val k = rects.size
        val xs = IntArray(k)
        val ys = IntArray(k)
        val half = maxOf(1, size / 2)
        val pad = maxOf(2, size / 5)
        for (i in 0 until k) {
            val n = rects[i]
            val nw = maxOf(0, n[2] - n[0])
            val nh = maxOf(0, n[3] - n[1])
            val cx = (n[0] + n[2]) / 2
            val cy = (n[1] + n[3]) / 2
            val inL = n[0] + minOf(nw / 2, half + pad)
            val inR = n[2] - minOf(nw / 2, half + pad)
            val inT = n[1] + minOf(nh / 2, half + pad)
            val inB = n[3] - minOf(nh / 2, half + pad)
            val right = cx > w / 2
            val cand = if (right) arrayOf(
                intArrayOf(inR, inT), intArrayOf(inL, inT), intArrayOf(inR, inB), intArrayOf(inL, inB),
                intArrayOf(inR, cy), intArrayOf(inL, cy), intArrayOf(cx, inT),
            ) else arrayOf(
                intArrayOf(inL, inT), intArrayOf(inR, inT), intArrayOf(inL, inB), intArrayOf(inR, inB),
                intArrayOf(inL, cy), intArrayOf(inR, cy), intArrayOf(cx, inT),
            )
            var bx = cand[0][0]
            var by = cand[0][1]
            var bestGap = -1.0
            for (c in cand) {
                val px = maxOf(half, minOf(w - half, c[0]))
                val py = maxOf(half, minOf(h - half, c[1]))
                var gap = Double.MAX_VALUE
                for (j in 0 until i) gap = minOf(gap, hypot((px - xs[j]).toDouble(), (py - ys[j]).toDouble()))
                if (gap >= size * 1.1) { bx = px; by = py; bestGap = gap; break }
                if (gap > bestGap) { bestGap = gap; bx = px; by = py }
            }
            xs[i] = bx
            ys[i] = by
        }
        return arrayOf(xs, ys)
    }

    /** 위→아래, 같은 줄이면 왼→오 순서 (번호표 순서). rects: [l, t, r, b] */
    fun sortOrder(rects: List<IntArray>, h: Int): List<Int> {
        val tol = maxOf(8, (h * 0.02f).toInt())
        return rects.indices.sortedWith { a, b ->
            val ra = rects[a]
            val rb = rects[b]
            if (abs(ra[1] - rb[1]) > tol) ra[1].compareTo(rb[1]) else ra[0].compareTo(rb[0])
        }
    }

    // ───────────── '탭 멈춤' 배지를 번호표가 가리지 않게 (clover PR #490) ─────────────

    /** 배지·손 단추가 차지한 화면 사각형(px): [left, top, right, bottom]. 재 본 크기가 0 이면 minSize 로 봐요. */
    fun chromeRect(x: Int, y: Int, measuredW: Int, measuredH: Int, minSize: Int): IntArray? {
        val w = maxOf(measuredW, minSize)
        val h = maxOf(measuredH, minSize)
        if (w <= 0 || h <= 0) return null
        return intArrayOf(x, y, x + w, y + h)
    }

    /** 번호 동그라미(left, top, size)가 그 사각형에 걸치나 — 걸치면 '탭 멈춤' 터치를 가로채게 돼요. */
    fun badgeHits(r: IntArray?, left: Int, top: Int, size: Int): Boolean =
        r != null && left < r[2] && left + size > r[0] && top < r[3] && top + size > r[1]

    /** 번호표를 그 자리에 그리지 말아야 하나(배지·손 단추와 겹침). */
    fun skipBadge(hudRect: IntArray?, barRect: IntArray?, left: Int, top: Int, size: Int): Boolean =
        badgeHits(hudRect, left, top, size) || badgeHits(barRect, left, top, size)
}
