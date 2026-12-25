package com.ultron.phone

import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.Shader
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import kotlin.math.hypot

/**
 * 바탕화면 위에 떠 있는 작은 파란 오브 (1차 플로팅 펫).
 * - SYSTEM_ALERT_WINDOW("다른 앱 위에 표시") 권한이 있어야 한다 — 앱 설정의 "바탕화면 오브 켜기"에서 허용.
 * - 끌어서 옮기고, 탭하면 구름 자비스가 열려 바로 들을 수 있다.
 * - 키는 전혀 쓰지 않는다. 켜기/끄기는 CommandPlugin.orb.
 */
class OrbOverlayService : Service() {
    private lateinit var manager: WindowManager
    private var orb: OrbView? = null
    private var params: WindowManager.LayoutParams? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        manager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!canDraw(this)) {
            on = false
            stopSelf()
            return START_NOT_STICKY
        }
        if (orb == null) addOrb()
        on = orb != null
        return START_STICKY
    }

    override fun onDestroy() {
        orb?.let { v -> runCatching { manager.removeView(v) } }
        orb = null
        params = null
        on = false
        super.onDestroy()
    }

    private fun addOrb() {
        val d = resources.displayMetrics.density
        val size = (64 * d).toInt()
        val metrics = resources.displayMetrics
        val p = WindowManager.LayoutParams(
            size,
            size,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = metrics.widthPixels - size - (8 * d).toInt()
            y = metrics.heightPixels / 2
        }
        val view = OrbView(this)
        view.setOnTouchListener(DragTap(p))
        val added = runCatching { manager.addView(view, p) }.isSuccess
        if (!added) return
        orb = view
        params = p
    }

    /** 끌면 위치를 옮기고, 톡 치면(끌지 않았으면) 구름 자비스를 연다. */
    private inner class DragTap(private val p: WindowManager.LayoutParams) : View.OnTouchListener {
        private var downX = 0f
        private var downY = 0f
        private var startX = 0
        private var startY = 0
        private var dragging = false
        private val slop by lazy { ViewConfiguration.get(this@OrbOverlayService).scaledTouchSlop }

        override fun onTouch(v: View, e: MotionEvent): Boolean {
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = p.x
                    startY = p.y
                    dragging = false
                    return true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (!dragging && hypot(dx.toDouble(), dy.toDouble()) > slop) dragging = true
                    if (dragging) {
                        p.x = startX + dx.toInt()
                        p.y = startY + dy.toInt()
                        orb?.let { o -> runCatching { manager.updateViewLayout(o, p) } }
                    }
                    return true
                }
                MotionEvent.ACTION_UP -> {
                    if (dragging) orb?.let { o -> runCatching { manager.updateViewLayout(o, p) } }
                    else openJarvis()
                    return true
                }
            }
            return false
        }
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

    /** 반투명 파란 오브: 가운데가 밝고 가장자리로 퍼지는 원. */
    private class OrbView(context: Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val glow = Paint(Paint.ANTI_ALIAS_FLAG)

        override fun onDraw(canvas: Canvas) {
            val cx = width / 2f
            val cy = height / 2f
            val r = minOf(cx, cy) * 0.62f
            glow.shader = RadialGradient(
                cx, cy, r * 1.55f,
                intArrayOf(0x993FC8FF.toInt(), 0x442F9BFF, 0x00000000, 0x00000000),
                floatArrayOf(0f, 0.55f, 0.86f, 1f), Shader.TileMode.CLAMP,
            )
            canvas.drawCircle(cx, cy, r * 1.55f, glow)
            paint.shader = RadialGradient(
                cx - r * 0.28f, cy - r * 0.32f, r * 1.25f,
                intArrayOf(Color.WHITE, 0xE64FC3FF.toInt(), 0xD90B5CD6.toInt(), 0xB3073A8C.toInt()),
                floatArrayOf(0f, 0.22f, 0.72f, 1f), Shader.TileMode.CLAMP,
            )
            canvas.drawCircle(cx, cy, r, paint)
        }
    }

    companion object {
        @Volatile var on = false
            private set

        fun canDraw(context: Context): Boolean =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

        fun start(context: Context) {
            runCatching { context.startService(Intent(context, OrbOverlayService::class.java)) }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, OrbOverlayService::class.java)) }
        }
    }
}
