package com.ultron.phone

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.widget.Toast

/**
 * 투명한 중간 활동: 다른 앱 화면을 찍으려면 시스템 "화면 공유" 동의가 필요한데,
 * 동의 창의 결과는 Activity만 받을 수 있다. 화면에는 아무것도 그리지 않고
 * (별도 taskAffinity라 구름 자비스 화면을 앞으로 끌어오지 않는다) 동의 → ScreenCaptureService 캡처만 한다.
 *
 * - 앱 안 '새 화면 찍기': background=true → 앱이 뒤로 간 상태에서 아래 앱을 찍고 구름 자비스로 돌아온다.
 * - 오브 '화면 풀이/화면 설명'(v5, live=true): **앱으로 넘어가지 않고** 찍은 결과를
 *   OrbOverlayService.deliverLive 로 넘겨 지금 화면 위 말풍선에서 바로 풀게 한다.
 * 결과는 ScreenCaptureRelay.result 에 남고, JS는 plugin:ultronscreen|take 로 꺼내 간다.
 */
class ScreenCaptureActivity : Activity() {

    private var background = false
    private var live = false
    private var mode = LiveSolve.MODE_EXPLAIN
    private var delivering = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        background = intent?.getBooleanExtra(EXTRA_BACKGROUND, false) == true
        live = intent?.getBooleanExtra(EXTRA_LIVE, false) == true
        mode = intent?.getStringExtra(EXTRA_MODE) ?: LiveSolve.MODE_EXPLAIN
        if (savedInstanceState != null) {
            // 화면 회전 등으로 다시 만들어지면 동의를 처음부터 다시 받는다.
            finish()
            return
        }
        val maxSide = intent?.getIntExtra(ScreenCaptureService.EXTRA_MAX_SIDE, ScreenCaptureRelay.maxSide) ?: ScreenCaptureRelay.maxSide
        val quality = intent?.getIntExtra(ScreenCaptureService.EXTRA_QUALITY, ScreenCaptureRelay.quality) ?: ScreenCaptureRelay.quality
        ScreenCaptureRelay.maxSide = maxSide
        ScreenCaptureRelay.quality = quality
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(mpm.createScreenCaptureIntent(), REQ_CONSENT)
        } catch (e: Exception) {
            deliver(CaptureResult(false, null, "화면 공유 창을 열지 못했어요. 잠시 뒤에 다시 해 보세요.", 0, 0))
        }
    }

    @Deprecated("Activity result")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_CONSENT) return
        if (resultCode != RESULT_OK || data == null) {
            deliver(CaptureResult(false, null, "화면 공유를 허용하지 않았어요. 화면을 설명하려면 동의 창에서 허용을 눌러 주세요.", 0, 0))
            return
        }
        val maxSide = ScreenCaptureRelay.maxSide
        val quality = ScreenCaptureRelay.quality
        ScreenCaptureRelay.result = null
        ScreenCaptureRelay.onCaptureDone = { r -> deliver(r) }
        try {
            ScreenCaptureService.capture(applicationContext, resultCode, data, maxSide, quality)
        } catch (e: Exception) {
            deliver(CaptureResult(false, null, "화면 캡처를 시작하지 못했어요: ${e.message ?: "알 수 없는 오류"}", 0, 0))
        }
    }

    private fun deliver(r: CaptureResult) {
        if (delivering) return
        delivering = true
        ScreenCaptureRelay.onCaptureDone = null
        ScreenCaptureRelay.result = r
        val ended = ScreenCaptureRelay.onCaptureEnded
        ScreenCaptureRelay.onCaptureEnded = null
        runCatching { ended?.invoke() }
        if (live) {
            // 실시간 풀이: 구름 자비스 앱을 열지 않고, 보고 있던 화면 위 말풍선으로 결과를 넘긴다.
            OrbOverlayService.deliverLive(r, mode)
            finish()
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
            return
        }
        if (background || r.ok) {
            // 구름 자비스로 돌아가 결과를 보여 준다. JS가 plugin:ultronscreen|take 로 꺼내 간다.
            MainActivity.askScreen()
            val open = Intent(this, MainActivity::class.java).apply {
                action = Intent.ACTION_MAIN
                addCategory(Intent.CATEGORY_LAUNCHER)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                putExtra(MainActivity.EXTRA_SCREEN, true)
            }
            runCatching { startActivity(open) }
        } else {
            // 오브 메뉴에서 들어왔다가 동의를 거부: 오브를 되돌리고 짧게 알려 준다.
            Toast.makeText(this, r.error ?: "화면을 찍지 못했어요.", Toast.LENGTH_LONG).show()
        }
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }

    companion object {
        const val EXTRA_BACKGROUND = "grum_screen_background"
        /** v5 실시간 풀이: 앱으로 넘어가지 않고 오브 말풍선으로 결과를 돌려준다. */
        const val EXTRA_LIVE = "grum_screen_live"
        const val EXTRA_MODE = "grum_screen_mode"
        private const val REQ_CONSENT = 4701

        /** 오브 메뉴·앱 안 버튼에서 투명 동의 창을 연다. */
        fun start(
            context: Context,
            background: Boolean = false,
            live: Boolean = false,
            mode: String = LiveSolve.MODE_EXPLAIN,
            maxSide: Int = ScreenCaptureRelay.maxSide,
            quality: Int = ScreenCaptureRelay.quality,
        ) {
            val i = Intent(context, ScreenCaptureActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
                putExtra(EXTRA_BACKGROUND, background)
                putExtra(EXTRA_LIVE, live)
                putExtra(EXTRA_MODE, mode)
                putExtra(ScreenCaptureService.EXTRA_MAX_SIDE, maxSide)
                putExtra(ScreenCaptureService.EXTRA_QUALITY, quality)
            }
            runCatching { context.startActivity(i) }
        }
    }
}
