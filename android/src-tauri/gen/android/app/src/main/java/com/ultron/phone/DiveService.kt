package com.ultron.phone

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityService.ScreenshotResult
import android.accessibilityservice.AccessibilityService.TakeScreenshotCallback
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.media.AudioAttributes
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.DisplayMetrics
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONArray
import org.json.JSONObject

/** 화면에서 읽은 한 항목(버튼·입력칸·글자). 번호표와 AI 단계가 같은 목록을 써요. */
internal class DiveNode(
    val id: Long,
    val text: String,
    val desc: String,
    val l: Int,
    val t: Int,
    val r: Int,
    val b: Int,
    val click: Boolean,
    val edit: Boolean,
    val scroll: Boolean = false,
    val pass: Boolean = false,
    val enabled: Boolean = true,
) {
    val cx: Int get() = (l + r) / 2
    val cy: Int get() = (t + b) / 2
    val w: Int get() = maxOf(0, r - l)
    val h: Int get() = maxOf(0, b - t)
    val label: String get() = text.ifEmpty { desc }
    fun rect(): IntArray = intArrayOf(l, t, r, b)
}

/** 지금 화면 한 장. json 은 clover /v1/dive/step 이 받는 UI 트리(45개 핵심 노드). */
internal class DiveScreen(
    val pkg: String,
    val app: String,
    val w: Int,
    val h: Int,
    val nodes: List<DiveNode>,
    val json: JSONArray,
    val byId: Map<Long, DiveNode>,
    val hasPassword: Boolean,
)

/**
 * 🪂 구름 다이브 — 말로 폰의 모든 앱을 조종하는 접근성 서비스.
 *
 * clover(aa7230-max/clover PR #490, d5abaa8)의 GrumAgentService 다이브 부분을 grum-jarvis 에 맞게 옮겼어요.
 *  - 화면의 글자·버튼·좌표(UI 트리)를 읽어 번호표(1..N)를 띄우고, 누르기·스크롤·뒤로·홈·입력·앱 열기를 실행해요.
 *  - 서버 왕복 없이 끝나는 말(뒤로·홈·스크롤·○○ 켜줘·○○ 검색해·번호 보여줘·3번 눌러·멈춰)은 DiveRules 가 0.05초 안에 처리해요.
 *  - 나머지는 구름(clover) 서버 `POST {base}/dive/step` 에 UI 트리를 보내 다음 행동 하나를 받아 실행해요.
 *    (앱 설정의 구름 연결을 LiveCloverStore 에서 읽어요 — 열쇠는 로그·화면에 쓰지 않아요.)
 *  - 연속 음성: 서비스가 직접 SpeechRecognizer(ko-KR)로 듣고, TTS 로 질문만 읽어요.
 *  - 안전: 설치·권한·비밀번호 화면은 멈추고, 결제·송금은 누르지 않으며, 되돌리기 어려운 버튼은 주인 확인("네") 뒤에만 눌러요.
 *  - 10분 세션 자동 종료, 새 말이 오면 세대(gen)를 올려 하던 일을 즉시 버리고 방향을 바꿔요.
 *  - 멈춤: 배지 '탭 멈춤' · "멈춰"/"다이브 그만" · 퀵타일 · 오브 메뉴.
 */
class DiveService : AccessibilityService() {
    companion object {
        @Volatile var on: DiveService? = null
        @Volatile private var active = false
        @Volatile private var standby = false
        @Volatile private var waiting = false
        @Volatile private var goalText = ""
        @Volatile private var lastText = ""
        @Volatile private var sessionAt = 0L
        @Volatile private var numbersOn = false
        @Volatile private var numNodes: List<DiveNode> = emptyList()
        @Volatile private var numPkg = ""
        @Volatile private var numAt = 0L
        private val gen = AtomicInteger(0)
        @Volatile private var conn: HttpURLConnection? = null

        fun isActive(): Boolean = active
        fun goalNow(): String = goalText
        fun lastSaid(): String = lastText
        fun numbersShowing(): Boolean = numbersOn
        fun phaseName(): String = DiveRules.phase(active, standby, waiting)
        fun sessionLeftMs(): Long =
            if (!active || sessionAt <= 0L) 0L else maxOf(0L, sessionAt + DiveRules.SESSION_MS - System.currentTimeMillis())

        /** 접근성 서비스가 붙어 있나 (= 다이브를 켤 수 있나). */
        fun ready(): Boolean = on != null

        /** '다이브' 켜기 — 목표 없이 무엇을 해 줄까요? 하고 듣기부터. 접근성이 꺼져 있으면 false. */
        fun startReady(): Boolean {
            val s = on ?: return false
            s.beginReady()
            return true
        }

        /** '다이브: ○○' — 목표를 정해 바로 시작. 접근성이 꺼져 있으면 false. */
        fun start(goal: String): Boolean {
            val s = on ?: return false
            s.beginStart(goal)
            return true
        }

        fun stop(why: String = "다이브를 멈췄어.", flash: Boolean = true) {
            val s = on
            if (s != null) s.end(why, flash) else hardReset()
        }

        /** '탭 멈춤' 배지를 눌렀어요: 다이브를 멈추고 그 자리에서 곧바로 배지·번호표·고리를 내려요. */
        fun stopFromHud() {
            stop("다이브를 멈췄어.", flash = false)
            DiveOverlay.dismissAll()
        }

        fun toggleNumbers() {
            on?.toggleNumbersNow()
        }

        fun numberTap(idx: Int) {
            on?.onNumberTap(idx)
        }

        private fun hardReset() {
            gen.incrementAndGet()
            disconnect()
            active = false; standby = false; waiting = false; goalText = ""; sessionAt = 0L
            numbersOn = false; numNodes = emptyList(); numPkg = ""
            DiveOverlay.dismissAll()
        }

        private fun disconnect() {
            val c = conn
            conn = null
            if (c != null) runCatching { c.disconnect() }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var sr: SpeechRecognizer? = null
    @Volatile private var listening = false
    @Volatile private var listenToken = 0
    private var silent = 0
    private var errRetry = 0
    /**
     * 삑 소리 잠금 상태 — STREAM_SYSTEM · STREAM_NOTIFICATION · STREAM_MUSIC 만, 듣는 동안 연속으로 잠가요.
     * STREAM_ALARM · STREAM_RING · STREAM_VOICE_CALL 은 건드리지 않아요.
     */
    private val chime = DiveRules.ChimeGuard(listOf(AudioManager.STREAM_SYSTEM, AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_MUSIC))
    private val chimeRestore = Runnable { restoreChime() }
    private val chimeTick = Runnable { tickChime() }
    /** 잠금 만료 시각(uptimeMillis) · 이번 연속 잠금을 시작한 시각(0 = 잠그는 중 아님) */
    private var chimeHoldUntil = 0L
    private var chimeHeldSince = 0L
    /** 마지막으로 음성 인식기 콜백을 받은 시각 — 감시 타이머가 멈춘 인식기를 걸러내요. */
    @Volatile private var lastListenCbAt = 0L
    /** 진짜 미디어(음악·영상)가 계속 재생되기 시작한 시각(0 = 재생 중 아님) */
    private var musicActiveSince = 0L
    private val musicWatch = object : Runnable {
        override fun run() {
            val am = audioManager()
            val on = am != null && mediaElsewhereActive(am)
            val now = SystemClock.uptimeMillis()
            if (!on) musicActiveSince = 0L else if (musicActiveSince == 0L) musicActiveSince = now
            main.postDelayed(this, DiveRules.CHIME_TICK_MS)
        }
    }
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    @Volatile private var speakingHint = false
    @Volatile private var lastEvent = 0L
    @Volatile private var startedAt = 0L
    @Volatile private var answerText: String? = null
    private val lock = Object()
    @Volatile private var pendingConfirm: String? = null
    private val confirmed = HashSet<String>()
    private val denied = HashSet<String>()
    private var appsCache: List<Pair<String, String>>? = null
    private var appsAt = 0L

    private val sessionExpire = Runnable { if (active) stopNow("10분 세션이 끝나서 다이브를 멈췄어.") }
    private val listenTask = Runnable { listenNow() }

    // ────────────────────────────── 수명 주기 ──────────────────────────────

    override fun onServiceConnected() {
        super.onServiceConnected()
        on = this
        DiveOverlay.attach(this)
        initTts()
        main.removeCallbacks(musicWatch)
        main.post(musicWatch) // 진짜 음악 재생 여부를 재려면 다이브 밖에서도 계속 봐요
    }

    override fun onUnbind(intent: Intent?): Boolean {
        end("접근성 연결이 끊겨서 다이브를 멈췄어.", false)
        if (on === this) on = null
        DiveOverlay.detach(this)
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        end("다이브를 멈췄어.", false)
        restoreChimeNow() // 서비스가 사라지기 전에 잠가 둔 알림음을 반드시 되돌려요
        if (on === this) on = null
        DiveOverlay.detach(this)
        runCatching { sr?.destroy() }
        sr = null
        runCatching { tts?.shutdown() }
        tts = null
        main.removeCallbacks(musicWatch)
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onInterrupt() {
        end("Android가 접근성을 잠깐 멈췄어.", false)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // 우리 앱(자비스)과 다이브 배지·번호표 창의 이벤트는 '화면이 바뀌었다'로 치지 않아요.
        val p = event?.packageName?.toString()
        if (p == null || p == packageName) return
        lastEvent = SystemClock.uptimeMillis()
    }

    // ────────────────────────────── 시작 · 종료 ──────────────────────────────

    private fun beginReady() {
        gen.incrementAndGet()
        disconnect()
        active = true; standby = true; waiting = false; answerText = null; pendingConfirm = null; goalText = ""
        confirmed.clear(); denied.clear(); numbersOn = false; numNodes = emptyList()
        startedAt = System.currentTimeMillis()
        startSessionClock()
        lastText = "다이브 모드 · 무엇을 해 줄까요?"
        DiveOverlay.showHud("listening")
        DiveOverlay.say("🪂 다이브 모드 · 무엇을 해 줄까요?", 1600)
        speak("다이브 모드. 무엇을 해 줄까요?")
        scheduleListen(90)
    }

    private fun beginStart(goal0: String) {
        val g = DiveRules.clean(goal0, 800)
        if (g.isEmpty()) {
            beginReady()
            return
        }
        val gg = gen.incrementAndGet()
        disconnect()
        active = true; standby = false; waiting = false; answerText = null; pendingConfirm = null; goalText = g
        confirmed.clear(); denied.clear(); numbersOn = false; numNodes = emptyList()
        startedAt = System.currentTimeMillis()
        startSessionClock()
        lastText = "다이브 시작: $g"
        DiveOverlay.showHud("running")
        DiveOverlay.say("🪂 $g", 1400)
        scheduleListen(450)
        Thread({
            try { Thread.sleep(420) } catch (_: InterruptedException) { }
            if (active && gg == gen.get()) diveLoop(gg, g)
        }, "grum-dive").start()
    }

    /** 다이브를 멈춰요. flash=true 면 잠깐 말풍선으로 알려 줘요(배지 클릭은 flash=false → 그 자리에서 조용히 내려요). */
    private fun end(why0: String?, flash: Boolean) {
        gen.incrementAndGet()
        disconnect()
        val was = active
        active = false; standby = false; waiting = false; goalText = ""; answerText = null; pendingConfirm = null
        confirmed.clear(); denied.clear(); numbersOn = false; numNodes = emptyList(); numPkg = ""
        stopSessionClock()
        main.removeCallbacks(listenTask)
        listenToken++
        listening = false
        cancelListening()
        stopSpeaking()
        if (chime.isHolding()) releaseChimeSoon() // 취소 삑까지 300ms 덮은 뒤 반드시 되돌려요
        else { chimeHoldUntil = 0L; chimeHeldSince = 0L; main.removeCallbacks(chimeTick) }
        DiveOverlay.dismissAll()
        val msg = DiveRules.clean(why0, 120).ifEmpty { "다이브를 멈췄어." }
        if (was) {
            lastText = msg
            if (flash) DiveOverlay.say("🛑 $msg", 1200)
        }
    }

    private fun stopNow(why: String) = end(why, true)

    private fun startSessionClock() {
        sessionAt = System.currentTimeMillis()
        main.removeCallbacks(sessionExpire)
        main.postDelayed(sessionExpire, DiveRules.SESSION_MS)
    }

    private fun stopSessionClock() {
        main.removeCallbacks(sessionExpire)
        sessionAt = 0L
    }

    private fun sessionExpired(): Boolean = sessionAt > 0L && System.currentTimeMillis() - sessionAt >= DiveRules.SESSION_MS

    /** 한 목표 완료 뒤: 세션은 유지한 채 다음 말을 이어서 들어요. */
    private fun enterStandby(msg0: String) {
        // 그 사이에 멈췄으면(배지 탭·"멈춰") 늦게 온 완료가 배지를 다시 살리지 않아요 (clover PR #490)
        if (!active) return
        gen.incrementAndGet()
        disconnect()
        active = true; standby = true; waiting = false; answerText = null; pendingConfirm = null; goalText = ""
        val m = DiveRules.clean(msg0, 180).ifEmpty { "완료! 다음 뭐 할까요?" }
        lastText = m
        DiveOverlay.showHud("listening")
        DiveOverlay.say("✅ $m", 1600)
        scheduleListen(70)
    }

    private fun redirect(g0: String) {
        val g = DiveRules.clean(g0, 800)
        if (g.isEmpty()) return
        if (DiveRules.isCancel(g)) {
            enterStandby("알겠어, 멈췄어. 다음 뭐 할까요?")
            return
        }
        val gg = gen.incrementAndGet()
        disconnect()
        val wasStandby = standby
        standby = false; waiting = false; answerText = null; pendingConfirm = null
        confirmed.clear(); denied.clear()
        goalText = g
        startedAt = System.currentTimeMillis()
        lastText = (if (wasStandby) "다음 목표: " else "방향 전환: ") + g
        DiveOverlay.showHud("running")
        DiveOverlay.say((if (wasStandby) "좋아. " else "방향 바꿨어. ") + g, 1100)
        scheduleListen(DiveRules.LISTEN_AFTER_SPEECH_MS)
        Thread({ if (active && gg == gen.get()) diveLoop(gg, g) }, "grum-dive").start()
    }

    // ────────────────────────────── 듣기 (연속 음성) ──────────────────────────────

    private fun scheduleListen(ms: Long) {
        main.removeCallbacks(listenTask)
        if (!active) return
        main.postDelayed(listenTask, maxOf(0L, ms))
    }

    private fun listenNow() {
        if (!active || listening) return
        if (isSpeaking()) {
            scheduleListen(280)
            return
        }
        startListen()
    }

    private fun startListen() {
        if (!active || listening) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            scheduleListen(800)
            return
        }
        val r = sr ?: runCatching { SpeechRecognizer.createSpeechRecognizer(this) }.getOrNull()?.also { sr = it } ?: return
        val token = ++listenToken
        runCatching {
            r.setRecognitionListener(listenerFor(token))
            holdChime(DiveRules.CHIME_START_HOLD_MS) // startListening 이 내는 삑 소리를 잠가요
            lastListenCbAt = SystemClock.uptimeMillis()
            r.startListening(
                Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR")
                    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
                    // 조용한 방에서 1초마다 껐다 켜지 않게 문장 끝을 여유 있게 기다려요(인식기가 무시할 수 있는 힌트예요).
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, DiveRules.LISTEN_MIN_LENGTH_MS)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, DiveRules.LISTEN_COMPLETE_SILENCE_MS)
                    putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, DiveRules.LISTEN_POSSIBLY_COMPLETE_SILENCE_MS)
                    // 알려진 비프음 무음 extra — 지원하는 인식기(구글 음성 서비스 등)에선 비프음이 꺼져요(모르는 기기는 무시해요).
                    putExtra(DiveRules.EXTRA_DICTATE_BEEP, false)
                },
            )
            listening = true
        }.onFailure {
            listening = false
            restoreChimeNow() // 시작하지 못했으면 잠근 알림음을 바로 되돌려요
        }
    }

    private fun listenerFor(token: Int) = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            // 마이크가 준비됐어요 = 듣기가 막 시작됐어요. 재시도 횟수를 되돌리고 시작 삑 소리를 덮어요.
            lastListenCbAt = SystemClock.uptimeMillis()
            errRetry = 0
            holdChime(DiveRules.CHIME_READY_HOLD_MS)
        }

        override fun onBeginningOfSpeech() { heardSpeech() }
        override fun onRmsChanged(rmsdB: Float) { lastListenCbAt = SystemClock.uptimeMillis() }
        override fun onBufferReceived(buffer: ByteArray?) {}

        override fun onEndOfSpeech() {
            // 말이 끝났어요 — 결과·오류 삑 소리가 이어서 나요.
            lastListenCbAt = SystemClock.uptimeMillis()
            holdChime(DiveRules.CHIME_STOP_HOLD_MS)
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            if (token != listenToken) return
            lastListenCbAt = SystemClock.uptimeMillis()
            val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            if (text.isNotBlank()) onPartial(text)
        }

        override fun onResults(results: Bundle?) {
            if (token != listenToken) return
            lastListenCbAt = SystemClock.uptimeMillis()
            listening = false
            holdChime(DiveRules.chimeAfterResultMs())
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
            handleUtterance(text)
        }

        override fun onError(error: Int) {
            if (token != listenToken) return
            lastListenCbAt = SystemClock.uptimeMillis()
            listening = false
            holdChime(DiveRules.chimeAfterResultMs())
            handleListenError(error)
        }
    }

    /** 말소리를 들었어요(발화 시작·부분 결과·알아들은 발화) → 침묵 횟수·재시도 횟수를 0으로 되돌려요. */
    private fun heardSpeech() {
        lastListenCbAt = SystemClock.uptimeMillis()
        silent = 0
        errRetry = 0
    }

    /** 말이 끝나기 전 부분 결과: 배지에 글자만 보여 주고, "멈춰"만 바로 가로채요(나머지는 onResults 한 번만). */
    private fun onPartial(text: String) {
        if (!active || isSpeaking()) return
        heardSpeech()
        DiveOverlay.setHeard(text)
        if (DiveRules.isStop(text)) {
            listenToken++
            listening = false
            cancelListening()
            stopNow("다이브를 멈췄어.")
        }
    }

    /**
     * 말을 못 알아들었어요. 다이브는 절대 스스로 끄지 않고 계속 들어요 —
     * 조용한 방일수록 다시 듣는 간격만 늘려요(350 → 600 → 1000ms). 말소리를 들으면 heardSpeech() 가 다시 0으로 돌려요.
     */
    private fun onSilence() {
        if (!active) return
        silent = DiveRules.silenceCount(silent)
        scheduleListen(DiveRules.silenceBackoffMs(silent))
    }

    /**
     * 듣기 오류 처리.
     * - 말없음(ERROR_NO_MATCH · ERROR_SPEECH_TIMEOUT) → onSilence() (끄지 않아요)
     * - 일시 오류(네트워크·오디오·서버·바쁨 등) → 몇 번이 이어져도 끄지 않고 500ms → 1s → 2s → 4s → 5s(상한)로 다시 들어요.
     * - 다시 들어도 소용없는 오류(마이크 권한 없음·한국어 인식 없음)만 멈춰요.
     */
    private fun handleListenError(error: Int) {
        if (!active) return
        if (DiveRules.isSilenceError(error)) { onSilence(); return }
        if (DiveRules.isFatalListenError(error)) {
            if (error == DiveRules.ERR_INSUFFICIENT_PERMISSIONS) stopNow("마이크 권한이 없어서 다이브를 멈췄어.")
            else stopNow("이 폰에 한국어 음성 인식이 없어서 다이브 듣기를 멈췄어.")
            return
        }
        errRetry = minOf(errRetry + 1, 99)
        scheduleListen(DiveRules.retryBackoffMs(errRetry))
    }

    private fun handleUtterance(raw: String?) {
        val t = raw?.trim().orEmpty()
        if (!active) return
        if (t.isEmpty()) { onSilence(); return }
        if (isSpeaking()) return
        val r = DiveRules.route(t, active, standby, waiting, false)
        if (r == DiveRules.ROUTE_STOP) { stopNow("다이브를 멈췄어."); return }
        heardSpeech()
        if (r == DiveRules.ROUTE_IGNORE) { scheduleListen(140); return }
        if (r == DiveRules.ROUTE_ANSWER) { answer(t); return }
        val g = DiveRules.goalFrom(t)
        if (g.isEmpty()) {
            DiveOverlay.showHud("listening")
            DiveOverlay.say("무엇을 해 줄까요?", 1400)
            scheduleListen(DiveRules.LISTEN_AFTER_SPEECH_MS)
            return
        }
        redirect(g)
    }

    private fun answer(text: String) {
        val label = pendingConfirm
        if (label != null) {
            pendingConfirm = null
            if (DiveRules.isYes(text)) confirmed.add(label) else denied.add(label)
        }
        synchronized(lock) {
            answerText = text
            waiting = false
            standby = false
            lock.notifyAll()
        }
        lastText = "답: $text"
        DiveOverlay.showHud("running")
        scheduleListen(DiveRules.LISTEN_AFTER_SPEECH_MS)
    }

    private fun askConfirm(label: String) {
        if (!active) return
        pendingConfirm = label
        waiting = true
        standby = false
        lastText = "'$label' 확인 중"
        DiveOverlay.showHud("listening")
        val q = "'${DiveRules.clean(label, 16)}' 버튼은 되돌리기 어려워요. 눌러도 될까요? 네, 라고 말해 주세요."
        DiveOverlay.say("🛡 $q", 2600)
        speak(q)
        scheduleListen(120)
    }

    private fun askUser(q0: String, history: JSONArray?) {
        if (!active) return
        val q = DiveRules.clean(q0, 120).ifEmpty { "어떻게 할까요?" }
        waiting = true
        standby = false
        lastText = "질문: $q"
        try {
            history?.put(JSONObject().put("a", "ask:" + DiveRules.clean(q, 60)).put("changed", true))
            if (history != null) trim(history)
        } catch (_: Throwable) { }
        DiveOverlay.showHud("listening")
        DiveOverlay.say("❓ $q", 2600)
        speak(q)
        scheduleListen(120)
    }

    // ────────────────────────────── 말하기 (TTS) ──────────────────────────────

    private fun initTts() {
        if (tts != null) return
        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val t = tts ?: return@TextToSpeech
                runCatching {
                    t.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build(),
                    )
                    t.language = Locale.KOREAN
                }
                t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) { speakingHint = true }
                    override fun onDone(utteranceId: String?) { speakingDone() }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) { speakingDone() }
                    override fun onError(utteranceId: String?, errorCode: Int) { speakingDone() }
                    override fun onStop(utteranceId: String?, interrupted: Boolean) { speakingDone() }
                })
                ttsReady = true
            }
        }
    }

    private fun speakingDone() {
        speakingHint = false
        if (active) scheduleListen(90)
    }

    private fun isSpeaking(): Boolean {
        if (speakingHint) return true
        val t = tts
        if (t != null && ttsReady && runCatching { t.isSpeaking }.getOrDefault(false)) return true
        return false
    }

    private fun speak(text: String) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post { speak(text) }
            return
        }
        restoreChime() // TTS 로 말하기 전에는 잠가 둔 알림음을 반드시 먼저 되돌려요
        val t = tts ?: return
        if (!ttsReady) return
        speakingHint = true
        val r = runCatching { t.speak(text.take(400), TextToSpeech.QUEUE_FLUSH, null, "dive-" + SystemClock.uptimeMillis()) }
            .getOrDefault(TextToSpeech.ERROR)
        if (r == TextToSpeech.ERROR) speakingHint = false
    }

    private fun stopSpeaking() {
        speakingHint = false
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post { runCatching { tts?.stop() } }
            return
        }
        runCatching { tts?.stop() }
    }

    private fun cancelListening() {
        if (Looper.myLooper() == Looper.getMainLooper()) runCatching { sr?.cancel() }
        else main.post { runCatching { sr?.cancel() } }
    }

    // ────────────────────────────── 🔇 삑 소리 완전 무음 (SpeechRecognizer 알림음) ──────────────────────────────
    //
    // Android 의 SpeechRecognizer 는 듣기를 시작하고 끝낼 때마다 시스템 삑 소리를 내요.
    // 실기기 제보(갤럭시 A42, 2026-12-26): "말할 때마다 소리나는데" — 시스템 음량을 0으로 내려도 들려요(STREAM_MUSIC · STREAM_NOTIFICATION 쪽).
    //  - 듣는 동안(startListen ~ onResults/onError + CHIME_GRACE_MS) STREAM_SYSTEM · STREAM_NOTIFICATION · STREAM_MUSIC 을
    //    연속으로 잠가요: 콜백마다 holdChime 으로 만료 시각을 늘리고, chimeTick 이 듣는 동안(listening) 만료를 계속 미뤄요.
    //    인식기 콜백이 CHIME_LISTEN_WATCHDOG_MS 없으면(멈춘 인식기) 안전하게 스스로 풀어요.
    //  - 잠그기: ADJUST_MUTE → (삼성 One UI 에서 무시되면) setStreamVolume(..., 0, 0) — 잠그기 전 원래 음량을 백업해 두고
    //    복원 때 ADJUST_UNMUTE + setStreamVolume(원래 음량, 0) 로 되돌려요(chime.drainRestore).
    //  - TTS 로 말하는 중(isSpeaking)에는 절대 잠그지 않아요: speak() 맨 앞에서 restoreChime() 하고,
    //    TTS 가 끝나 다시 듣기 시작할 때 holdChime 이 다시 잠가요.
    //  - STREAM_MUSIC 은 사용자가 진짜 음악·영상을 듣는 중(MUSIC_BUSY_MS 넘게 계속 재생)일 때만 예외예요 —
    //    직전 비프음으로 잠깐 켜지는 isMusicActive(잔여)나 TTS(USAGE_MEDIA + CONTENT_TYPE_SPEECH)는 음악으로 치지 않아요.
    //  - STREAM_ALARM · STREAM_RING · STREAM_VOICE_CALL 은 잠그지 않아요.
    //  - 이미 주인이 꺼 둔 스트림(isStreamMute)은 건드리지 않고, 내가 잠근 것만 한 번만 되돌려요(DiveRules.ChimeGuard).
    //  - 방해 금지(DND)에서는 SecurityException 이 날 수 있어 runCatching 으로 감싸고, 실패한 스트림은 기억에서 빼요.
    //  - TTS 로 말하기 전(speak) · 다이브가 멈출 때(end) · 서비스가 사라질 때(onDestroy) 반드시 되돌려요.

    private fun audioManager(): AudioManager? =
        runCatching { getSystemService(Context.AUDIO_SERVICE) as? AudioManager }.getOrNull()

    /** 사용자가 실제로 듣고 있는 미디어(음악·영상)가 있나 — TTS(USAGE_MEDIA + CONTENT_TYPE_SPEECH)는 빼요. */
    private fun mediaElsewhereActive(am: AudioManager): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val list = runCatching { am.activePlaybackConfigurations }.getOrNull() ?: return false
            for (c in list) {
                val a = c.audioAttributes ?: continue
                if (a.usage == AudioAttributes.USAGE_MEDIA && a.contentType != AudioAttributes.CONTENT_TYPE_SPEECH) return true
            }
            return false
        }
        if (isSpeaking()) return false
        return runCatching { am.isMusicActive }.getOrDefault(false)
    }

    /** 지금부터 ms 동안 알림음을 잠가요(이미 잠근 스트림은 만료 시각만 늘려요). 듣는 중이면 chimeTick 이 계속 이어요. */
    private fun holdChime(ms: Long) {
        if (!active || isSpeaking()) return
        val now = SystemClock.uptimeMillis()
        if (chimeHeldSince == 0L) chimeHeldSince = now
        chimeHoldUntil = maxOf(chimeHoldUntil, now + maxOf(1L, ms))
        applyChime(now)
        armChimeTimer(now)
    }

    /** 듣는 동안 잠금을 연장해요 — 인식기 콜백이 오래 없으면(멈춘 인식기) 안전하게 스스로 풀어요. */
    private fun tickChime() {
        if (!active) return // end() 가 releaseChimeSoon() 으로 정리해요
        if (isSpeaking()) { restoreChime(); return }
        if (chimeHeldSince == 0L) return
        val now = SystemClock.uptimeMillis()
        if (listening && now - lastListenCbAt > DiveRules.CHIME_LISTEN_WATCHDOG_MS) { restoreChime(); return }
        if (!DiveRules.chimeShouldHold(active, isSpeaking(), listening, chimeHoldUntil, now)) { restoreChime(); return }
        chimeHoldUntil = DiveRules.chimeExtendUntil(now, chimeHoldUntil, listening)
        applyChime(now)
        armChimeTimer(now)
    }

    /** 잠금 만료 복원(chimeRestore)과 심장 박동(chimeTick)을 예약해요. */
    private fun armChimeTimer(now: Long) {
        main.removeCallbacks(chimeRestore)
        main.removeCallbacks(chimeTick)
        main.postDelayed(chimeRestore, maxOf(1L, chimeHoldUntil - now))
        main.postDelayed(chimeTick, DiveRules.CHIME_TICK_MS)
    }

    /** 아직 안 잠근 스트림만 잠가요. 주인이 꺼 둔 스트림 · 진짜 재생 중인 음악 · 이미 0 인 스트림은 건드리지 않아요. */
    private fun applyChime(now: Long) {
        if (isSpeaking()) return
        val am = audioManager() ?: return
        for (s in chime.streams) {
            if (chime.holds(s)) continue
            val userMuted = runCatching { am.isStreamMute(s) }.getOrDefault(false)
            val musicPlaying = s == AudioManager.STREAM_MUSIC && musicActiveSince > 0L &&
                DiveRules.musicIsReallyPlaying(true, now - musicActiveSince)
            if (userMuted || musicPlaying) continue
            val orig = runCatching { am.getStreamVolume(s) }.getOrNull()
            if (orig == null || orig <= 0) continue // 이미 0 이면 소리도 안 나요 — 건드리지 않아요
            if (!chime.shouldMute(s, false, orig)) continue
            var ok = runCatching { am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, 0) }.isSuccess
            // 삼성 One UI 에서 ADJUST_MUTE 가 무시되면 실제 음량 인덱스를 0 으로 내려요(백업한 orig 로 반드시 되돌려요).
            if (!ok || runCatching { am.getStreamVolume(s) }.getOrDefault(1) > 0) {
                ok = runCatching { am.setStreamVolume(s, 0, 0) }.isSuccess || ok
            }
            if (!ok) chime.muteFailed(s)
        }
    }

    /** 내가 잠근 스트림만 곧바로 되돌려요. 두 번 불러도 안전해요(기억이 비면 아무것도 안 해요). */
    private fun restoreChime() {
        main.removeCallbacks(chimeRestore)
        main.removeCallbacks(chimeTick)
        chimeHoldUntil = 0L
        chimeHeldSince = 0L
        val restore = chime.drainRestore()
        if (restore.isEmpty()) return
        val am = audioManager() ?: return
        for ((s, orig) in restore) {
            runCatching { am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, 0) }
            if (orig != DiveRules.VOLUME_UNKNOWN) runCatching { am.setStreamVolume(s, orig, 0) }
        }
    }

    private fun restoreChimeNow() {
        if (Looper.myLooper() == Looper.getMainLooper()) restoreChime() else main.post { restoreChime() }
    }

    /** 멈춤: 방금 취소 삑까지 잠시 덮은 뒤 반드시 되돌려요. */
    private fun releaseChimeSoon(ms: Long = 300L) {
        main.removeCallbacks(chimeTick)
        chimeHoldUntil = 0L
        chimeHeldSince = 0L
        main.removeCallbacks(chimeRestore)
        main.postDelayed(chimeRestore, maxOf(1L, ms))
    }

    // ────────────────────────────── 다이브 두뇌 루프 (작업 스레드) ──────────────────────────────

    private fun diveLoop(g: Int, startGoal: String) {
        val ctx = applicationContext
        var goal = startGoal
        val history = JSONArray()
        var step = 0
        var fails = 0
        var stuck = 0
        var appTried = false
        var navTried = false
        var typeTried = false
        var numbersTried = false
        var clickTried = false
        var fastLaunchedPkg = ""
        var launchWaits = 0
        var looks = 0 // 👁 서버가 look 을 돌려준 횟수(멈추지 않고 다시 찍어 계속 — DiveVision.onLook)
        var autoScrolls = 0 // 목표가 안 보여 스스로 내려 본 횟수(DiveVision.shouldAutoScroll)
        while (active && g == gen.get()) {
            if (sessionExpired()) { stopNow("10분 세션이 끝나서 다이브를 멈췄어."); return }
            if (System.currentTimeMillis() - startedAt > DiveRules.MAX_GOAL_MS) { enterStandby("다이브 시간이 길어져서 여기서 멈췄어. 다음 뭐 할까요?"); return }
            if (step >= DiveRules.MAX_STEPS) { enterStandby("많이 길어져서 여기서 멈췄어. 다음 뭐 할까요?"); return }
            if (waiting || answerText != null) {
                val ans = synchronized(lock) { answerText?.also { answerText = null } }
                if (ans == null) { sleep(45); continue }
                waiting = false
                goal = (goal + "\n[주인 답] " + ans).let { if (it.length > 1000) it.substring(it.length - 1000) else it }
                try { history.put(JSONObject().put("a", "answer").put("changed", true)) } catch (_: Throwable) { }
                trim(history)
                clickTried = false
                numbersTried = false
                stuck = 0
                continue
            }
            val ds = collectScreen()
            if (DiveSafety.isBlockedPackage(ds.pkg)) {
                enterStandby("설치·권한·비밀번호 화면은 내가 조작하지 않을게. 직접 해 주고, 다 되면 말해줘.")
                return
            }
            if (fastLaunchedPkg.isNotEmpty()) {
                if (fastLaunchedPkg == ds.pkg) {
                    enterStandby(appLabel(fastLaunchedPkg, fastLaunchedPkg) + " 켰어.")
                    return
                }
                // 앱이 아직 뜨는 중이면 조금 더 기다려요
                if (ds.pkg.isEmpty() && launchWaits < 6) { launchWaits++; sleep(300); continue }
            }
            val goalLine = goal.substringBefore('\n').trim()

            // ── 1) 번호표: "번호 보여줘" · "번호 꺼"
            if (!numbersTried) {
                numbersTried = true
                if (DiveRules.showNumbers(goalLine)) {
                    val k = refreshNumbers(ds)
                    if (k > 0) enterStandby("번호 붙였어. 몇 번 눌러?") else enterStandby("번호 붙일 곳이 안 보여.")
                    return
                }
                if (DiveRules.hideNumbers(goalLine)) {
                    numbersOn = false; numNodes = emptyList()
                    DiveOverlay.hideNumbers()
                    enterStandby("번호 껐어.")
                    return
                }
            }

            // ── 2) "3번 눌러" — 번호표를 누른 것으로
            if (!ds.hasPassword) {
                val num = DiveRules.numberPick(goalLine)
                if (num > 0) {
                    val msg = tapNumbered(num, ds, g)
                    if (waiting) continue
                    if (msg != null) { enterStandby(msg); return }
                }
            }

            // ── 3) 앱 열기: "유튜브 켜줘"
            if (!appTried) {
                appTried = true
                val aq = DiveRules.appQuery(goalLine)
                if (aq != null) {
                    val apps = installedApps()
                    val pkg = DiveRules.matchApp(aq, apps.map { it.first }, apps.map { it.second })
                    val label0 = if (pkg != null) appLabel(pkg, aq) else aq
                    if (pkg != null && !DiveSafety.isBlockedPackage(pkg) && !DiveSafety.isBlockedAppName(label0)) {
                        val li = packageManager.getLaunchIntentForPackage(pkg)
                        if (li != null) {
                            li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            fastLaunchedPkg = pkg
                            DiveOverlay.say(label0 + " 켤게.", 1100)
                            val since = SystemClock.uptimeMillis()
                            val started = runCatching { startActivity(li) }.isSuccess
                            step++
                            if (started) {
                                val ch = waitChange(since, 1200, g)
                                try {
                                    history.put(JSONObject().put("a", "open_app:" + DiveRules.clean(label0, 24)).put("ok", true).put("changed", ch))
                                    trim(history)
                                } catch (_: Throwable) { }
                                lastText = "빠른 실행: $label0"
                                if (ch) { enterStandby(label0 + " 켰어."); return }
                                sleep(250)
                                continue
                            }
                        }
                    }
                }
            }

            // ── 4) 화면 이동: 뒤로 · 홈 · 내려 · 올려
            if (!navTried) {
                navTried = true
                val nav = DiveRules.navKind(goalLine)
                if (nav != null) {
                    val since = SystemClock.uptimeMillis()
                    val ok = when (nav) {
                        "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
                        "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
                        "scroll_down" -> swipe("down", ds)
                        else -> swipe("up", ds)
                    }
                    step++
                    if (ok) {
                        val ch = waitChange(since, if (nav == "scroll_down" || nav == "scroll_up") 320 else 500, g)
                        try {
                            history.put(JSONObject().put("a", nav).put("ok", true).put("changed", ch))
                            trim(history)
                        } catch (_: Throwable) { }
                        lastText = "빠른 이동: $nav"
                        val msg = when (nav) {
                            "back" -> "뒤로 갔어."
                            "home" -> "홈으로 갔어."
                            "scroll_down" -> "내렸어."
                            else -> "올렸어."
                        }
                        if (numbersOn) scheduleRenumber(ds)
                        enterStandby(msg)
                        return
                    }
                    enterStandby(if (nav == "scroll_down" || nav == "scroll_up") "스크롤하지 못했어." else "화면 이동을 못 했어.")
                    return
                }
            }

            // ── 5) 로컬 즉시 입력: "날씨 검색해" · "생일 축하해 입력해"
            if (!typeTried && !ds.hasPassword) {
                typeTried = true
                val tc = DiveRules.typeCommand(goalLine)
                if (tc != null) {
                    val since = SystemClock.uptimeMillis()
                    val terr = typeText(tc.first, tc.second == "search")
                    if (terr == null) {
                        step++
                        val ch = waitChange(since, 350, g)
                        try {
                            history.put(JSONObject().put("a", "type_text:" + DiveRules.clean(tc.first, 16)).put("ok", true).put("changed", ch))
                            trim(history)
                        } catch (_: Throwable) { }
                        lastText = "빠른 입력: " + DiveRules.clean(tc.first, 24)
                        enterStandby(if (tc.second == "search") "검색했어." else "입력했어.")
                        return
                    }
                }
            }

            // ── 6) 화면에 목표와 똑같은 누를 곳이 딱 하나 → 바로 클릭
            if (!clickTried && !ds.hasPassword) {
                clickTried = true
                val hn = uniqueClick(goalLine, ds)
                if (hn != null) {
                    val l = hn.label
                    if (!needConfirmOrRefuse(l, history)) {
                        val since = SystemClock.uptimeMillis()
                        DiveOverlay.showMark(hn.cx, hn.cy)
                        sleep(45)
                        val ok = g == gen.get() && tapAtMain(hn.cx.toFloat(), hn.cy.toFloat())
                        if (g != gen.get()) return
                        step++
                        if (ok) {
                            val ch = waitChange(since, 500, g)
                            try {
                                history.put(JSONObject().put("a", "click_node:" + DiveRules.clean(l, 24)).put("ok", true).put("changed", ch))
                                trim(history)
                            } catch (_: Throwable) { }
                            lastText = "빠른 클릭: " + DiveRules.clean(l, 24)
                            if (!ch) stuck = maxOf(1, stuck + 1)
                            continue
                        }
                    } else if (waiting) continue
                }
            }

            // ── 7) 화면이 비었어(자비스 앱 화면이 그대로 앞에 있어요)
            if (ds.pkg.isEmpty() && ds.nodes.isEmpty()) {
                enterStandby("지금은 자비스 화면이 보여서 다른 앱을 볼 수 없어. '유튜브 켜줘'처럼 어떤 앱을 열지 말해 줘.")
                return
            }

            // ── 8) 구름(clover) 서버에 다음 행동 하나를 물어요: POST {base}/dive/step
            val cfg = LiveCloverStore.load(ctx)
            if (cfg == null || cfg.key.isBlank()) {
                enterStandby("구름 열쇠가 없어서 스스로 판단은 못 해요. 앱 설정에서 구름 열쇠를 넣어 주면 더 많은 걸 할 수 있어. 앱 열기·뒤로·번호표·입력은 지금도 돼.")
                return
            }
            // 👁 Skydive급 비전: Android 11(API 30)+ 이면 화면을 480px JPEG 한 장 찍어 UI 트리와 함께 보내요.
            //    아이콘·썸네일·그림만 있는 버튼도 AI 가 볼 수 있어요. 실패·시간 초과·구버전이면 그림 없이 트리만(절대 멈추지 않아요).
            //    비밀번호 칸이 보이는 화면은 찍지 않아요(그림으로도 비밀번호가 나가지 않게).
            val shot = if (ds.hasPassword) "" else captureShot(g)
            if (!active || g != gen.get()) return
            val body = JSONObject().apply {
                put("goal", goal)
                put("app", ds.app)
                put("tree", ds.json)
                put("screen", JSONObject().put("w", ds.w).put("h", ds.h))
                put("history", history)
                put("step", step)
                put("stuck", stuck)
                put("session_ms", if (sessionAt > 0L) maxOf(0L, System.currentTimeMillis() - sessionAt) else 0L)
                if (shot.isNotEmpty()) put("image", shot) // data:image/jpeg;base64,… (≤ 900,000자, DiveVision.acceptedImage)
                val names = JSONArray()
                for ((lab, _) in installedApps()) {
                    if (names.length() >= 60) break
                    names.put(lab)
                }
                put("apps", names)
            }
            val res = try {
                diveHttp(cfg.base, cfg.key, body)
            } catch (_: Exception) {
                if (!active || g != gen.get()) return
                fails++
                if (fails >= 2) { stopNow("서버에 연결이 안 돼서 다이브를 멈췄어."); return }
                sleep(180)
                continue
            }
            if (!active || g != gen.get()) return
            if (res.first == 401 || res.first == 403) { stopNow("구름 열쇠를 받아들이지 않았어 (${res.first}). 앱 설정에서 열쇠를 확인해 줘."); return }
            if (res.first >= 400) {
                fails++
                if (res.first < 500 || fails >= 2) { stopNow("다이브 판단을 받지 못했어 (${res.first})."); return }
                sleep(180)
                continue
            }
            val r = runCatching { JSONObject(res.second) }.getOrNull()
            if (r == null) {
                fails++
                if (fails >= 2) { stopNow("서버 답을 읽지 못했어."); return }
                sleep(150)
                continue
            }
            fails = 0
            val say = r.optString("say", "").trim()
            val act = r.optJSONObject("action") ?: JSONObject()
            val kind = act.optString("kind", "")
            if (say.isNotEmpty() && kind != "ask" && kind != "done") DiveOverlay.say(say, 1200)
            when (kind) {
                "ask" -> {
                    val q = act.optString("question", "").ifEmpty { say.ifEmpty { "어떻게 할까요?" } }
                    // 목표가 화면 밖에 있어 못 찾았으면(no_node · "못 찾았어") 되묻기 전에 스스로 한 번 내려 봐요(횟수 제한).
                    if (!ds.hasPassword && DiveVision.isTargetMissing(r.optString("error", ""), q) && DiveVision.shouldAutoScroll(autoScrolls)) {
                        val since = SystemClock.uptimeMillis()
                        if (swipe("up", ds)) {
                            autoScrolls++
                            step++
                            waitChange(since, 360, g)
                            if (!active || g != gen.get()) return
                            try {
                                history.put(JSONObject().put("a", "scroll:auto").put("ok", true).put("changed", lastEvent > since))
                                trim(history)
                            } catch (_: Throwable) { }
                            lastText = "자동 스크롤 $autoScrolls"
                            stuck = 0
                            sleep(160)
                            continue
                        }
                    }
                    askUser(q, history)
                    step++
                    continue
                }
                "done" -> {
                    val sum = act.optString("summary", "").ifEmpty { say.ifEmpty { "다 됐어." } }
                    enterStandby(DiveRules.completeMessage(sum))
                    return
                }
                "look" -> {
                    // 👁 예전에는 여기서 멈췄어요. 이제는 다시 찍어 계속해요(clover Dive: look → 이미지를 곁들여 다음 스텝).
                    looks++
                    when (DiveVision.onLook(looks, DiveVision.supportsScreenshot(Build.VERSION.SDK_INT))) {
                        DiveVision.LookAction.RECAPTURE -> {
                            step++
                            sleep(140)
                            continue
                        }
                        DiveVision.LookAction.CONTINUE_WAIT -> {
                            step++
                            sleep(320)
                            continue
                        }
                        else -> {
                            enterStandby("화면 글자가 잘 안 보여. 직접 화면을 열어 보고 다시 말해 줄래?")
                            return
                        }
                    }
                }
                "wait" -> { sleep(act.optInt("ms", 400).coerceIn(100, 1500).toLong()); continue }
            }
            // 되돌리기 어려운 동작은 주인 확인("네") 뒤에만
            if (kind == "click_node" || kind == "tap") {
                val node = ds.byId[act.optLong("id", 0)]
                val l = node?.label ?: ""
                if (needConfirmOrRefuse(l, history)) {
                    if (waiting) { step++; continue }
                    return
                }
            }
            val since = SystemClock.uptimeMillis()
            val err = doAction(act, kind, ds, g)
            if (!active || g != gen.get()) return
            step++
            if (err != null) {
                // 실패해도 바로 묻지 않고 다른 방법(접근성 클릭)을 한 번 더 시도해요
                var alt = false
                if (kind == "click_node") ds.byId[act.optLong("id", 0)]?.let { alt = tapAtMain(it.cx.toFloat(), it.cy.toFloat()) }
                else if (kind == "tap") alt = tapAtMain(act.optInt("x", 0).toFloat(), act.optInt("y", 0).toFloat())
                try {
                    history.put(JSONObject().put("a", actionKey(act, kind)).put("ok", alt).put("changed", alt && waitChange(since, 320, g)))
                    trim(history)
                } catch (_: Throwable) { }
                stuck++
                if (stuck >= 3) {
                    askUser("화면에서 하려는 동작이 안 돼. 어떻게 할까요?", history)
                    stuck = 0
                }
                sleep(80)
                continue
            }
            val changed = waitChange(since, 500, g)
            if (!changed && (kind == "click_node" || kind == "tap")) {
                val alt = if (kind == "click_node") ds.byId[act.optLong("id", 0)]?.let { tapAtMain(it.cx.toFloat(), it.cy.toFloat()) } ?: false
                else tapAtMain(act.optInt("x", 0).toFloat(), act.optInt("y", 0).toFloat())
                if (alt && waitChange(SystemClock.uptimeMillis(), 320, g)) stuck = 0 else stuck++
            } else if (changed) stuck = 0 else stuck++
            try {
                history.put(JSONObject().put("a", actionKey(act, kind)).put("ok", true).put("changed", changed))
                trim(history)
            } catch (_: Throwable) { }
            lastText = "스텝 $step: " + actionKey(act, kind)
            if (!changed && stuck >= 3) {
                askUser("화면에서 하려는 동작이 안 돼. 어떻게 할까요?", history)
                stuck = 0
            }
        }
    }

    // ────────────────────────────── 👁 화면 캡처 (Skydive 비전) ──────────────────────────────

    /**
     * 지금 화면을 한 장 찍어 긴 변 480px JPEG(data URL)로 돌려줘요.
     * Android 11(API 30) 미만 · 접근성 캡처 권한 없음 · 실패 · 시간 초과 · 취소(세대 변경)면 "" — 절대 던지지 않아요.
     * 워커 스레드에서만 불러요(메인 스레드에서 부르면 콜백이 같은 스레드로 와서 기다리지 못해요).
     */
    private fun captureShot(g: Int): String {
        if (!DiveVision.supportsScreenshot(Build.VERSION.SDK_INT)) return ""
        if (!active || g != gen.get()) return ""
        if (Looper.myLooper() == Looper.getMainLooper()) return ""
        return try {
            val box = arrayOfNulls<String>(1)
            val latch = CountDownLatch(1)
            takeScreenshot(Display.DEFAULT_DISPLAY, { r -> Thread(r, "grum-dive-shot").start() }, object : TakeScreenshotCallback {
                override fun onSuccess(result: ScreenshotResult) {
                    var bmp: Bitmap? = null
                    var scaled: Bitmap? = null
                    try {
                        val hb = result.hardwareBuffer
                        val cs = result.colorSpace
                        bmp = runCatching { Bitmap.wrapHardwareBuffer(hb, cs)?.copy(Bitmap.Config.ARGB_8888, false) }.getOrNull()
                        runCatching { hb.close() }
                        if (bmp != null) {
                            val (tw, th) = DiveVision.fitSize(bmp.width, bmp.height, DiveVision.SHOT_MAX_PX)
                            scaled = if (tw != bmp.width || th != bmp.height) Bitmap.createScaledBitmap(bmp, tw, th, true) else bmp
                            val bo = ByteArrayOutputStream()
                            if (scaled.compress(Bitmap.CompressFormat.JPEG, DiveVision.JPEG_QUALITY, bo)) {
                                val dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP)
                                box[0] = DiveVision.acceptedImage(dataUrl)
                            }
                        }
                    } catch (_: Throwable) {
                        // 캡처 실패는 조용히 그림 없이(UI 트리만) — 다이브는 계속돼요.
                    } finally {
                        runCatching { if (scaled != null && scaled !== bmp) scaled.recycle() }
                        runCatching { bmp?.recycle() }
                        latch.countDown()
                    }
                }

                override fun onFailure(errorCode: Int) {
                    latch.countDown()
                }
            })
            latch.await(DiveVision.SCREENSHOT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            if (!active || g != gen.get()) "" else box[0].orEmpty()
        } catch (_: Throwable) {
            ""
        }
    }

    /** 되돌리기 어려운 동작·금지 동작이면 확인을 묻거나 거절해요. true 면 그 자리에서 처리했어요(루프는 그대로 진행). */
    private fun needConfirmOrRefuse(label: String, history: JSONArray?): Boolean {
        if (label.isEmpty()) return false
        if (DiveSafety.blockedWord(label) != null || DiveSafety.isSensitive(label)) {
            askUser("'${DiveRules.clean(label, 16)}' 은(는) 내가 누르지 않을게. 직접 해 주고, 다 되면 말해줘.", history)
            return true
        }
        if (!DiveSafety.needsConfirm(label)) return false
        if (label in confirmed) return false
        if (label in denied) {
            enterStandby("알겠어, '${DiveRules.clean(label, 16)}'은(는) 누르지 않았어. 직접 해 줘.")
            return true
        }
        askConfirm(label)
        return true
    }

    // ────────────────────────────── 번호표 ──────────────────────────────

    private fun toggleNumbersNow() {
        if (!active) return
        if (numbersOn) {
            numbersOn = false
            numNodes = emptyList()
            DiveOverlay.hideNumbers()
            return
        }
        Thread({
            val ds = collectScreen()
            if (!active) return@Thread
            val k = refreshNumbers(ds)
            if (k <= 0) {
                numbersOn = false
                DiveOverlay.say("번호 붙일 곳이 안 보여.", 1200)
            }
        }, "grum-dive-num").start()
    }

    /** 지금 화면에 번호표를 붙이고 번호 수를 돌려줘요. */
    private fun refreshNumbers(ds: DiveScreen): Int {
        val tg = numberTargets(ds)
        if (tg.isEmpty()) {
            numbersOn = false; numNodes = emptyList()
            DiveOverlay.hideNumbers()
            return 0
        }
        val size = (28 * resources.displayMetrics.density).toInt().coerceAtLeast(24)
        val spots = DiveRules.badgeSpots(tg.map { it.rect() }, ds.w, ds.h, size)
        numNodes = tg
        numPkg = ds.pkg
        numAt = SystemClock.uptimeMillis()
        numbersOn = true
        DiveOverlay.showNumbers(spots[0], spots[1]) { idx -> DiveService.numberTap(idx) }
        return tg.size
    }

    private fun scheduleRenumber(ds: DiveScreen) {
        if (!numbersOn) return
        Thread({
            sleep(450)
            if (active && numbersOn) refreshNumbers(collectScreen())
        }, "grum-dive-num").start()
    }

    /** 번호표를 붙일 곳: 누를 수 있는 항목을 위→아래·왼→오로. 안에 든 작은 버튼·결제는 빼요. */
    private fun numberTargets(ds: DiveScreen): List<DiveNode> {
        val cand = ArrayList<DiveNode>()
        for (n in ds.nodes) {
            if (n.pass || !n.enabled) continue
            if (!(n.click || n.edit)) continue
            if (n.w < 12 || n.h < 12) continue
            if (n.w.toLong() * n.h.toLong() > ds.w.toLong() * ds.h * 0.6) continue
            if (DiveSafety.blockedWord(n.label) != null) continue
            cand.add(n)
        }
        val pri = cand.filter { it.edit }
        val bySize = cand.sortedWith(compareByDescending<DiveNode> { it.w.toLong() * it.h.toLong() })
        val kept = ArrayList<DiveNode>()
        for (n in bySize) {
            var drop = false
            for (k in kept) {
                if (inside(n, k) || inside(k, n)) { drop = true; break }
            }
            if (!drop) kept.add(n)
        }
        val order = DiveRules.sortOrder(kept.map { it.rect() }, ds.h)
        val sorted = order.map { kept[it] }
        val out = ArrayList<DiveNode>()
        val room = maxOf(0, DiveRules.MAX_TARGETS - minOf(pri.size, 8))
        for (n in sorted) {
            if (out.size >= room) break
            out.add(n)
        }
        for (p in pri) if (out.none { it === p } && out.size < DiveRules.MAX_TARGETS) out.add(p)
        val ord2 = DiveRules.sortOrder(out.map { it.rect() }, ds.h)
        return ord2.map { out[it] }.take(DiveRules.MAX_TARGETS)
    }

    private fun inside(inner: DiveNode, outer: DiveNode): Boolean =
        inner.l >= outer.l - 2 && inner.r <= outer.r + 2 && inner.t >= outer.t - 2 && inner.b <= outer.b + 2

    /**
     * "N번 눌러": 번호표의 N번 항목을 눌러요. 결과 말(완료)을 돌려주거나, 확인을 물었으면(waiting=true) null.
     */
    private fun tapNumbered(num: Int, ds: DiveScreen, g: Int): String? {
        val list = numNodes
        if (list.isEmpty() || num > list.size) return null
        if (numPkg.isNotEmpty() && ds.pkg != numPkg) return null
        if (SystemClock.uptimeMillis() - numAt > 90000L) return null
        val n = list[num - 1]
        val full = n.label
        if (DiveSafety.blockedWord(full) != null) return "결제·송금은 직접 눌러 줘."
        if (DiveSafety.isSensitive(full)) return "비밀번호·인증 칸은 직접 눌러 줘."
        if (DiveSafety.needsConfirm(full)) {
            if (full in denied) return "알겠어, '${DiveRules.clean(full, 16)}'은(는) 누르지 않았어."
            if (full !in confirmed) { askConfirm(full); return null }
        }
        numbersOn = false
        DiveOverlay.hideNumbers()
        val since = SystemClock.uptimeMillis()
        val ok = tapAtMain(n.cx.toFloat(), n.cy.toFloat())
        if (!ok) { numNodes = emptyList(); return "누르지 못했어." }
        waitChange(since, 500, g)
        if (!active || g != gen.get()) return null
        numNodes = emptyList()
        return if (n.edit) "입력칸 눌렀어. '○○ 입력해줘'라고 말해 줘." else "$num 번 '${DiveRules.clean(full, 16)}' 눌렀어."
    }

    /** 번호 동그라미를 손으로 눌렀을 때. */
    private fun onNumberTap(idx: Int) {
        if (!active) return
        val n = numNodes.getOrNull(idx) ?: return
        val label = n.label
        if (DiveSafety.blockedWord(label) != null) { DiveOverlay.say("결제·송금은 직접 눌러 줘.", 1200); return }
        if (DiveSafety.isSensitive(label)) { DiveOverlay.say("비밀번호·인증 칸은 직접 눌러 줘.", 1200); return }
        if (DiveSafety.needsConfirm(label)) { DiveOverlay.say("되돌리기 어려운 버튼은 말로 확인할게. '${idx + 1}번 눌러'라고 말해 줘.", 1600); return }
        Thread({
            DiveOverlay.hideNumbers()
            val since = SystemClock.uptimeMillis()
            tapAtMain(n.cx.toFloat(), n.cy.toFloat())
            waitChange(since, 500, gen.get())
            if (active && numbersOn) {
                sleep(420)
                if (active && numbersOn) refreshNumbers(collectScreen())
            }
        }, "grum-dive-numtap").start()
    }

    // ────────────────────────────── 화면 읽기 ──────────────────────────────

    private fun screenSize(): Pair<Int, Int> {
        try {
            val dm = DisplayMetrics()
            @Suppress("DEPRECATION")
            (getSystemService(Context.WINDOW_SERVICE) as? WindowManager)?.defaultDisplay?.getRealMetrics(dm)
            if (dm.widthPixels > 0 && dm.heightPixels > 0) return dm.widthPixels to dm.heightPixels
        } catch (_: Throwable) { }
        val m = resources.displayMetrics
        return m.widthPixels to m.heightPixels
    }

    private fun str(cs: CharSequence?): String = cs?.toString().orEmpty()

    /** 지금 화면의 UI 트리(글자·설명·버튼·좌표)를 모아요. clover collectDiveTree 를 옮겼어요. */
    private fun collectScreen(): DiveScreen {
        val (w, h) = screenSize()
        val inter = ArrayList<DiveNode>()
        val texts = ArrayList<DiveNode>()
        val seen = HashSet<String>()
        val rect = Rect()
        var front = ""
        var hasPassword = false

        fun walk(root: AccessibilityNodeInfo) {
            val q = ArrayDeque<AccessibilityNodeInfo>()
            val dq = ArrayDeque<Int>()
            q.add(root)
            dq.add(0)
            var visited = 0
            while (q.isNotEmpty() && visited++ < 1200) {
                val n = q.poll() ?: continue
                val depth = dq.poll() ?: 0
                if (n.isVisibleToUser) {
                    val pass = n.isPassword
                    if (pass) hasPassword = true
                    val text = if (pass) "" else DiveRules.clean(str(n.text), 60)
                    val desc = if (pass) "" else DiveRules.clean(str(n.contentDescription), 40)
                    val edit = n.isEditable
                    val scroll = n.isScrollable
                    var click = n.isClickable || n.isCheckable || n.isLongClickable || edit
                    if (!click) {
                        var par = n.parent
                        var up = 0
                        while (up < 3 && par != null && !click) {
                            if (par.isClickable || par.isCheckable || par.isLongClickable) click = true
                            par = par.parent
                            up++
                        }
                    }
                    if (text.isNotEmpty() || desc.isNotEmpty() || click || edit || scroll || pass) {
                        n.getBoundsInScreen(rect)
                        val l = maxOf(0, rect.left)
                        val t = maxOf(0, rect.top)
                        val r = minOf(w, rect.right)
                        val b = minOf(h, rect.bottom)
                        if (r - l >= 8 && b - t >= 8) {
                            val key = "$text|$desc|$l,$t,$r,$b"
                            val dup = !seen.add(key)
                            if (!(dup && !click && !edit && !scroll && !pass)) {
                                val d = DiveNode(0, text, desc, l, t, r, b, click, edit, scroll, pass, n.isEnabled)
                                if (click || edit || scroll || pass) inter.add(d) else texts.add(d)
                            }
                        }
                    }
                }
                if (depth < 45) {
                    val kids = n.childCount
                    for (i in 0 until kids) {
                        n.getChild(i)?.let { q.add(it); dq.add(depth + 1) }
                    }
                }
            }
        }

        try {
            val ws = windows
            if (ws != null) for (win in ws) {
                if (win == null) continue
                val type = win.type
                if (type == AccessibilityWindowInfo.TYPE_INPUT_METHOD || type == AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY) continue
                val root = win.root ?: continue
                val pkg = root.packageName?.toString() ?: continue
                if (pkg == packageName) continue // 자비스 자신의 화면은 건너뛰어요
                if (type != AccessibilityWindowInfo.TYPE_APPLICATION && !win.isActive) continue
                if (front.isEmpty() || win.isActive) front = pkg
                walk(root)
            }
        } catch (_: Throwable) { }

        // 서버에는 핵심 노드 45개만 (clover DIVE_TREE_NODES)
        val tree = 45
        val sel = ArrayList<DiveNode>()
        val interFirst = maxOf(1, tree - 7)
        for (i in 0 until minOf(inter.size, interFirst)) sel.add(inter[i])
        for (i in texts.indices) if (sel.size < tree) sel.add(texts[i])
        for (i in interFirst until inter.size) if (sel.size < tree) sel.add(inter[i])
        val sorted = sel.sortedWith(compareBy<DiveNode> { it.t }.thenBy { it.l })
        val json = JSONArray()
        val byId = HashMap<Long, DiveNode>()
        var id = 0L
        val all = ArrayList<DiveNode>()
        for (d0 in sorted) {
            val d = DiveNode(++id, d0.text, d0.desc, d0.l, d0.t, d0.r, d0.b, d0.click, d0.edit, d0.scroll, d0.pass, d0.enabled)
            all.add(d)
            byId[d.id] = d
            try {
                val o = JSONObject()
                o.put("id", d.id)
                if (d.text.isNotEmpty()) o.put("text", d.text)
                if (d.desc.isNotEmpty()) o.put("desc", d.desc)
                if (d.click) o.put("click", true)
                if (d.edit) o.put("edit", true)
                if (d.scroll) o.put("scroll", true)
                if (d.pass) o.put("pass", true)
                if (!d.enabled) o.put("enabled", false)
                o.put("x", d.cx)
                o.put("y", d.cy)
                o.put("bounds", JSONArray().put(d.l).put(d.t).put(d.r).put(d.b))
                json.put(o)
            } catch (_: Throwable) { }
        }
        val app = if (front.isEmpty()) "" else appLabel(front, front)
        return DiveScreen(front, app, w, h, all, json, byId, hasPassword)
    }

    // ────────────────────────────── 동작 ──────────────────────────────

    private fun tapAtMain(x: Float, y: Float): Boolean {
        if (Looper.myLooper() == Looper.getMainLooper()) return tapAt(x, y)
        val out = booleanArrayOf(false)
        val latch = CountDownLatch(1)
        main.post { out[0] = tapAt(x, y); latch.countDown() }
        runCatching { latch.await(400, TimeUnit.MILLISECONDS) }
        return out[0]
    }

    private fun tapAt(x: Float, y: Float): Boolean {
        val g = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(Path().apply { moveTo(x, y) }, 0, 70))
            .build()
        return runCatching { dispatchGesture(g, null, null) }.getOrDefault(false)
    }

    private fun swipe(dir: String, ds: DiveScreen): Boolean {
        val w = ds.w.toFloat()
        val h = ds.h.toFloat()
        val path = Path()
        when (dir) {
            "up" -> { path.moveTo(w * 0.5f, h * 0.26f); path.lineTo(w * 0.5f, h * 0.78f) }
            "down" -> { path.moveTo(w * 0.5f, h * 0.78f); path.lineTo(w * 0.5f, h * 0.24f) }
            "right" -> { path.moveTo(w * 0.80f, h * 0.5f); path.lineTo(w * 0.20f, h * 0.5f) }
            else -> { path.moveTo(w * 0.20f, h * 0.5f); path.lineTo(w * 0.80f, h * 0.5f) }
        }
        val gd = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 280))
            .build()
        if (Looper.myLooper() == Looper.getMainLooper()) return runCatching { dispatchGesture(gd, null, null) }.getOrDefault(false)
        val out = booleanArrayOf(false)
        val latch = CountDownLatch(1)
        main.post { out[0] = runCatching { dispatchGesture(gd, null, null) }.getOrDefault(false); latch.countDown() }
        runCatching { latch.await(450, TimeUnit.MILLISECONDS) }
        return out[0]
    }

    /** 화면이 바뀌었나(접근성 이벤트가 새로 왔나). 최대 maxMs 기다려요. */
    private fun waitChange(since: Long, maxMs: Long, g: Int): Boolean {
        val start = SystemClock.uptimeMillis()
        while (SystemClock.uptimeMillis() - start < maxMs && g == gen.get() && active) {
            if (lastEvent > since) {
                sleep(50)
                return lastEvent > since
            }
            sleep(20)
        }
        return lastEvent > since
    }

    private fun doAction(a: JSONObject, kind: String, ds: DiveScreen, g: Int): String? {
        try {
            when (kind) {
                "click_node" -> {
                    val n = ds.byId[a.optLong("id", 0)] ?: return "노드를 찾지 못했어"
                    if (n.pass) return "비밀번호 칸은 누르지 않을게"
                    DiveOverlay.showMark(n.cx, n.cy)
                    sleep(45)
                    if (g != gen.get()) return null
                    val ok = tapAtMain(n.cx.toFloat(), n.cy.toFloat())
                    return if (ok) null else "누르지 못했어"
                }
                "tap" -> {
                    val x = a.optInt("x", 0).coerceIn(0, maxOf(0, ds.w - 1))
                    val y = a.optInt("y", 0).coerceIn(0, maxOf(0, ds.h - 1))
                    DiveOverlay.showMark(x, y)
                    sleep(40)
                    if (g != gen.get()) return null
                    return if (tapAtMain(x.toFloat(), y.toFloat())) null else "누르지 못했어"
                }
                "scroll" -> {
                    val dir = a.optString("dir", "down")
                    val times = a.optInt("times", 1).coerceIn(1, 3)
                    for (i in 0 until times) {
                        if (!swipe(dir, ds)) return "스크롤하지 못했어"
                        if (i + 1 < times) sleep(140)
                    }
                    if (numbersOn) scheduleRenumber(ds)
                    return null
                }
                "type_text" -> {
                    val text = a.optString("text", "")
                    if (text.isEmpty()) return "넣을 글자가 없어"
                    if (DiveSafety.dangerousText(text)) return "위험한 명령은 넣지 않을게"
                    val node = ds.byId[a.optLong("id", 0)]
                    if (node != null && (node.pass || DiveSafety.isSensitive(node.label))) return "민감한 칸에는 넣지 않을게"
                    return typeText(text, false, node)
                }
                "back" -> return if (performGlobalAction(GLOBAL_ACTION_BACK)) null else "뒤로를 못 했어"
                "home" -> return if (performGlobalAction(GLOBAL_ACTION_HOME)) null else "홈을 못 했어"
                "open_app" -> return openApp(a.optString("app", ""))
            }
            return "모르는 행동: $kind"
        } catch (e: Exception) {
            return "행동 실패: ${e.message}"
        }
    }

    /** 입력칸에 글자를 넣어요(ACTION_SET_TEXT, 안 되면 붙여넣기). submit=true 면 검색·엔터까지. */
    private fun typeText(text: String, submit: Boolean, target: DiveNode? = null): String? {
        var root = runCatching { getRootInActiveWindow() }.getOrNull() ?: return "화면을 못 봤어"
        if (target != null) {
            if (target.pass) return "비밀번호 칸에는 넣지 않을게"
            tapAtMain(target.cx.toFloat(), target.cy.toFloat())
            sleep(120)
            root = runCatching { getRootInActiveWindow() }.getOrNull() ?: root
        }
        var n = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (n == null || !n.isEditable) n = findEditable(root)
        if (n == null) return "입력칸을 찾지 못했어"
        if (n.isPassword) return "비밀번호 칸에는 넣지 않을게"
        val b = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        var ok = n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)
        if (!ok) {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            if (cm != null) runCatching { cm.setPrimaryClip(ClipData.newPlainText("구름 다이브", text)) }
            n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
            ok = n.performAction(AccessibilityNodeInfo.ACTION_PASTE)
        }
        if (!ok) return "글자를 넣지 못했어"
        if (submit) {
            var ent = false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ent = runCatching { n.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) }.getOrDefault(false)
            }
            if (!ent) {
                val btn = findSearchButton(root)
                if (btn != null) {
                    val hit = runCatching { btn.performAction(AccessibilityNodeInfo.ACTION_CLICK) }.getOrDefault(false)
                    if (!hit) {
                        val r = Rect()
                        btn.getBoundsInScreen(r)
                        tapAtMain(r.exactCenterX(), r.exactCenterY())
                    }
                }
            }
        }
        return null
    }

    private fun findEditable(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        val q = ArrayDeque<AccessibilityNodeInfo>()
        val dq = ArrayDeque<Int>()
        q.add(root); dq.add(0)
        var visited = 0
        var first: AccessibilityNodeInfo? = null
        while (q.isNotEmpty() && visited++ < 600) {
            val n = q.poll() ?: continue
            val d = dq.poll() ?: 0
            if (n.isVisibleToUser && n.isEditable && n.isEnabled) {
                if (n.isFocused) return n
                if (first == null) first = n
            }
            if (d < 20) for (i in 0 until n.childCount) n.getChild(i)?.let { q.add(it); dq.add(d + 1) }
        }
        return first
    }

    private fun findSearchButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        val q = ArrayDeque<AccessibilityNodeInfo>()
        val dq = ArrayDeque<Int>()
        q.add(root); dq.add(0)
        var visited = 0
        while (q.isNotEmpty() && visited++ < 600) {
            val n = q.poll() ?: continue
            val d = dq.poll() ?: 0
            if (n.isVisibleToUser && n.isClickable) {
                val s = (str(n.text) + " " + str(n.contentDescription)).lowercase(Locale.ROOT)
                if ((s.contains("검색") || s.contains("search")) && s.length <= 30) return n
            }
            if (d < 20) for (i in 0 until n.childCount) n.getChild(i)?.let { q.add(it); dq.add(d + 1) }
        }
        return null
    }

    private fun openApp(name: String): String? {
        if (DiveSafety.isBlockedAppName(name)) return "설치·권한 화면은 열지 않을게"
        val apps = installedApps()
        val pkg = DiveRules.matchApp(name, apps.map { it.first }, apps.map { it.second }) ?: return "앱을 찾지 못했어: $name"
        if (DiveSafety.isBlockedPackage(pkg)) return "설치·권한 화면은 열지 않을게"
        val li = packageManager.getLaunchIntentForPackage(pkg) ?: return "앱을 열 수 없어: $name"
        li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { startActivity(li) }
        sleep(300)
        return null
    }

    /** 화면에 목표와 똑같은 누를 곳이 딱 하나면 그 노드. */
    private fun uniqueClick(goalLine: String, ds: DiveScreen): DiveNode? {
        val target = DiveRules.clickTarget(goalLine) ?: return null
        val explicit = DiveRules.isExplicitClick(goalLine)
        val hits = ArrayList<DiveNode>()
        for (n in ds.nodes) {
            if (n.pass || !n.enabled || !(n.click || n.edit)) continue
            if (DiveSafety.blockedWord(n.label) != null || DiveSafety.isSensitive(n.label)) continue
            val l = DiveRules.norm(n.label)
            val d = DiveRules.norm(n.desc)
            val hit = (l.isNotEmpty() && l == target) || (d.isNotEmpty() && d == target) ||
                (explicit && l.length >= 2 && (l.contains(target) || target.contains(l)))
            if (hit) hits.add(n)
        }
        return if (hits.size == 1) hits[0] else null
    }

    private fun actionKey(a: JSONObject, kind: String): String = when (kind) {
        "click_node" -> {
            val l = a.optString("label", "")
            "click_node:" + if (l.isEmpty()) "#" + a.optLong("id", 0) else DiveRules.clean(l, 24)
        }
        "tap" -> "tap:" + a.optInt("x", 0) + "," + a.optInt("y", 0)
        "scroll" -> "scroll:" + a.optString("dir", "down")
        "type_text" -> "type_text:" + DiveRules.clean(a.optString("text", ""), 16)
        "open_app" -> "open_app:" + DiveRules.clean(a.optString("app", ""), 24)
        "wait" -> "wait"
        else -> kind
    }

    private fun installedApps(): List<Pair<String, String>> {
        val now = System.currentTimeMillis()
        appsCache?.let { if (now - appsAt < 300000L) return it }
        val out = ArrayList<Pair<String, String>>()
        val seen = HashSet<String>()
        try {
            val q = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val list = packageManager.queryIntentActivities(q, 0)
            for (ri in list) {
                val ai = ri?.activityInfo ?: continue
                val pkg = ai.packageName ?: continue
                if (!seen.add(pkg)) continue
                val label = (runCatching { ri.loadLabel(packageManager) }.getOrNull()?.toString() ?: pkg).trim().ifEmpty { pkg }
                out.add(label to pkg)
            }
        } catch (_: Throwable) { }
        appsCache = out
        appsAt = now
        return out
    }

    private fun appLabel(pkg: String, fallback: String = ""): String = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString().ifEmpty { fallback.ifEmpty { pkg } }
    } catch (_: Throwable) {
        fallback.ifEmpty { pkg }
    }

    /** 구름(clover) 서버: POST {base}/dive/step — 다음 행동 하나를 돌려받아요. */
    private fun diveHttp(base: String, key: String, body: JSONObject): Pair<Int, String> {
        val url = base.trimEnd('/') + "/dive/step"
        val c = URL(url).openConnection() as HttpURLConnection
        conn = c
        try {
            c.requestMethod = "POST"
            c.connectTimeout = 2000
            c.readTimeout = 8000
            c.doOutput = true
            c.instanceFollowRedirects = false // 열쇠가 다른 곳으로 가지 않게
            c.setRequestProperty("Content-Type", "application/json")
            c.setRequestProperty("Authorization", "Bearer $key")
            c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            val input = if (code >= 400) c.errorStream else c.inputStream
            val bo = ByteArrayOutputStream()
            if (input != null) {
                input.use {
                    val buf = ByteArray(4096)
                    while (true) {
                        val n = it.read(buf)
                        if (n <= 0) break
                        bo.write(buf, 0, n)
                    }
                }
            }
            return code to bo.toString("UTF-8")
        } finally {
            runCatching { c.disconnect() }
            if (conn === c) conn = null
        }
    }

    private fun trim(a: JSONArray, n: Int = 8) {
        if (a.length() <= n) return
        val keep = ArrayList<Any>()
        for (i in a.length() - n until a.length()) a.opt(i)?.let { keep.add(it) }
        while (a.length() > 0) a.remove(0)
        for (o in keep) a.put(o)
    }

    private fun sleep(ms: Long) {
        try { Thread.sleep(ms) } catch (_: InterruptedException) { }
    }
}
