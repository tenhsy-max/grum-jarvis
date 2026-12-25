package com.ultron.phone

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 바탕화면 위에 떠 있는 구름펫형 파란 오브 (v4).
 * - SYSTEM_ALERT_WINDOW("다른 앱 위에 표시") 권한이 있어야 한다 — 앱 설정의 "바탕화면 오브 켜기"에서 허용.
 * - 숨쉬기·반짝임: 부드러운 스케일·글로우 맥동 (약 22fps, 화면이 꺼지면 멈춤, 서비스 종료 시 정리).
 * - 배회 모드(orbRoaming, 기본 ON): 스스로 아주 천천히 화면 가장자리를 따라 돌아다니고, 쉴 때는 가장자리에 붙어 있다.
 *   손가락으로 끌면 즉시 멈추고, 놓으면 가까운 가장자리로 살짝 붙어 쉰다.
 * - 탭 → 미니 메뉴: 말하기 · 화면 설명 · 문제 풀이 · 숨기기(오브 끄기). 바깥을 탭하거나 잠시 지나면 닫힌다.
 * - 키는 전혀 쓰지 않는다. 켜기/끄기·배회 설정은 CommandPlugin.orb.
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
    private var phase = 0f // 숨쉬기 시간(초)
    private var lastTick = 0L
    private var restUntil = 0L
    private var target: OrbRoam.Target? = null
    private var settling: OrbRoam.EdgeSnap? = null
    private var dragging = false
    private var fx = 0f
    private var fy = 0f

    private val closeMenuTask = Runnable { closeMenu() }
    private val restoreOrbTask = Runnable { setOrbVisible(true) }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    screenOn = false
                    closeMenu()
                    stopTicker()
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
        // 가로/세로, 접었다 편 폴더블: 오브가 화면 밖으로 나가지 않게 다시 앉힌다.
        val p = params ?: return
        val (sw, sh) = screenSize()
        val (x, y) = OrbRoam.clamp(p.x, p.y, sw, sh, orbSize)
        fx = x.toFloat()
        fy = y.toFloat()
        moveTo(x, y)
        target = null
        settling = null
        restUntil = SystemClock.uptimeMillis() + REST_MIN_MS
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
        orb?.setPulse(OrbRoam.breath(phase))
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
        if (dragging || menu != null || !roaming) return // 메뉴가 열려 있는 동안은 한 자리에 머문다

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
            "화면 설명" to { startScreenExplain() },
            "문제 풀이" to { openSolveMode() },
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

    /** 지금 다른 앱에 보이는 화면을 찍어 구름 자비스로 설명을 시작한다. */
    private fun startScreenExplain() {
        closeMenu()
        // 찍히는 사진에 오브가 섞이지 않게 잠깐 숨긴다 (캡처가 끝나면 ScreenCaptureRelay가 되돌린다).
        ScreenCaptureRelay.maxSide = 1280
        ScreenCaptureRelay.quality = 78
        ScreenCaptureRelay.result = null
        ScreenCaptureRelay.onCaptureEnded = { handler.post { setOrbVisible(true) } }
        setOrbVisible(false)
        handler.postDelayed(restoreOrbTask, 15000) // 안전장치: 캡처가 끝나지 않아도 15초 뒤 되돌린다
        ScreenCaptureActivity.start(this, background = false)
    }

    /** 문제 풀이 모드로 구름 자비스를 연다. */
    private fun openSolveMode() {
        closeMenu()
        MainActivity.askSolve()
        val intent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(MainActivity.EXTRA_SOLVE, true)
        }
        runCatching { startActivity(intent) }
    }

    /** 숨쉬며 반짝이는 파란 오브. pulse 0..1 로 크기와 빛이 천천히 오간다. */
    private class OrbView(context: Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val glow = Paint(Paint.ANTI_ALIAS_FLAG)
        private val spark = Paint(Paint.ANTI_ALIAS_FLAG)
        private var pulse = 0.5f

        fun setPulse(v: Float) {
            val n = v.coerceIn(0f, 1f)
            if (abs(n - pulse) > 0.004f) {
                pulse = n
                invalidate()
            }
        }

        override fun onDraw(canvas: Canvas) {
            val cx = width / 2f
            val cy = height / 2f
            val base = min(cx, cy) * 0.62f
            val r = base * (0.92f + 0.10f * pulse) // 숨쉬기: 살짝 커졌다 작아진다
            val glowR = r * (1.42f + 0.16f * pulse)
            val glowAlpha = (0x66 + (pulse * 0x30)).toInt().coerceAtMost(0xCC)
            glow.shader = RadialGradient(
                cx, cy, glowR,
                intArrayOf(Color.argb(glowAlpha, 0x3F, 0xC8, 0xFF), 0x332F9BFF, 0x00000000, 0x00000000),
                floatArrayOf(0f, 0.55f, 0.86f, 1f), Shader.TileMode.CLAMP,
            )
            canvas.drawCircle(cx, cy, glowR, glow)
            paint.shader = RadialGradient(
                cx - r * 0.28f, cy - r * 0.32f, r * 1.25f,
                intArrayOf(Color.WHITE, 0xE64FC3FF.toInt(), 0xD90B5CD6.toInt(), 0xB3073A8C.toInt()),
                floatArrayOf(0f, 0.22f, 0.72f, 1f), Shader.TileMode.CLAMP,
            )
            canvas.drawCircle(cx, cy, r, paint)
            // 반짝임: 왼쪽 위 작은 하이라이트가 맥동한다.
            spark.color = Color.argb((70 + (pulse * 140).toInt()).coerceAtMost(255), 255, 255, 255)
            canvas.drawCircle(cx - r * 0.30f, cy - r * 0.36f, r * 0.11f * (0.55f + 0.6f * pulse), spark)
        }
    }

    companion object {
        private const val PREFS = "grum_orb"
        private const val KEY_ROAMING = "roaming"
        private const val FRAME_MS = 45L // 약 22fps: 저전력
        private const val ROAM_SPEED_DP = 14f // 배회 속도 (dp/초): 아주 천천히
        private const val SETTLE_SPEED_DP = 320f // 놓았을 때 가장자리로 붙는 속도
        private const val REST_MIN_MS = 2500L
        private const val REST_SPREAD_MS = 5000f
        private const val MENU_MS = 5200L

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
    }
}
