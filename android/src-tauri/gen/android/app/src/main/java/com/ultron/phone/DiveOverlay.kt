package com.ultron.phone

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * 🪂 구름 다이브 화면 창 — 상태 배지(탭하면 멈춤) · 번호표(1..N) · 노란 고리 · 말풍선.
 *
 * clover OverlayService(PR #490)의 교훈을 처음부터 넣었어요.
 *  - 모든 창(배지·손 단추·번호표·고리·말풍선)은 프로세스 전체가 함께 쓰는 이 객체의 참조로만 띄우고 내려요.
 *    서비스 인스턴스가 새로 만들어져도 옛 창이 화면에 남지 않게, 어느 시점에 정리해도 남김없이 지워져요.
 *  - '탭 멈춤' 배지를 누르면 그 자리에서 곧바로 배지·번호표·고리를 내려요 (DiveService.stopFromHud).
 *  - 다이브가 꺼진 뒤 늦게 도착한 배지·번호표·고리 요청은 그리지 않아요 (DiveService.isActive 검사).
 *  - 번호표는 나중에 붙는 창이라 배지·손 단추 위에 떠요. 그 사각형에 걸리는 번호는 건너뛰어
 *    '탭 멈춤' 터치를 가로채지 않게 해요.
 *  - 서비스 onDestroy / onUnbind 에서 detach() → 모든 창을 내려요.
 *
 * 창 종류: 접근성 서비스 위에 그리는 TYPE_ACCESSIBILITY_OVERLAY 라 '다른 앱 위에 표시' 권한이 따로 필요 없어요.
 */
object DiveOverlay {
    private val main = Handler(Looper.getMainLooper())

    @Volatile private var service: AccessibilityService? = null
    @Volatile private var wm: WindowManager? = null

    private var hud: TextView? = null
    private var hudLp: WindowManager.LayoutParams? = null
    private var bar: LinearLayout? = null
    private var barLp: WindowManager.LayoutParams? = null
    private val nums = ArrayList<View>()
    private var mark: View? = null
    private var markTask: Runnable? = null
    private var bubble: TextView? = null
    private var bubbleTask: Runnable? = null

    @Volatile private var phase: String = "off"
    @Volatile private var heard: String = ""
    private var heardAt: Long = 0L
    private val heardClear = Runnable { heard = ""; heardAt = 0L; refreshHudText() }

    private fun dp(v: Int): Int = (v * (service?.resources?.displayMetrics?.density ?: 2.75f)).toInt().coerceAtLeast(1)

    private fun overlayType(): Int =
        if (service != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE

    /** 접근성 서비스가 붙었어요. 옛 인스턴스가 남긴 창이 있으면 먼저 내려요. */
    fun attach(s: AccessibilityService) {
        main.post {
            val m = runCatching { s.getSystemService(Context.WINDOW_SERVICE) as? WindowManager }.getOrNull() ?: return@post
            if (wm != null && wm !== m) dismissAllNow()
            service = s
            wm = m
        }
    }

    /** 접근성 연결이 끊겼어요: 남은 창을 전부 내리고 참조를 비워요. */
    fun detach(s: AccessibilityService?) {
        main.post {
            if (s == null || service === s) {
                dismissAllNow()
                service = null
                wm = null
                phase = "off"
            }
        }
    }

    /** 배지 단계: "listening" · "running" · ""/"off"(숨김). 다이브가 꺼져 있으면 늦게 와도 숨겨요. */
    fun showHud(phase0: String) {
        val p = if (DiveService.isActive()) phase0 else "off"
        main.post { showHudNow(p) }
    }

    /** 듣는 중 부분 인식 글자("듣는 중: …")를 배지에 짧게 보여 줘요. */
    fun setHeard(text: String) {
        main.post {
            val t = text.trim()
            if (t.isEmpty()) return@post
            heard = t
            heardAt = SystemClock.uptimeMillis()
            refreshHudText()
            main.removeCallbacks(heardClear)
            main.postDelayed(heardClear, 1800L)
        }
    }

    /**
     * 번호표. xs·ys 는 번호를 놓을 화면 픽셀(번호 가운데), onTap 은 번호를 손으로 눌렀을 때.
     * 이미 다이브가 멈췄거나 창이 없으면 그리지 않아요.
     */
    fun showNumbers(xs: IntArray, ys: IntArray, onTap: (Int) -> Unit) {
        main.post { showNumbersNow(xs, ys, onTap) }
    }

    fun hideNumbers() {
        main.post { hideNumbersNow() }
    }

    /** 지금 누르는 자리에 노란 고리를 0.55초 보여 줘요(터치는 통과). */
    fun showMark(x: Int, y: Int) {
        main.post { showMarkNow(x, y) }
    }

    /** 말풍선 한 줄(터치 통과 · 잠시 뒤 사라져요). */
    fun say(text: String?, ms: Long = 1400L) {
        val t = text?.trim().orEmpty()
        if (t.isEmpty()) return
        main.post { showBubbleNow(t, ms) }
    }

    /** 창을 전부 내려요(서비스 중지·멈춤·해제). */
    fun dismissAll() {
        main.post { dismissAllNow() }
    }

    // ────────────────────────────── main thread 아래 ──────────────────────────────

    private fun showHudNow(phase0: String) {
        val p = if (DiveService.isActive()) phase0 else "off"
        if (p.isEmpty() || p == "off") {
            phase = ""
            hideHudNow()
            return
        }
        phase = p
        val label = DiveRules.phaseLabel(p)
        val m = wm
        if (label.isEmpty() || m == null) { hideHudNow(); return }
        if (hud == null) {
            val t = TextView(service ?: return).apply {
                textSize = 12f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
                setPadding(dp(11), dp(6), dp(11), dp(6))
                background = GradientDrawable().apply {
                    cornerRadius = dp(14).toFloat()
                    setColor(0xEE10243E.toInt())
                    setStroke(dp(1), 0xAA7DF9FF.toInt())
                }
                elevation = dp(4).toFloat()
                contentDescription = "다이브 모드 상태 · 눌러서 멈추기"
                setOnClickListener { DiveService.stopFromHud() }
            }
            val lp = WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT,
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = dp(10)
                y = dp(6)
            }
            try { m.addView(t, lp); hud = t; hudLp = lp } catch (_: Throwable) { hud = null; hudLp = null; return }
        }
        refreshHudText()
        showBarNow()
        positionBarNow()
    }

    private fun refreshHudText() {
        val t = hud ?: return
        var label = DiveRules.phaseLabel(phase)
        if (phase == "listening" && heard.isNotEmpty() && SystemClock.uptimeMillis() - heardAt < 2500L) {
            label = "🎙️ " + DiveRules.partialLabel(heard, 18)
        }
        if (label.isEmpty()) return
        runCatching { t.text = "$label · 탭 멈춤" }
    }

    /** 손 단추(🔢 번호 켜고 끄기). 단추 밖은 터치가 그대로 통과해요. */
    private fun showBarNow() {
        if (bar != null || wm == null || service == null) return
        val bar0 = LinearLayout(service).apply {
            orientation = LinearLayout.HORIZONTAL
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(0x9910243E.toInt())
                setStroke(dp(1), 0x667DF9FF.toInt())
            }
            setPadding(dp(4), dp(3), dp(4), dp(3))
            elevation = dp(4).toFloat()
        }
        val b = TextView(service).apply {
            text = "🔢"
            textSize = 17f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            contentDescription = "번호표 켜고 끄기"
            setOnClickListener { DiveService.toggleNumbers() }
        }
        bar0.addView(b, LinearLayout.LayoutParams(dp(46), dp(42)))
        val lp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP or Gravity.START; x = dp(10); y = dp(6) + dp(32) }
        try { wm?.addView(bar0, lp); bar = bar0; barLp = lp } catch (_: Throwable) { bar = null; barLp = null }
    }

    /** 손 단추를 배지 바로 아래에 붙여요. */
    private fun positionBarNow() {
        val h = hud ?: return
        val bp = barLp ?: return
        val hl = hudLp ?: return
        runCatching { h.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED) }
        val hh = h.measuredHeight
        if (hh <= 0) return
        bp.x = hl.x
        bp.y = hl.y + hh + dp(3)
        runCatching { wm?.updateViewLayout(bar, bp) }
    }

    private fun hideBarNow() {
        val b = bar ?: return
        bar = null
        barLp = null
        removeWindow(b)
    }

    private fun hideHudNow() {
        hideBarNow()
        val h = hud ?: return
        hud = null
        hudLp = null
        removeWindow(h)
    }

    /** 배지·손 단추가 차지한 화면 사각형(px). 번호 동그라미가 그 위에 겹쳐 '탭 멈춤' 터치를 가로채지 않게. */
    private fun chromeRect(probe: View?, l: WindowManager.LayoutParams?, minSize: Int): IntArray? {
        if (probe == null || l == null) return null
        var pw = probe.measuredWidth
        var ph = probe.measuredHeight
        if (pw <= 0 || ph <= 0) {
            runCatching { probe.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED) }
            pw = probe.measuredWidth
            ph = probe.measuredHeight
        }
        return DiveRules.chromeRect(l.x, l.y, pw, ph, minSize)
    }

    private fun showNumbersNow(xs: IntArray, ys: IntArray, onTap: (Int) -> Unit) {
        val m = wm ?: return
        val c = service ?: return
        hideNumbersNow()
        // 다이브가 이미 멈췄는데 늦게 도착한 번호표는 그리지 않아요
        if (!DiveService.isActive()) return
        val k = minOf(xs.size, ys.size)
        val size = dp(28)
        val hudRect = chromeRect(hud, hudLp, size)
        val barRect = chromeRect(bar, barLp, size)
        for (i in 0 until k) {
            val left = maxOf(0, xs[i] - size / 2)
            val top = maxOf(0, ys[i] - size / 2)
            // 배지·손 단추 위에 겹치는 번호는 건너뛰어요(목소리로는 그대로 누를 수 있어요)
            if (DiveRules.skipBadge(hudRect, barRect, left, top, size)) continue
            val t = TextView(c).apply {
                text = (i + 1).toString()
                textSize = 12.5f
                typeface = Typeface.DEFAULT_BOLD
                setTextColor(0xE6141414.toInt())
                gravity = Gravity.CENTER
                setShadowLayer(dp(2).toFloat(), 0f, 0f, 0xCCFFFFFF.toInt())
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(0x8CFFD966.toInt())
                    setStroke(dp(1), 0x99FFFFFF.toInt())
                }
                contentDescription = "${i + 1}번 누르기"
                setOnClickListener { onTap(i) }
            }
            val q = WindowManager.LayoutParams(
                size, size, overlayType(),
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT,
            ).apply { gravity = Gravity.TOP or Gravity.START; x = left; y = top }
            try { m.addView(t, q); nums.add(t) } catch (_: Throwable) { }
        }
    }

    private fun hideNumbersNow() {
        if (nums.isEmpty()) return
        val gone = ArrayList<View>(nums)
        nums.clear()
        for (v in gone) removeWindow(v)
    }

    private fun showMarkNow(x: Int, y: Int) {
        val m = wm ?: return
        val c = service ?: return
        hideMarkNow()
        // 다이브가 멈췄으면 늦게 온 고리도 그리지 않아요
        if (!DiveService.isActive()) return
        val r = dp(24)
        val v = RingView(c)
        val q = WindowManager.LayoutParams(
            r * 2, r * 2, overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP or Gravity.START; this.x = x - r; this.y = y - r }
        try { m.addView(v, q); mark = v } catch (_: Throwable) { mark = null; return }
        val task = Runnable { if (mark === v) hideMarkNow() }
        markTask = task
        main.postDelayed(task, 550L)
    }

    private fun hideMarkNow() {
        markTask?.let { main.removeCallbacks(it) }
        markTask = null
        val v = mark ?: return
        mark = null
        removeWindow(v)
    }

    private fun showBubbleNow(text: String, ms: Long) {
        val m = wm ?: return
        val c = service ?: return
        bubbleTask?.let { main.removeCallbacks(it) }
        val old = bubble
        bubble = null
        if (old != null) removeWindow(old)
        val t = TextView(c).apply {
            this.text = text
            textSize = 13.5f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            maxLines = 3
            setPadding(dp(14), dp(8), dp(14), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                setColor(0xF014141C.toInt())
                setStroke(dp(1), 0xFFFFA94D.toInt())
            }
            elevation = dp(6).toFloat()
        }
        val q = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL; y = dp(64) }
        try { m.addView(t, q); bubble = t } catch (_: Throwable) { bubble = null; return }
        val task = Runnable { if (bubble === t) hideBubbleNow() }
        bubbleTask = task
        main.postDelayed(task, ms.coerceAtLeast(400L))
    }

    private fun hideBubbleNow() {
        bubbleTask?.let { main.removeCallbacks(it) }
        bubbleTask = null
        val v = bubble ?: return
        bubble = null
        removeWindow(v)
    }

    private fun removeWindow(v: View) {
        val m = wm ?: runCatching { v.context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager }.getOrNull()
        if (m == null) return
        runCatching { m.removeViewImmediate(v) }
        runCatching { if (v.isAttachedToWindow) m.removeView(v) }
    }

    private fun dismissAllNow() {
        hideHudNow()
        hideNumbersNow()
        hideMarkNow()
        hideBubbleNow()
        heard = ""
        heardAt = 0L
        main.removeCallbacks(heardClear)
    }

    /** 노란 고리 하나 — 터치는 통과. */
    private class RingView(context: Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            color = 0xFFFFD966.toInt()
            strokeWidth = 3f * context.resources.displayMetrics.density
            setShadowLayer(6f, 0f, 0f, 0x99000000.toInt())
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val r = minOf(width, height) / 2f - paint.strokeWidth
            canvas.drawCircle(width / 2f, height / 2f, r, paint)
        }
    }
}
