package com.ultron.phone

import android.Manifest
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.Locale
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * "앱에서 크게"로 앱 대화에 넘기는 마지막 결과 — MainActivity 를 열면 HUD 가 take 로 꺼내 간다.
 * (mode, question, answer, image) — image 는 앱에서도 이어 묻기를 하려고 함께 넘긴다.
 */
object LiveRelay {
    data class Share(val mode: String, val question: String, val answer: String, val image: String?)

    @Volatile var pending: Share? = null
}

/**
 * 바탕화면 위에 떠 있는 구름 자비스의 뉴럴 입자 오브 (v5).
 * - SYSTEM_ALERT_WINDOW("다른 앱 위에 표시") 권한이 있어야 한다 — 앱 설정의 "바탕화면 오브 켜기"에서 허용.
 * - 매끈한 파란 공이 아니라 첨부 이미지 같은 **뉴럴 입자 오브**: 유기적으로 울렁이는 2겹 껍질,
 *   파란 발광 입자 ~220개(크기·알파·반짝임·깊이), 안쪽 14개 노드와 시냅스 선, 중심 코어 글로우.
 *   상태 반응: 평소(천천히 울렁) / 캡처·생각 중(빠르게 회전·밝게 맥동) / 말하는 중(리듬 맥동).
 * - 약 22fps, 화면이 꺼지면 멈추고, 서비스가 끝나면 정리한다.
 * - 배회 모드(orbRoaming, 기본 ON): 가장자리를 따라 천천히 돌고, 끌면 멈추고, 놓으면 가장자리에 붙는다.
 * - 탭 → 미니 메뉴: 말하기 · 화면 풀이 · 화면 설명 · 숨기기(오브 끄기).
 * - **화면 풀이 / 화면 설명(LiveScreenOverlay)**: 다른 앱(문제집·PDF·웹) 화면을 그대로 둔 채 한 장 찍어
 *   Kotlin 네이티브가 구름(clover) 서버로 직접 보내고, 오브 옆 말풍선 카드에 답을 띄우며 한국어 TTS 로 읽어 준다.
 *   이어 묻기(음성 인식) · 다시 찍기 · 앱에서 크게 · 닫기, 읽기 멈춤을 지원한다.
 * - 키는 전혀 쓰지 않는다. 구름 주소·열쇠는 LiveCloverStore(앱 내부 전용 저장소)에만 있다.
 */
class OrbOverlayService : Service() {
    private lateinit var manager: WindowManager
    private var orb: OrbView? = null
    private var params: WindowManager.LayoutParams? = null
    private var menu: View? = null
    private var menuParams: WindowManager.LayoutParams? = null

    private val handler = Handler(Looper.getMainLooper())
    private val rand = java.util.Random()
    private var density = 1f
    private var orbSize = 0

    private var roaming = true
    private var screenOn = true
    private var tickerOn = false
    private var phase = 0f // 시간(초) — 숨쉬기·울렁임·반짝임
    private var yaw = 0f // 오브 회전 누적(rad)
    private var lastTick = 0L
    private var restUntil = 0L
    private var target: OrbRoam.Target? = null
    private var settling: OrbRoam.EdgeSnap? = null
    private var dragging = false
    private var fx = 0f
    private var fy = 0f

    // ---- 뉴럴 오브 상태 / 실시간 풀이 말풍선
    private var orbState = OrbMath.STATE_IDLE
    private var card: View? = null
    private var cardParams: WindowManager.LayoutParams? = null
    private var cardUi: CardUi? = null
    private var cardX = -1
    private var cardY = -1
    private var liveMode = LiveSolve.MODE_EXPLAIN
    private var liveQuestion: String? = null
    private var liveImage: String? = null
    private var liveAnswer: String? = null
    private var liveBusy = false
    private var requestSeq = 0

    // ---- TTS / 음성 인식
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsError: String? = null
    private var ttsSpeaking = false
    private var utteranceId = 0
    private var currentUtterance = ""
    private var recognizer: SpeechRecognizer? = null
    private var recognizing = false

    private data class CardUi(
        val mode: String,
        val status: String = "",
        val body: String = "",
        val speaking: Boolean = false,
        val listening: Boolean = false,
        val hasImage: Boolean = false,
        val hasAnswer: Boolean = false,
        val busy: Boolean = false,
    )

    private sealed class LiveOut {
        data class Answer(val text: String) : LiveOut()
        data class Failed(val message: String) : LiveOut()
    }

    private val closeMenuTask = Runnable { closeMenu() }
    private val restoreOrbTask = Runnable { setOrbVisible(true) }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    screenOn = false
                    closeMenu()
                    stopTicker()
                    stopSpeakingInternal()
                }
                Intent.ACTION_SCREEN_ON -> {
                    screenOn = true
                    if (orb != null) startTicker()
                }
            }
        }
    }

    private val ticker = object : Runnable {
        override fun run() {
            if (!tickerOn) return
            tick()
            handler.postDelayed(this, FRAME_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        manager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        density = resources.displayMetrics.density
        roaming = isRoaming(this)
        screenOn = runCatching {
            (getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isInteractive
        }.getOrDefault(true)
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
        }
        runCatching { registerReceiver(screenReceiver, filter) }
        initTts()
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!canDraw(this)) {
            on = false
            stopSelf()
            return START_NOT_STICKY
        }
        if (orb == null) addOrb()
        on = orb != null
        if (orb != null) {
            restartRoaming()
            if (screenOn) startTicker()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        tickerOn = false
        handler.removeCallbacksAndMessages(null)
        closeMenu()
        closeCard()
        stopSpeakingInternal()
        runCatching { recognizer?.destroy() }
        recognizer = null
        runCatching { tts?.shutdown() }
        tts = null
        orb?.let { v -> runCatching { manager.removeView(v) } }
        orb = null
        params = null
        runCatching { unregisterReceiver(screenReceiver) }
        if (instance === this) instance = null
        on = false
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        // 가로/세로, 접었다 편 폴더블: 오브와 말풍선이 화면 밖으로 나가지 않게 다시 앉힌다.
        val p = params ?: return
        val (sw, sh) = screenSize()
        val (x, y) = OrbRoam.clamp(p.x, p.y, sw, sh, orbSize)
        fx = x.toFloat()
        fy = y.toFloat()
        moveTo(x, y)
        target = null
        settling = null
        restUntil = SystemClock.uptimeMillis() + REST_MIN_MS
        if (cardUi != null) {
            cardX = -1
            cardY = -1
            renderCard()
        }
    }

    // ------------------------------------------------------------------ orb view

    private fun overlayType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE

    private fun screenSize(): Pair<Int, Int> {
        val m = resources.displayMetrics
        return m.widthPixels to m.heightPixels
    }

    private fun addOrb() {
        density = resources.displayMetrics.density
        orbSize = (64 * density).toInt()
        val (sw, sh) = screenSize()
        val margin = (8 * density).toInt()
        val p = WindowManager.LayoutParams(
            orbSize,
            orbSize,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (sw - orbSize - margin).coerceAtLeast(0)
            y = (sh / 2).coerceIn(0, maxOf(0, sh - orbSize))
        }
        val view = OrbView(this)
        view.setOnTouchListener(DragTap(p))
        val added = runCatching { manager.addView(view, p) }.isSuccess
        if (!added) return
        orb = view
        params = p
        fx = p.x.toFloat()
        fy = p.y.toFloat()
    }

    private fun moveTo(x: Int, y: Int) {
        val p = params ?: return
        val o = orb ?: return
        val (sw, sh) = screenSize()
        val (cx, cy) = OrbRoam.clamp(x, y, sw, sh, orbSize)
        if (p.x == cx && p.y == cy) return
        p.x = cx
        p.y = cy
        runCatching { manager.updateViewLayout(o, p) }
    }

    private fun setOrbVisible(visible: Boolean) {
        handler.removeCallbacks(restoreOrbTask)
        val v = orb ?: return
        v.visibility = if (visible) View.VISIBLE else View.GONE
    }

    // ------------------------------------------------------------------ animation & roaming

    private fun startTicker() {
        if (tickerOn) return
        tickerOn = true
        lastTick = 0L
        handler.post(ticker)
    }

    private fun stopTicker() {
        tickerOn = false
        handler.removeCallbacks(ticker)
    }

    private fun restMs(): Long = REST_MIN_MS + rand.nextInt(REST_SPREAD_MS.toInt()).toLong()

    private fun restartRoaming() {
        target = null
        settling = null
        restUntil = SystemClock.uptimeMillis() + 600L
    }

    private fun tick() {
        val now = SystemClock.uptimeMillis()
        val dt = if (lastTick == 0L) 0f else min(0.12f, (now - lastTick) / 1000f)
        lastTick = now
        phase += dt
        if (phase > 3600f) phase -= 3600f
        val fr = OrbMath.frame(orbState, phase)
        yaw += fr.spin * dt
        if (yaw > OrbMath.TWO_PI * 500f) yaw -= OrbMath.TWO_PI * 500f
        orb?.setAnim(orbState, phase, yaw, 0.30f * sin(phase * 0.37f), OrbRoam.breath(phase))
        val p = params ?: return
        if (!screenOn) return

        val snap = settling
        if (snap != null) {
            // 손을 놓으면 가까운 가장자리로 살짝 붙어 쉰다.
            val st = OrbRoam.stepToward(fx, fy, snap.x.toFloat(), snap.y.toFloat(), SETTLE_SPEED_DP * density, dt)
            fx = st.x
            fy = st.y
            moveTo(fx.roundToInt(), fy.roundToInt())
            if (st.arrived) {
                settling = null
                target = null
                restUntil = now + restMs()
            }
            return
        }
        // 메뉴·말풍선이 열려 있거나 끄는 동안은 한 자리에 머문다 (화면을 가리지 않게)
        if (dragging || menu != null || cardUi != null || !roaming) return

        if (target == null && now >= restUntil) target = pickTarget()
        val t = target ?: return
        val st = OrbRoam.stepToward(fx, fy, t.x.toFloat(), t.y.toFloat(), ROAM_SPEED_DP * density, dt)
        fx = st.x
        fy = st.y
        moveTo(fx.roundToInt(), fy.roundToInt())
        if (st.arrived) {
            target = null
            restUntil = now + restMs()
        }
    }

    private fun pickTarget(): OrbRoam.Target {
        val p = params ?: return OrbRoam.Target(0, 0)
        val (sw, sh) = screenSize()
        val edge = OrbRoam.nearestEdge(p.x, p.y, sw, sh, orbSize).edge
        return OrbRoam.nextTarget(edge, p.x, p.y, sw, sh, orbSize, rand.nextFloat(), rand.nextFloat())
    }

    private fun applyRoaming(enabled: Boolean) {
        handler.post {
            roaming = enabled
            if (!enabled) {
                target = null
                settling = null
            } else {
                restUntil = SystemClock.uptimeMillis() + 400L
            }
        }
    }

    /** 끌면 위치를 옮기고, 톡 치면(끌지 않았으면) 미니 메뉴를 연다. */
    private inner class DragTap(private val p: WindowManager.LayoutParams) : View.OnTouchListener {
        private var downX = 0f
        private var downY = 0f
        private var startX = 0
        private var startY = 0
        private var moved = false
        private val slop by lazy { ViewConfiguration.get(this@OrbOverlayService).scaledTouchSlop }

        override fun onTouch(v: View, e: MotionEvent): Boolean {
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = p.x
                    startY = p.y
                    moved = false
                    dragging = true // 스스로 돌아다니기를 즉시 멈춘다
                    settling = null
                    target = null
                    closeMenu()
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (!moved && hypot(dx.toDouble(), dy.toDouble()) > slop) moved = true
                    if (moved) {
                        val (sw, sh) = screenSize()
                        val (nx, ny) = OrbRoam.clamp(startX + dx.toInt(), startY + dy.toInt(), sw, sh, orbSize)
                        p.x = nx
                        p.y = ny
                        fx = nx.toFloat()
                        fy = ny.toFloat()
                        orb?.let { o -> runCatching { manager.updateViewLayout(o, p) } }
                    }
                    return true
                }
                MotionEvent.ACTION_UP -> {
                    dragging = false
                    if (moved) {
                        // 놓으면 가까운 가장자리로 살짝 붙어 쉰다.
                        val (sw, sh) = screenSize()
                        settling = OrbRoam.nearestEdge(p.x, p.y, sw, sh, orbSize)
                    } else {
                        openMenu()
                    }
                    return true
                }
                MotionEvent.ACTION_CANCEL -> {
                    dragging = false
                    return true
                }
            }
            return false
        }
    }

    // ------------------------------------------------------------------ mini menu

    private fun openMenu() {
        if (menu != null) {
            closeMenu()
            return
        }
        val p = params ?: return
        val d = density
        val w = (172 * d).toInt()
        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = (8 * d).toInt()
            setPadding(pad, pad, pad, pad)
            background = GradientDrawable().apply {
                cornerRadius = 22 * d
                setColor(0xF0121826.toInt())
                setStroke((1 * d).toInt(), 0x663FC8FF)
            }
            setOnTouchListener { _, e ->
                if (e.action == MotionEvent.ACTION_OUTSIDE) {
                    closeMenu()
                    true
                } else false
            }
        }
        val items: List<Pair<String, () -> Unit>> = listOf(
            "말하기" to { closeMenu(); openJarvis() },
            "🪂 다이브 (음성으로 앱 조종)" to { closeMenu(); toggleDive() },
            "화면 풀이" to { startLive(LiveSolve.MODE_SOLVE) },
            "화면 설명" to { startLive(LiveSolve.MODE_EXPLAIN) },
            "숨기기 (오브 끄기)" to { closeMenu(); stopSelf() },
        )
        for ((label, action) in items) {
            val row = TextView(this).apply {
                text = label
                textSize = 15f
                setTextColor(0xFFF4FBFF.toInt())
                gravity = Gravity.CENTER_VERTICAL
                val hx = (16 * d).toInt()
                val hy = (12 * d).toInt()
                setPadding(hx, hy, hx, hy)
                isClickable = true
                isFocusable = true
                setOnClickListener { action() }
            }
            list.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        }
        val (sw, sh) = screenSize()
        val gap = (8 * d).toInt()
        val mwp = WindowManager.LayoutParams(
            w,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            val onLeftHalf = p.x + orbSize / 2 < sw / 2
            var mx = if (onLeftHalf) p.x + orbSize + gap else p.x - w - gap
            mx = mx.coerceIn(gap, maxOf(gap, sw - w - gap))
            var my = p.y
            my = my.coerceIn(gap, maxOf(gap, sh - (230 * d).toInt()))
            x = mx
            y = my
        }
        val added = runCatching { manager.addView(list, mwp) }.isSuccess
        if (!added) return
        menu = list
        menuParams = mwp
        handler.removeCallbacks(closeMenuTask)
        handler.postDelayed(closeMenuTask, MENU_MS)
    }

    private fun closeMenu() {
        handler.removeCallbacks(closeMenuTask)
        menu?.let { m -> runCatching { manager.removeView(m) } }
        menu = null
        menuParams = null
    }

    // ------------------------------------------------------------------ menu actions

    /**
     * 🪂 오브 메뉴의 '다이브': 켜져 있으면 멈추고, 아니면 연속 음성 다이브를 켜요.
     * 접근성 설정에서 '구름 자비스 다이브'를 안 켰으면 설정 화면으로 안내만 해요.
     */
    private fun toggleDive() {
        if (DiveService.isActive()) {
            DiveService.stop("다이브를 멈췄어.", flash = false)
            return
        }
        if (DiveService.startReady()) return
        runCatching { android.widget.Toast.makeText(this, "Android 설정 → 접근성에서 '구름 자비스 다이브'를 먼저 켜 주세요.", android.widget.Toast.LENGTH_LONG).show() }
        runCatching { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    private fun openJarvis() {
        MainActivity.askListen()
        val intent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(MainActivity.EXTRA_LISTEN, true)
        }
        runCatching { startActivity(intent) }
    }

    // ------------------------------------------------------------------ live screen solve / explain

    /**
     * 화면 풀이/설명 시작: 자비스 앱으로 넘어가지 않고 지금 화면(문제집·PDF·다른 앱)을 그대로 둔 채
     * 오브·말풍선을 잠깐 숨기고 한 장 찍는다. 결과는 ScreenCaptureActivity 가 deliverLive 로 돌려준다.
     */
    private fun startLive(mode: String) {
        closeMenu()
        liveMode = mode
        liveQuestion = null
        liveAnswer = null
        liveImage = null
        liveBusy = true
        requestSeq++ // 이전 요청 응답이 늦게 와도 무시
        stopSpeakingInternal()
        cancelRecognizing()
        orbState = OrbMath.STATE_THINKING
        closeCard() // 찍는 사진에 말풍선이 섞이지 않게 함께 숨긴다
        cardX = -1
        cardY = -1
        ScreenCaptureRelay.maxSide = LIVE_MAX_SIDE
        ScreenCaptureRelay.quality = LIVE_QUALITY
        ScreenCaptureRelay.result = null
        ScreenCaptureRelay.onCaptureEnded = { handler.post { setOrbVisible(true) } }
        setOrbVisible(false)
        handler.postDelayed(restoreOrbTask, 15000) // 안전장치: 캡처가 끝나지 않아도 15초 뒤 되돌린다
        ScreenCaptureActivity.start(this, background = false, live = true, mode = mode, maxSide = LIVE_MAX_SIDE, quality = LIVE_QUALITY)
    }

    /** ScreenCaptureActivity(투명 동의 창)가 캡처를 마치면 부른다 (같은 프로세스). */
    private fun deliverLiveResult(r: CaptureResult?, mode: String) {
        handler.post {
            setOrbVisible(true)
            handler.removeCallbacks(restoreOrbTask)
            if (mode != liveMode) return@post
            val img = r?.image
            if (r == null || !r.ok || img.isNullOrEmpty()) {
                liveBusy = false
                orbState = OrbMath.STATE_IDLE
                updateCard(
                    CardUi(
                        mode = liveMode,
                        status = "화면을 찍지 못했어요.",
                        body = r?.error ?: "화면을 찍지 못했어요. '다시 찍기'를 눌러 주세요.",
                        hasImage = false,
                    ),
                )
                return@post
            }
            if (LiveSolve.tooLarge(img)) {
                liveBusy = false
                orbState = OrbMath.STATE_IDLE
                updateCard(CardUi(mode = liveMode, status = "사진이 너무 커요.", body = LiveSolve.tooLargeText(), hasImage = false))
                return@post
            }
            liveImage = img
            askLive(liveMode, null)
        }
    }

    /** 같은 화면 사진으로 구름(clover)에 묻는다. question 이 있으면 "이어 묻기". */
    private fun askLive(mode: String, question: String?) {
        val image = liveImage
        if (image.isNullOrEmpty()) {
            liveBusy = false
            orbState = OrbMath.STATE_IDLE
            updateCard(CardUi(mode = mode, status = "화면 사진이 없어요.", body = LiveSolve.noSnapshotText()))
            return
        }
        val cfg = LiveCloverStore.load(this)
        if (cfg == null || cfg.key.isBlank()) {
            liveBusy = false
            orbState = OrbMath.STATE_IDLE
            updateCard(CardUi(mode = mode, status = "구름 열쇠가 필요해요.", body = LiveSolve.missingKeyText(), hasImage = true))
            return
        }
        val endpoint = LiveSolve.endpoint(cfg.base)
        if (endpoint == null) {
            liveBusy = false
            orbState = OrbMath.STATE_IDLE
            updateCard(CardUi(mode = mode, status = "구름 주소가 올바르지 않아요.", body = LiveSolve.badBaseText(), hasImage = true))
            return
        }
        liveBusy = true
        liveQuestion = question
        liveAnswer = null
        orbState = OrbMath.STATE_THINKING
        stopSpeakingInternal()
        val seq = ++requestSeq
        updateCard(
            CardUi(
                mode = mode,
                status = if (mode == LiveSolve.MODE_SOLVE) "공식과 답을 찾는 중이에요…" else "화면을 읽는 중이에요…",
                body = "",
                busy = true,
                hasImage = true,
            ),
        )
        val prompt = LiveSolve.promptFor(mode, question)
        val body = LiveSolve.requestBody(cfg.model, prompt, image)
        val key = cfg.key
        Thread({
            val out = postClover(endpoint, key, body)
            handler.post { if (seq == requestSeq) onLiveAnswer(out) }
        }, "grum-live-solve").start()
    }

    /** Kotlin 네이티브에서 구름의 OpenAI 호환 창구로 직접 POST (Authorization: Bearer gk_...). 키는 로그·오류에 남기지 않는다. */
    private fun postClover(endpoint: String, key: String, body: String): LiveOut {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 12_000
                readTimeout = 60_000
                doOutput = true
                instanceFollowRedirects = false // 열쇠가 다른 곳으로 가지 않게
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Authorization", "Bearer $key")
            }
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code in 200..299) {
                val answer = LiveSolve.parseAnswer(text)
                if (answer != null) LiveOut.Answer(answer) else LiveOut.Failed(LiveSolve.emptyResponseText())
            } else {
                LiveOut.Failed(LiveSolve.errorText(code))
            }
        } catch (_: SocketTimeoutException) {
            LiveOut.Failed(LiveSolve.timeoutError())
        } catch (_: Exception) {
            LiveOut.Failed(LiveSolve.networkError())
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun onLiveAnswer(out: LiveOut) {
        liveBusy = false
        if (orbState == OrbMath.STATE_THINKING) orbState = OrbMath.STATE_IDLE
        when (out) {
            is LiveOut.Answer -> {
                liveAnswer = out.text
                updateCard(
                    CardUi(
                        mode = liveMode,
                        status = if (liveQuestion != null) "이어서 답했어요." else "",
                        body = out.text,
                        speaking = false,
                        hasImage = true,
                        hasAnswer = true,
                        busy = false,
                    ),
                )
                startSpeaking(out.text) // 말풍선에 띄우자마자 한국어 TTS 로 읽어 준다
            }
            is LiveOut.Failed -> {
                updateCard(
                    CardUi(
                        mode = liveMode,
                        status = "답을 받지 못했어요.",
                        body = out.message,
                        hasImage = !liveImage.isNullOrEmpty(),
                        hasAnswer = liveAnswer != null,
                    ),
                )
            }
        }
    }

    /** "앱에서 크게": 지금 답과 화면 사진을 들고 앱 대화를 연다. (필요할 때만) */
    private fun openInApp() {
        val ans = liveAnswer ?: return
        LiveRelay.pending = LiveRelay.Share(liveMode, liveQuestion ?: "", ans, liveImage)
        MainActivity.askLive()
        val intent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(MainActivity.EXTRA_LIVE, true)
        }
        runCatching { startActivity(intent) }
        stopSpeakingInternal()
        closeCard()
    }

    // ------------------------------------------------------------------ speech (TTS) & follow-up mic

    private fun initTts() {
        runCatching {
            tts = TextToSpeech(this) { status ->
                if (status != TextToSpeech.SUCCESS) {
                    ttsReady = false
                    ttsError = "이 휴대폰의 음성(TTS)을 켤 수 없어요."
                    return@TextToSpeech
                }
                val t = tts ?: return@TextToSpeech
                runCatching {
                    t.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build(),
                    )
                }
                val res = runCatching { t.setLanguage(Locale.KOREAN) }.getOrDefault(TextToSpeech.LANG_NOT_SUPPORTED)
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    ttsError = "이 휴대폰에 한국어 음성이 없어요. Android 설정 → 텍스트 음성 변환에서 설치해 주세요."
                } else {
                    ttsReady = true
                    ttsError = null
                }
                t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String) {
                        handler.post { if (ttsSpeaking && id == currentUtterance) orbState = OrbMath.STATE_SPEAKING }
                    }
                    override fun onDone(id: String) {
                        handler.post { onSpeechEnded(id) }
                    }
                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String) {
                        handler.post { onSpeechEnded(id) }
                    }
                    override fun onError(id: String, errorCode: Int) {
                        handler.post { onSpeechEnded(id) }
                    }
                    override fun onStop(id: String, interrupted: Boolean) {
                        handler.post { onSpeechEnded(id) }
                    }
                })
            }
        }.onFailure {
            tts = null
            ttsReady = false
            ttsError = "이 휴대폰의 음성(TTS)을 켤 수 없어요."
        }
    }

    private fun onSpeechEnded(id: String) {
        if (id != currentUtterance) return
        ttsSpeaking = false
        if (orbState == OrbMath.STATE_SPEAKING) orbState = OrbMath.STATE_IDLE
        if (cardUi?.speaking == true) {
            cardUi = cardUi?.copy(speaking = false)
            renderCard()
        }
    }

    private fun startSpeaking(answer: String) {
        val speech = LiveSolve.ttsText(answer)
        if (speech.isEmpty()) return
        val t = tts
        if (t == null || !ttsReady) {
            if (cardUi != null) {
                cardUi = cardUi?.copy(speaking = false, status = ttsError ?: "음성(TTS)이 아직 준비되지 않았어요.")
                renderCard()
            }
            return
        }
        val id = "live-${++utteranceId}"
        currentUtterance = id
        runCatching { t.stop() }
        ttsSpeaking = true
        orbState = OrbMath.STATE_SPEAKING
        cardUi = cardUi?.copy(speaking = true, listening = false, status = "")
        renderCard()
        val res = runCatching { t.speak(speech, TextToSpeech.QUEUE_FLUSH, null, id) }.getOrDefault(TextToSpeech.ERROR)
        if (res == TextToSpeech.ERROR) {
            ttsSpeaking = false
            if (orbState == OrbMath.STATE_SPEAKING) orbState = OrbMath.STATE_IDLE
            cardUi = cardUi?.copy(speaking = false, status = "음성을 재생하지 못했어요.")
            renderCard()
        }
    }

    private fun stopSpeakingInternal() {
        runCatching { tts?.stop() }
        ttsSpeaking = false
        if (orbState == OrbMath.STATE_SPEAKING) orbState = OrbMath.STATE_IDLE
    }

    private fun stopSpeaking() {
        stopSpeakingInternal()
        if (cardUi?.speaking == true) {
            cardUi = cardUi?.copy(speaking = false)
            renderCard()
        }
    }

    private fun cancelRecognizing() {
        if (!recognizing) return
        recognizing = false
        runCatching { recognizer?.cancel() }
    }

    /** "이어 묻기": 음성 인식으로 질문 한 마디를 받아 같은 화면으로 다시 묻는다. */
    private fun listenFollowUp() {
        if (recognizing || liveBusy) return
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            cardUi = cardUi?.copy(status = "마이크 권한이 없어요. 앱 설정에서 마이크를 허용해 주세요.", listening = false)
            renderCard()
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            cardUi = cardUi?.copy(status = "이 휴대폰에는 음성 인식이 없어요. '앱에서 크게'로 이어서 물어봐 주세요.", listening = false)
            renderCard()
            return
        }
        stopSpeakingInternal()
        val r = recognizer ?: runCatching { SpeechRecognizer.createSpeechRecognizer(this) }.getOrNull()?.also { recognizer = it }
        if (r == null) {
            cardUi = cardUi?.copy(status = "음성 인식을 열지 못했어요. 다시 눌러 주세요.", listening = false)
            renderCard()
            return
        }
        recognizing = true
        cardUi = cardUi?.copy(status = "듣고 있어요… 물어볼 말을 해 주세요.", listening = true, speaking = false)
        renderCard()
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle?) {
                recognizing = false
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                if (text.isEmpty()) {
                    cardUi = cardUi?.copy(status = "무슨 말인지 못 들었어요. 다시 눌러 주세요.", listening = false)
                    renderCard()
                } else {
                    askLive(liveMode, text)
                }
            }

            override fun onError(error: Int) {
                recognizing = false
                cardUi = cardUi?.copy(status = recognitionErrorText(error), listening = false)
                renderCard()
            }

            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        runCatching {
            r.cancel()
            r.startListening(
                Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR")
                },
            )
        }.onFailure {
            recognizing = false
            cardUi = cardUi?.copy(status = "음성 인식을 시작하지 못했어요. 다시 눌러 주세요.", listening = false)
            renderCard()
        }
    }

    private fun recognitionErrorText(error: Int): String = when (error) {
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "무슨 말인지 못 들었어요. 다시 눌러 주세요."
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "마이크 권한이 없어요. 앱 설정에서 마이크를 허용해 주세요."
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "음성 인식기가 지금 바빠요. 잠시 뒤에 다시 눌러 주세요."
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER,
        SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> "음성 인식 서버에 연결하지 못했어요. 다시 눌러 주세요."
        else -> "음성 인식을 하지 못했어요 (오류 $error). 다시 눌러 주세요."
    }

    // ------------------------------------------------------------------ live card (말풍선)

    private fun hideCardView() {
        card?.let { c -> runCatching { manager.removeView(c) } }
        card = null
        cardParams = null
    }

    private fun closeCard() {
        hideCardView()
        cardUi = null
        cardX = -1
        cardY = -1
    }

    private fun updateCard(ui: CardUi) {
        cardUi = ui
        renderCard()
    }

    /** 오브 옆/아래에 뜨는 반투명 다크 네이비 글래스 말풍선. 내용이 바뀔 때마다 새로 그린다. */
    private fun renderCard() {
        val ui = cardUi
        if (ui == null) {
            hideCardView()
            return
        }
        val d = density
        val (sw, sh) = screenSize()
        val gap = (10 * d).toInt()
        val cardW = min(sw - gap * 2, (340 * d).toInt()).coerceAtLeast(min(sw - gap * 2, (220 * d).toInt()))
        val padH = (14 * d).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padH, (12 * d).toInt(), padH, (12 * d).toInt())
            background = GradientDrawable().apply {
                cornerRadius = 20 * d
                setColor(0xF00B1424.toInt()) // 반투명 다크 네이비 글래스
                setStroke((1 * d).toInt(), 0x803FC8FF.toInt())
            }
        }

        // 머리글: 제목 + 닫기 ✕ (이 줄을 끌어 말풍선을 옮긴다)
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            isClickable = true
        }
        val title = TextView(this).apply {
            text = "✦ " + LiveSolve.titleFor(ui.mode)
            textSize = 14f
            setTextColor(0xFF7FDBFF.toInt())
            setTypeface(typeface, Typeface.BOLD)
        }
        header.addView(title, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        val close = TextView(this).apply {
            text = "✕"
            textSize = 16f
            setTextColor(0xFFB8D8F0.toInt())
            gravity = Gravity.CENTER
            val s = (32 * d).toInt()
            minWidth = s
            minHeight = s
            setPadding((6 * d).toInt(), 0, (6 * d).toInt(), 0)
            setOnClickListener {
                stopSpeakingInternal()
                cancelRecognizing()
                closeCard()
            }
        }
        header.addView(close)
        root.addView(header)

        // 상태줄 (생각 중 / 듣는 중 / 오류 안내)
        val status = TextView(this).apply {
            text = ui.status
            textSize = 12f
            setTextColor(0xFF8FD8FF.toInt())
            visibility = if (ui.status.isBlank()) View.GONE else View.VISIBLE
            setPadding(0, (3 * d).toInt(), 0, (4 * d).toInt())
        }
        root.addView(status)

        // 본문 (스크롤)
        val body = TextView(this).apply {
            text = ui.body
            textSize = 15f
            setTextColor(0xFFF4FBFF.toInt())
            setLineSpacing((2 * d).toFloat(), 1f)
            val pv = (4 * d).toInt()
            setPadding(0, pv, 0, pv)
        }
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = true
            visibility = if (ui.body.isBlank()) View.GONE else View.VISIBLE
            addView(body, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
        root.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        fun pill(label: String, enabled: Boolean, primary: Boolean, fontSize: Float = 13f, onClick: () -> Unit): TextView = TextView(this).apply {
            text = label
            textSize = fontSize
            gravity = Gravity.CENTER
            setTextColor(if (primary) 0xFF06121E.toInt() else 0xFFE8F7FF.toInt())
            background = GradientDrawable().apply {
                cornerRadius = 16 * d
                setColor(if (primary) 0xFF6FD3FF.toInt() else 0xCC16283F.toInt())
                if (!primary) setStroke((1 * d).toInt(), 0x553FC8FF.toInt())
            }
            val vp = (9 * d).toInt()
            val hp = (8 * d).toInt()
            setPadding(hp, vp, hp, vp)
            isEnabled = enabled
            alpha = if (enabled) 1f else 0.45f
            setOnClickListener { onClick() }
        }

        val gapPx = (6 * d).toInt()
        fun rowParams(weight: Float, endMargin: Boolean): LinearLayout.LayoutParams =
            LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, weight).apply { if (endMargin) marginEnd = gapPx }

        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, (8 * d).toInt(), 0, 0)
        }

        // 첫째 줄: 이어 묻기 · 다시 찍기
        val row1 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val follow = pill(if (ui.listening) "듣는 중… (멈추기)" else "이어 묻기", enabled = ui.hasImage && !ui.busy, primary = false) {
            if (recognizing) {
                cancelRecognizing()
                cardUi = cardUi?.copy(status = "듣기를 멈췄어요.", listening = false)
                renderCard()
            } else if (ui.hasImage) {
                listenFollowUp()
            }
        }
        val retake = pill("다시 찍기", enabled = !ui.busy && !ui.listening, primary = false) { startLive(liveMode) }
        row1.addView(follow, rowParams(1f, true))
        row1.addView(retake, rowParams(1f, false))
        actions.addView(row1)

        // 둘째 줄: 읽기 멈춤/다시 읽기 · 앱에서 크게 · 닫기
        val row2 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, (6 * d).toInt(), 0, 0)
        }
        if (ui.hasAnswer && !ui.busy) {
            val speakBtn = pill(if (ui.speaking) "읽기 멈춤" else "다시 읽기", enabled = true, primary = ui.speaking, fontSize = 12f) {
                if (ui.speaking) stopSpeaking() else liveAnswer?.let { startSpeaking(it) }
            }
            row2.addView(speakBtn, rowParams(1f, true))
            val big = pill("앱에서 크게", enabled = true, primary = false, fontSize = 12f) { openInApp() }
            row2.addView(big, rowParams(1f, true))
        }
        val closeBtn = pill("닫기", enabled = true, primary = false, fontSize = 12f) {
            stopSpeakingInternal()
            cancelRecognizing()
            closeCard()
        }
        row2.addView(closeBtn, rowParams(1f, false))
        actions.addView(row2)
        root.addView(actions)

        // 끌어서 옮기기 (머리글 잡고)
        header.setOnTouchListener(object : View.OnTouchListener {
            private var downRawX = 0f
            private var downRawY = 0f
            private var startX = 0
            private var startY = 0
            private var moved = false
            private val slop by lazy { ViewConfiguration.get(this@OrbOverlayService).scaledTouchSlop }

            override fun onTouch(v: View, e: MotionEvent): Boolean {
                val lp = cardParams ?: return false
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        downRawX = e.rawX
                        downRawY = e.rawY
                        startX = lp.x
                        startY = lp.y
                        moved = false
                        return true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = e.rawX - downRawX
                        val dy = e.rawY - downRawY
                        if (!moved && hypot(dx.toDouble(), dy.toDouble()) > slop) moved = true
                        if (moved) {
                            val cw = card?.width ?: cardW
                            val ch = card?.height ?: 0
                            lp.x = (startX + dx.toInt()).coerceIn(0, maxOf(0, sw - cw))
                            lp.y = (startY + dy.toInt()).coerceIn(0, maxOf(0, sh - maxOf(ch, 1)))
                            cardX = lp.x
                            cardY = lp.y
                            card?.let { c -> runCatching { manager.updateViewLayout(c, lp) } }
                        }
                        return true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> return true
                }
                return false
            }
        })

        if (cardX < 0 || cardY < 0) {
            // 오브 옆/아래: 가운데 정렬, 오브가 화면 아래쪽이면 위로 띄운다
            val op = params
            val cx0 = if (op != null) (op.x + orbSize / 2 - cardW / 2).coerceIn(gap, maxOf(gap, sw - cardW - gap)) else gap
            val cy0 = if (op != null) {
                if (op.y + orbSize / 2 > sh / 2) (op.y - (sh * 0.46f).toInt()).coerceAtLeast(gap)
                else (op.y + orbSize + gap).coerceAtMost(maxOf(gap, sh - gap - (220 * d).toInt()))
            } else gap
            cardX = cx0
            cardY = cy0
        }

        val lp = WindowManager.LayoutParams(
            cardW,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = cardX
            y = cardY
        }

        hideCardView()
        val added = runCatching { manager.addView(root, lp) }.isSuccess
        if (!added) {
            cardUi = null
            return
        }
        card = root
        cardParams = lp

        // 본문은 화면 높이의 42% 까지만 보이고 넘치면 스크롤된다
        val maxBody = (sh * 0.42f).toInt().coerceAtLeast((110 * d).toInt())
        scroll.post {
            val innerW = scroll.width - scroll.paddingLeft - scroll.paddingRight
            if (innerW > 0 && ui.body.isNotBlank()) {
                body.measure(
                    View.MeasureSpec.makeMeasureSpec(innerW, View.MeasureSpec.AT_MOST),
                    View.MeasureSpec.makeMeasureSpec(maxBody, View.MeasureSpec.AT_MOST),
                )
                val h = min(maxBody, body.measuredHeight).coerceAtLeast((24 * d).toInt())
                val slp = scroll.layoutParams
                if (slp.height != h) {
                    slp.height = h
                    scroll.layoutParams = slp
                }
            }
        }
        // 화면 밖으로 넘치면 위로 밀어 올린다
        root.post {
            val c = card ?: return@post
            val clp = cardParams ?: return@post
            val ch = root.height
            var changed = false
            if (clp.y + ch > sh - gap) {
                clp.y = maxOf(gap, sh - gap - ch)
                changed = true
            }
            if (clp.y < gap) {
                clp.y = gap
                changed = true
            }
            if (changed) {
                cardY = clp.y
                runCatching { manager.updateViewLayout(c, clp) }
            }
        }
    }

    // ------------------------------------------------------------------ neural particle orb view

    /**
     * 뉴럴 입자 오브: 매끈한 RadialGradient 공 대신 첨부 이미지처럼
     * 유기적 껍질 2겹 + 파란 입자 ~220개 + 안쪽 신경망(노드 14·시냅스 선) + 중심 코어 글로우를 그린다.
     */
    private class OrbView(context: Context) : View(context) {
        private val d = context.resources.displayMetrics.density
        private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val shellFill = Paint(Paint.ANTI_ALIAS_FLAG)
        private val shellStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
        }
        private val path = Path()
        private val particles = OrbMath.particles()
        private val nodes = OrbMath.nodes()
        private val links = OrbMath.links(nodes)
        private val palette = intArrayOf(
            0xFF0088FF.toInt(), // 코발트 블루
            0xFF29B6FF.toInt(), // 밝은 하늘
            0xFF0052CC.toInt(), // 진한 파랑
            0xFF8CE6FF.toInt(), // 연한 시안
        )

        private var state = OrbMath.STATE_IDLE
        private var time = 0f
        private var yaw = 0f
        private var pitch = 0f
        private var breath = 0.5f
        private val drawn = arrayOfNulls<OrbMath.Screen>(nodes.size)

        fun setAnim(state: Int, time: Float, yaw: Float, pitch: Float, breath: Float) {
            this.state = state
            this.time = time
            this.yaw = yaw
            this.pitch = pitch
            this.breath = breath
            invalidate()
        }

        private fun argb(alpha: Int, r: Int, g: Int, b: Int): Int = Color.argb(alpha.coerceIn(0, 255), r, g, b)
        private fun argbF(alpha: Float, r: Int, g: Int, b: Int): Int = Color.argb((alpha * 255f).toInt().coerceIn(0, 255), r, g, b)

        override fun onDraw(canvas: Canvas) {
            val w = width.toFloat()
            val h = height.toFloat()
            if (w <= 0f || h <= 0f) return
            val cx = w / 2f
            val cy = h / 2f
            val unit = min(cx, cy)
            val f = OrbMath.frame(state, time)
            val bright = f.brightness
            val R = unit * 0.60f * (0.93f + 0.09f * breath) // 숨쉬기: 살짝 커졌다 작아진다

            // 1) 바깥 은은한 글로우
            val glowR = min(unit, R * (1.58f + 0.16f * f.energy + 0.10f * breath))
            glowPaint.shader = RadialGradient(
                cx, cy, glowR,
                intArrayOf(
                    argb((0x26 + 0x3A * bright).toInt(), 0x2E, 0xA6, 0xFF),
                    argb((0x18 + 0x22 * bright).toInt(), 0x09, 0x4F, 0xD6),
                    argb(0, 0, 0, 0),
                ),
                floatArrayOf(0f, 0.55f, 1f),
                Shader.TileMode.CLAMP,
            )
            canvas.drawCircle(cx, cy, glowR, glowPaint)

            // 2) 유기적 껍질 2겹 (뒤 유령 껍질 → 앞 껍질)
            drawShell(canvas, cx, cy, R * 1.07f, f, seed = 1.7f, fillAlpha = 0.52f, strokeAlpha = 0.38f, coin = false)
            drawShell(canvas, cx, cy, R, f, seed = 0f, fillAlpha = 0.92f, strokeAlpha = 0.62f, coin = true)

            // 3) 중심 코어 글로우
            val coreR = R * 0.64f
            glowPaint.shader = RadialGradient(
                cx, cy, coreR,
                intArrayOf(
                    argb((0x4C + 0x46 * bright).toInt(), 0x9A, 0xEE, 0xFF),
                    argb((0x14 + 0x1E * bright).toInt(), 0x29, 0xB6, 0xFF),
                    argb(0, 0, 0, 0),
                ),
                floatArrayOf(0f, 0.48f, 1f),
                Shader.TileMode.CLAMP,
            )
            canvas.drawCircle(cx, cy, coreR, glowPaint)

            // 4) 입자 ~220개 (뒤 반구 → 앞 반구 순으로 겹쳐 그린다)
            val twinkleSpeed = 1.8f + 1.6f * f.energy
            for (pass in 0..1) {
                for (p in particles) {
                    val dir = OrbMath.unit(p.theta, p.phi)
                    val n = OrbMath.shell(p.theta, dir.y, time, f.energy, seed = if (p.radius > 0.8f) 0f else 1.3f)
                    val rr = p.radius * n
                    val v = OrbMath.rotate(OrbMath.Vec3(dir.x * rr, dir.y * rr, dir.z * rr), yaw, pitch)
                    val front = v.z >= 0f
                    if ((pass == 1) != front) continue
                    val s = OrbMath.project(v, cx, cy, R)
                    val depthA = 0.35f + 0.65f * ((s.depth + 1f) / 2f)
                    val tw = 0.55f + 0.45f * sin(time * twinkleSpeed + p.twinkle)
                    val a = (p.alpha * depthA * tw * (0.70f + 0.30f * bright)).coerceIn(0.04f, 1f)
                    val color = palette[p.color]
                    dotPaint.color = argb((a * 255f).toInt(), (color shr 16) and 0xFF, (color shr 8) and 0xFF, color and 0xFF)
                    val sizePx = p.size * d * (0.62f + 0.42f * s.scale)
                    canvas.drawCircle(s.x, s.y, sizePx, dotPaint)
                }
            }

            // 5) 신경망: 노드(시냅스 점)를 먼저 투영하고 가까운 노드끼리 선을 긋는다
            for (i in nodes.indices) {
                val node = nodes[i]
                val sz = 1f + 0.05f * sin(time * 1.3f + i * 1.7f)
                val v = OrbMath.rotate(OrbMath.Vec3(node.x * sz, node.y * sz, node.z * sz), yaw * 0.92f + 0.4f, pitch)
                drawn[i] = OrbMath.project(v, cx, cy, R)
            }
            for ((idx, pair) in links.withIndex()) {
                val a = drawn[pair.first] ?: continue
                val b = drawn[pair.second] ?: continue
                val g = OrbMath.synapseGlow(idx, time, f.energy)
                val depth = (((a.depth + b.depth) / 2f) + 1f) / 2f
                val alpha = (g * (0.30f + 0.70f * depth)).coerceIn(0f, 1f)
                linePaint.color = argb((alpha * 0.78f * 255f).toInt(), 0xB4, 0xEA, 0xFF)
                linePaint.strokeWidth = (0.45f + 0.55f * depth) * d * 0.6f + 0.35f
                canvas.drawLine(a.x, a.y, b.x, b.y, linePaint)
            }
            for (i in nodes.indices) {
                val s = drawn[i] ?: continue
                val depth = ((s.depth + 1f) / 2f).coerceIn(0f, 1f)
                val tw = 0.55f + 0.45f * sin(time * 2.2f + i * 1.3f)
                val r = (1.05f + 1.45f * depth) * d
                dotPaint.color = argbF((0.16f + 0.30f * depth) * (0.7f + 0.3f * bright), 0x29, 0xB6, 0xFF)
                canvas.drawCircle(s.x, s.y, r * 2.3f, dotPaint)
                dotPaint.color = argbF((0.55f + 0.45f * tw * depth).coerceAtMost(1f), 0xEC, 0xFA, 0xFF)
                canvas.drawCircle(s.x, s.y, r * 0.82f, dotPaint)
            }

            // 6) 왼쪽 위 작은 하이라이트
            dotPaint.color = argbF((50f + 120f * bright) / 255f, 255, 255, 255)
            canvas.drawCircle(cx - R * 0.26f, cy - R * 0.32f, R * 0.07f * (0.6f + 0.5f * breath), dotPaint)
        }

        private fun drawShell(
            canvas: Canvas,
            cx: Float,
            cy: Float,
            radius: Float,
            f: OrbMath.Frame,
            seed: Float,
            fillAlpha: Float,
            strokeAlpha: Float,
            coin: Boolean,
        ) {
            path.reset()
            val steps = 72
            val amp = 0.96f + 0.08f * f.energy
            for (i in 0..steps) {
                val ang = i.toFloat() / steps * OrbMath.TWO_PI
                val r = radius * OrbMath.contour(ang, time, f.energy, seed) * amp
                val x = cx + cos(ang) * r
                val y = cy + sin(ang) * r
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            path.close()
            val a0 = (fillAlpha * (0.50f + 0.50f * f.brightness)).coerceIn(0f, 1f)
            if (coin) {
                shellFill.shader = RadialGradient(
                    cx - radius * 0.18f, cy - radius * 0.22f, radius * 1.4f,
                    intArrayOf(
                        argbF(a0 * 0.42f, 0x3F, 0xC8, 0xFF),
                        argbF(a0 * 0.26f, 0x0B, 0x5C, 0xD6),
                        argbF(a0 * 0.14f, 0x07, 0x3A, 0x8C),
                    ),
                    floatArrayOf(0f, 0.58f, 1f),
                    Shader.TileMode.CLAMP,
                )
                canvas.drawPath(path, shellFill)
            } else {
                // 뒤 유령 껍질: 아주 옅은 푸른 안개
                shellFill.shader = RadialGradient(
                    cx + radius * 0.10f, cy + radius * 0.08f, radius * 1.25f,
                    intArrayOf(
                        argbF(a0 * 0.18f, 0x29, 0xB6, 0xFF),
                        argbF(a0 * 0.08f, 0x0B, 0x5C, 0xD6),
                        argb(0, 0, 0, 0),
                    ),
                    floatArrayOf(0f, 0.62f, 1f),
                    Shader.TileMode.CLAMP,
                )
                canvas.drawPath(path, shellFill)
            }
            shellStroke.color = argbF(strokeAlpha * (0.65f + 0.35f * f.brightness), 0x8C, 0xE6, 0xFF)
            shellStroke.strokeWidth = 0.9f * d
            canvas.drawPath(path, shellStroke)
        }
    }

    companion object {
        private const val PREFS = "grum_orb"
        private const val KEY_ROAMING = "roaming"
        private const val FRAME_MS = 42L // 약 24fps: 저전력이면서 입자 울렁임이 부드럽다
        private const val ROAM_SPEED_DP = 14f // 배회 속도 (dp/초): 아주 천천히
        private const val SETTLE_SPEED_DP = 320f // 놓았을 때 가장자리로 붙는 속도
        private const val REST_MIN_MS = 2500L
        private const val REST_SPREAD_MS = 5000f
        private const val MENU_MS = 5200L
        private const val LIVE_MAX_SIDE = 1280 // 화면 캡처 긴 변 최대 px
        private const val LIVE_QUALITY = 78 // JPEG 품질 %

        @Volatile private var instance: OrbOverlayService? = null

        @Volatile var on = false
            private set

        fun canDraw(context: Context): Boolean =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

        /** 배회 모드 설정 (SharedPreferences). 기본값 ON. */
        fun isRoaming(context: Context): Boolean =
            runCatching { context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ROAMING, true) }.getOrDefault(true)

        fun setRoaming(context: Context, enabled: Boolean) {
            runCatching { context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ROAMING, enabled).apply() }
            instance?.applyRoaming(enabled)
        }

        fun start(context: Context) {
            runCatching { context.startService(Intent(context, OrbOverlayService::class.java)) }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, OrbOverlayService::class.java)) }
        }

        /** ScreenCaptureActivity(투명 동의 창)가 한 장 찍은 결과를 실시간 풀이 말풍선으로 넘긴다. */
        fun deliverLive(result: CaptureResult?, mode: String) {
            instance?.deliverLiveResult(result, mode)
        }
    }
}
