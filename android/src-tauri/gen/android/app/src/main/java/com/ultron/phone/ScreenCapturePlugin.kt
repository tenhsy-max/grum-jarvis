package com.ultron.phone

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.concurrent.atomic.AtomicBoolean

@InvokeArg
class ScreenCaptureArgs {
    var maxSide: Int = 1280 // 긴 변 최대 px (320..2560)
    var quality: Int = 78 // JPEG 품질 (30..100)
}

@InvokeArg
class OpenUrlArgs {
    var url: String = ""
}

@InvokeArg
class CloverSyncArgs {
    var url: String = ""
    var key: String = ""
    var model: String = ""
}

/**
 * 화면 분석: 다른 앱(문제집·PDF·웹·설정)에 보이는 화면을 MediaProjection으로 한 장 찍어
 * "data:image/jpeg;base64,..." 로 돌려준다. 키는 쓰지 않는다.
 *
 * 흐름
 *  - request: 시스템 "화면 공유" 동의 창 → 결과(granted)를 돌려준다 (ActivityCallback).
 *  - capture: 동의를 한 번만 써서 한 장 찍는다. 동의가 없으면 앱을 죽이지 않고 한글 안내만 돌려준다.
 *  - recapture: 앱을 뒤로 보낸 뒤 그 아래 다른 앱 화면을 찍어 돌아온다 (앱 안 '새 화면 찍기').
 *  - take: 오브 메뉴·'새 화면 찍기'로 찍은 결과와 '앱에서 크게'로 넘긴 실시간 풀이 답(live)을 한 번 꺼내 간다.
 *  - cloverSync / cloverStatus: 오브의 실시간 풀이(LiveScreenOverlay)가 쓰는 구름(clover) 연결을
 *    앱 설정에서 받아 LiveCloverStore(앱 내부 전용·열쇠는 Keystore 암호문)에 보관한다. 열쇠 값은 절대 돌려주지 않는다.
 *  - open: 구름 자비스 공개 저장소(다운로드 페이지) 주소만 브라우저로 연다.
 *
 * Android 14+는 동의(resultCode/data)를 매번 새로 받아야 하고, 캡처 전에
 * foregroundServiceType="mediaProjection" 서비스(ScreenCaptureService.kt)가 먼저 떠 있어야 한다.
 */
@TauriPlugin
class ScreenCapturePlugin(private val activity: Activity) : Plugin(activity) {

    @Volatile private var resultCode = Activity.RESULT_CANCELED
    @Volatile private var resultData: Intent? = null
    @Volatile private var requesting = false

    private fun statusObject() = JSObject().apply {
        put("granted", resultData != null)
        put("capturing", ScreenCaptureService.busy)
        put("requesting", requesting)
        put("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP)
        put("android", Build.VERSION.SDK_INT)
    }

    @Command
    fun status(invoke: Invoke) = invoke.resolve(statusObject())

    /** 시스템 동의 창을 띄운다. 결과는 onPermission 이 받는다. */
    @Command
    fun request(invoke: Invoke) {
        if (requesting) return invoke.resolve(statusObject())
        requesting = true
        val mpm = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        try {
            startActivityForResult(invoke, mpm.createScreenCaptureIntent(), "onPermission")
        } catch (e: Exception) {
            requesting = false
            resultCode = Activity.RESULT_CANCELED
            resultData = null
            invoke.resolve(JSObject().apply {
                put("granted", false)
                put("capturing", false)
                put("error", "화면 공유 창을 열지 못했어요. 잠시 뒤에 다시 해 보세요.")
            })
        }
    }

    @ActivityCallback
    fun onPermission(invoke: Invoke, result: ActivityResult) {
        requesting = false
        val ok = result.resultCode == Activity.RESULT_OK && result.data != null
        if (ok) {
            resultCode = result.resultCode
            resultData = result.data
        } else {
            resultCode = Activity.RESULT_CANCELED
            resultData = null
        }
        invoke.resolve(JSObject().apply {
            put("granted", ok)
            put("capturing", ScreenCaptureService.busy)
            if (!ok) put("error", "화면 공유를 허용하지 않았어요. 화면을 설명하려면 동의 창에서 허용을 눌러 주세요.")
        })
    }

    /** 한 장 찍는다. 동의가 없거나 화면이 꺼져 있으면 크래시 없이 한글 안내를 돌려준다. */
    @Command
    fun capture(invoke: Invoke) {
        val a = invoke.parseArgs(ScreenCaptureArgs::class.java)
        val data = resultData
        val code = resultCode
        if (data == null || code != Activity.RESULT_OK) {
            return invoke.resolve(JSObject().apply {
                put("ok", false)
                put("granted", false)
                put("error", "화면 캡처 권한이 없어요. 먼저 화면 공유를 허용해 주세요.")
            })
        }
        if (!isScreenOn()) {
            return invoke.resolve(JSObject().apply {
                put("ok", false)
                put("granted", false)
                put("error", "화면이 꺼져 있어서 화면을 찍을 수 없어요. 화면을 켜고 다시 해 주세요.")
            })
        }
        if (ScreenCaptureService.busy) {
            return invoke.resolve(JSObject().apply {
                put("ok", false)
                put("granted", false)
                put("error", "지금 화면을 찍고 있어요. 잠깐 뒤에 다시 해 주세요.")
            })
        }
        // Android 14+: 동의 한 번으로 한 장만. 다음 캡처는 다시 허용을 받는다.
        resultData = null
        resultCode = Activity.RESULT_CANCELED
        val done = AtomicBoolean(false)
        ScreenCaptureRelay.onCaptureDone = { r ->
            if (done.compareAndSet(false, true)) invoke.resolve(resultObject(r))
        }
        try {
            ScreenCaptureService.capture(
                activity,
                code,
                data,
                a.maxSide.coerceIn(320, 2560),
                a.quality.coerceIn(30, 100),
            )
        } catch (e: Exception) {
            if (done.compareAndSet(false, true)) {
                invoke.resolve(JSObject().apply {
                    put("ok", false)
                    put("granted", false)
                    put("error", "화면 캡처를 시작하지 못했어요: ${e.message ?: "알 수 없는 오류"}")
                })
            }
        }
    }

    /** 앱을 뒤로 보낸 뒤, 그 아래에 보이던 다른 앱 화면을 찍어 돌아온다. 결과는 take 로 받는다. */
    @Command
    fun recapture(invoke: Invoke) {
        val a = invoke.parseArgs(ScreenCaptureArgs::class.java)
        val maxSide = a.maxSide.coerceIn(320, 2560)
        val quality = a.quality.coerceIn(30, 100)
        ScreenCaptureRelay.maxSide = maxSide
        ScreenCaptureRelay.quality = quality
        ScreenCaptureRelay.result = null
        activity.runOnUiThread { activity.moveTaskToBack(true) }
        Handler(Looper.getMainLooper()).postDelayed({
            val i = Intent(activity, ScreenCaptureActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
                putExtra(ScreenCaptureActivity.EXTRA_BACKGROUND, true)
                putExtra(ScreenCaptureService.EXTRA_MAX_SIDE, maxSide)
                putExtra(ScreenCaptureService.EXTRA_QUALITY, quality)
            }
            runCatching { activity.startActivity(i) }
        }, 600)
        invoke.resolve(JSObject().apply { put("started", true) })
    }

    /** 오브 메뉴·'새 화면 찍기'로 찍은 결과·문제 풀이 신호를 한 번 꺼내 간다. */
    @Command
    fun take(invoke: Invoke) {
        val out = JSObject()
        if (MainActivity.takePendingScreenOpen()) {
            val r = ScreenCaptureRelay.result
            ScreenCaptureRelay.result = null
            if (r != null && r.ok && r.image != null) {
                out.put("image", r.image)
                out.put("width", r.width)
                out.put("height", r.height)
                out.put("bytes", r.bytes)
            } else {
                out.put("error", r?.error ?: "화면을 찍지 못했어요.")
            }
        }
        if (MainActivity.takePendingSolve()) out.put("solve", true)
        if (MainActivity.takePendingLive()) {
            val share = LiveRelay.pending
            LiveRelay.pending = null
            if (share != null) {
                val o = JSObject()
                o.put("mode", share.mode)
                o.put("question", share.question)
                o.put("answer", share.answer)
                if (!share.image.isNullOrEmpty()) o.put("image", share.image)
                out.put("live", o)
            }
        }
        invoke.resolve(out)
    }

    /** 앱 설정의 구름 연결(주소·열쇠·모델)을 네이티브 실시간 풀이에 넘긴다. 열쇠는 돌려주지 않는다. */
    @Command
    fun cloverSync(invoke: Invoke) {
        val a = invoke.parseArgs(CloverSyncArgs::class.java)
        val ok = LiveCloverStore.save(activity, a.url, a.key, a.model)
        invoke.resolve(
            JSObject().apply {
                put("ok", ok)
                put("hasKey", LiveCloverStore.hasKey(activity))
                put("base", LiveCloverStore.base(activity))
                put("model", LiveCloverStore.model(activity))
            },
        )
    }

    /** 저장된 상태만 알려 준다 (열쇠 값 없이 hasKey 만). */
    @Command
    fun cloverStatus(invoke: Invoke) {
        invoke.resolve(
            JSObject().apply {
                put("configured", LiveCloverStore.load(activity) != null)
                put("hasKey", LiveCloverStore.hasKey(activity))
                put("base", LiveCloverStore.base(activity))
                put("model", LiveCloverStore.model(activity))
            },
        )
    }

    /** 업데이트 다운로드 페이지 등, 구름 자비스 공개 저장소 주소만 연다. */
    @Command
    fun open(invoke: Invoke) {
        val url = invoke.parseArgs(OpenUrlArgs::class.java).url.trim()
        if (!url.startsWith("https://github.com/tenhsy-max/grum-jarvis")) {
            return invoke.reject("그 주소는 열 수 없어요.")
        }
        try {
            activity.runOnUiThread {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("브라우저를 열지 못했어요. 주소를 복사해 다른 기기에서 열어 주세요: $url")
        }
    }

    private fun isScreenOn(): Boolean {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        return pm.isInteractive
    }

    private fun resultObject(r: CaptureResult) = JSObject().apply {
        put("ok", r.ok)
        put("granted", false)
        if (r.ok && r.image != null) {
            put("image", r.image)
            put("width", r.width)
            put("height", r.height)
            put("bytes", r.bytes)
        } else {
            put("error", r.error ?: "화면을 찍지 못했어요.")
        }
    }
}
