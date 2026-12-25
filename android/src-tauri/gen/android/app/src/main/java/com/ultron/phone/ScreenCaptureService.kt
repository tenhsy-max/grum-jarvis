package com.ultron.phone

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** 한 장 화면 캡처의 결과 (ScreenCaptureService → ScreenCapturePlugin / ScreenCaptureActivity). */
data class CaptureResult(
    val ok: Boolean,
    val image: String?, // "data:image/jpeg;base64,..."
    val error: String?,
    val width: Int,
    val height: Int,
    val bytes: Int = 0,
)

/**
 * 같은 앱 안에서 캡처 결과를 나눠 갖는 우편함.
 * Plugin(JS 호출) · Activity(투명 동의 창) · Service(캡처)가 모두 같은 프로세스라 여기로 만난다.
 */
object ScreenCaptureRelay {
    /** 지금 실행 중인 캡처의 결과를 기다리는 곳 (capture() 호출 또는 투명 활동). */
    @Volatile var onCaptureDone: ((CaptureResult) -> Unit)? = null

    /** 오브가 캡처 동안 숨었다가 되돌아올 때 부르는 콜백. */
    @Volatile var onCaptureEnded: (() -> Unit)? = null

    /** 앱이 열리면 take 명령으로 한 번 꺼내 가는 결과. */
    @Volatile var result: CaptureResult? = null

    /** 다음 캡처에 쓸 기본값 (recapture 가 저장). */
    @Volatile var maxSide: Int = 1280
    @Volatile var quality: Int = 78
}

/**
 * 화면 한 장을 찍는 동안만 잠깐 떠 있는 포그라운드 서비스.
 *
 * Android 10+는 MediaProjection을 쓰려면 포그라운드 서비스가 있어야 하고,
 * Android 14+는 foregroundServiceType="mediaProjection"으로 먼저 시작해야
 * getMediaProjection()/createVirtualDisplay()가 허용된다. 그래서 캡처는 여기서 한다.
 * 긴 변을 maxSide(기본 1280px) 이하로 줄여 VirtualDisplay를 만들고, JPEG(기본 품질 78) →
 * Base64 data URL로 돌려준 뒤 곧바로 가상 화면·판독기·투영을 모두 해제한다.
 */
class ScreenCaptureService : Service() {
    private var worker: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val code = intent?.getIntExtra(EXTRA_CODE, Activity.RESULT_CANCELED) ?: Activity.RESULT_CANCELED
        val data: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION") intent?.getParcelableExtra(EXTRA_DATA)
        }
        val maxSide = (intent?.getIntExtra(EXTRA_MAX_SIDE, ScreenCaptureRelay.maxSide) ?: ScreenCaptureRelay.maxSide).coerceIn(320, 2560)
        val quality = (intent?.getIntExtra(EXTRA_QUALITY, ScreenCaptureRelay.quality) ?: ScreenCaptureRelay.quality).coerceIn(30, 100)
        busy = true
        // startForegroundService() 뒤 5초 안에 startForeground()를 불러야 한다 (Android 14+: mediaProjection 타입 포함).
        val started = runCatching { startForegroundCompat() }.isSuccess
        if (!started || data == null || code != Activity.RESULT_OK) {
            val why = if (data == null || code != Activity.RESULT_OK) {
                "화면 공유를 허용하지 않았어요. 화면을 설명하려면 동의 창에서 허용을 눌러 주세요."
            } else {
                "화면 캡처 알림을 띄우지 못해 시작하지 못했어요."
            }
            finish(CaptureResult(false, null, why, 0, 0))
            return START_NOT_STICKY
        }
        worker = Thread({ runCapture(code, data, maxSide, quality) }, "grum-screen-capture").apply { start() }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        busy = false
        super.onDestroy()
    }

    private fun startForegroundCompat() {
        val channelId = "grum_screen_capture"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(channelId) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(channelId, "화면 캡처", NotificationManager.IMPORTANCE_LOW).apply {
                        description = "화면을 한 장 찍는 동안만 잠깐 보여요."
                        setShowBadge(false)
                    },
                )
            }
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }
        val notification = builder
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("화면을 한 장 찍는 중")
            .setContentText("구름 자비스가 지금 화면을 읽어요")
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFY_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFY_ID, notification)
        }
    }

    private fun runCapture(code: Int, data: Intent, maxSide: Int, quality: Int) {
        var projection: MediaProjection? = null
        var reader: ImageReader? = null
        var virtual: VirtualDisplay? = null
        var callback: MediaProjection.Callback? = null
        val thread = HandlerThread("grum-screen-track")
        try {
            thread.start()
            val handler = Handler(thread.looper)
            // 동의 창이 닫히며 아래 앱(또는 홈)이 다시 그려질 틈을 조금 준다.
            Thread.sleep(CAPTURE_DELAY_MS)
            val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val mp = mpm.getMediaProjection(code, data) ?: throw IllegalStateException("화면 캡처를 시작하지 못했어요.")
            projection = mp
            val (sw, sh) = screenSize()
            val size = ScreenShotMath.scaled(sw, sh, maxSide)
            val w = size.width
            val h = size.height
            val r = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
            reader = r
            val got = CountDownLatch(1)
            val frame = AtomicReference<Bitmap?>(null)
            val startedAt = SystemClock.uptimeMillis()
            r.setOnImageAvailableListener({ ir ->
                val img: Image = (try { ir.acquireLatestImage() } catch (_: Exception) { null }) ?: return@setOnImageAvailableListener
                try {
                    if (frame.get() != null) return@setOnImageAvailableListener // 첫 좋은 프레임만 쓴다
                    val bmp = imageToBitmap(img) ?: return@setOnImageAvailableListener
                    // 첫 프레임은 비어(검게) 있을 때가 있다: 1.5초까지는 검은 프레임을 버리고 다음 것을 기다린다.
                    val blank = isBlank(bmp)
                    if (blank && SystemClock.uptimeMillis() - startedAt < BLANK_WAIT_MS) {
                        bmp.recycle()
                        return@setOnImageAvailableListener
                    }
                    if (frame.compareAndSet(null, bmp)) {
                        got.countDown()
                    } else {
                        bmp.recycle()
                    }
                } catch (_: Exception) {
                    // 한 프레임을 못 읽어도 다음 프레임에서 다시 시도한다.
                } finally {
                    img.close()
                }
            }, handler)
            val stopNoticed = object : MediaProjection.Callback() {
                override fun onStop() {
                    got.countDown()
                }
            }
            callback = stopNoticed
            // Android 14+: createVirtualDisplay()보다 먼저 콜백을 등록해야 한다.
            mp.registerCallback(stopNoticed, handler)
            val density = resources.displayMetrics.densityDpi
            virtual = mp.createVirtualDisplay(
                "grum-screen",
                w, h, density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                r.surface, null, handler,
            )
            got.await(FRAME_TIMEOUT_MS, TimeUnit.MILLISECONDS)
            var bmp: Bitmap? = frame.get()
            if (bmp == null) {
                // 늦게 도착한 프레임이 있으면 한 번 더 꺼내 본다.
                val last = try { r.acquireLatestImage() } catch (_: Exception) { null }
                if (last != null) {
                    try {
                        bmp = imageToBitmap(last)
                    } finally {
                        last.close()
                    }
                }
            }
            if (bmp == null) {
                // 사용자가 도중에 화면 공유를 멈춘 경우
                finish(CaptureResult(false, null, "화면을 읽지 못했어요. 화면 공유를 멈췄다면 새 화면 찍기로 다시 해 주세요.", 0, 0))
                return
            }
            val bytes = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
            val raw = bytes.toByteArray()
            val url = "data:image/jpeg;base64," + Base64.encodeToString(raw, Base64.NO_WRAP)
            val outW = bmp.width
            val outH = bmp.height
            bmp.recycle()
            finish(CaptureResult(true, url, null, outW, outH, raw.size))
        } catch (t: Throwable) {
            finish(CaptureResult(false, null, captureErrorText(t), 0, 0))
        } finally {
            runCatching { virtual?.release() }
            runCatching { reader?.setOnImageAvailableListener(null, null) }
            runCatching { reader?.close() }
            runCatching { if (projection != null && callback != null) projection.unregisterCallback(callback!!) }
            runCatching { projection?.stop() }
            runCatching { thread.quitSafely() }
        }
    }

    /** 화면 크기: 휴대폰·패드, 가로/세로, 접었다 편 폴더블 모두 지금 디스플레이 크기를 읽는다. */
    private fun screenSize(): Pair<Int, Int> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val wm = getSystemService(WindowManager::class.java)
            val bounds = wm?.maximumWindowMetrics?.bounds
            if (bounds != null && bounds.width() > 0 && bounds.height() > 0) return bounds.width() to bounds.height()
        }
        val dm = DisplayMetrics()
        @Suppress("DEPRECATION")
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION") wm.defaultDisplay.getRealMetrics(dm)
        return dm.widthPixels to dm.heightPixels
    }

    private fun finish(result: CaptureResult) {
        busy = false
        val cb = ScreenCaptureRelay.onCaptureDone
        ScreenCaptureRelay.onCaptureDone = null
        ScreenCaptureRelay.result = result
        runCatching { cb?.invoke(result) }
        val ended = ScreenCaptureRelay.onCaptureEnded
        ScreenCaptureRelay.onCaptureEnded = null
        runCatching { ended?.invoke() }
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        stopSelf()
    }

    companion object {
        const val EXTRA_CODE = "grum_screen_code"
        const val EXTRA_DATA = "grum_screen_data"
        const val EXTRA_MAX_SIDE = "grum_screen_max_side"
        const val EXTRA_QUALITY = "grum_screen_quality"
        private const val NOTIFY_ID = 4702
        private const val CAPTURE_DELAY_MS = 330L
        private const val BLANK_WAIT_MS = 1500L
        private const val FRAME_TIMEOUT_MS = 3000L

        @Volatile var busy = false
            private set

        /** 동의(resultCode/data)를 받은 뒤 한 장 찍는다. 결과는 ScreenCaptureRelay.onCaptureDone 으로 간다. */
        fun capture(context: Context, resultCode: Int, data: Intent, maxSide: Int = 1280, quality: Int = 78) {
            val i = Intent(context, ScreenCaptureService::class.java)
                .putExtra(EXTRA_CODE, resultCode)
                .putExtra(EXTRA_DATA, data)
                .putExtra(EXTRA_MAX_SIDE, maxSide)
                .putExtra(EXTRA_QUALITY, quality)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(i) else context.startService(i)
        }

        /** 한 프레임(ARGB_8888)을 Bitmap으로. 줄 끝 여백(row padding)을 잘라낸다. */
        internal fun imageToBitmap(image: Image): Bitmap? {
            val plane = image.planes.firstOrNull() ?: return null
            val buffer = plane.buffer
            buffer.rewind()
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            if (pixelStride <= 0) return null
            val rowPadding = rowStride - pixelStride * image.width
            val padded = Bitmap.createBitmap(image.width + rowPadding / pixelStride, image.height, Bitmap.Config.ARGB_8888)
            padded.copyPixelsFromBuffer(buffer)
            if (rowPadding == 0) return padded
            val cropped = Bitmap.createBitmap(padded, 0, 0, image.width, image.height)
            padded.recycle()
            return cropped
        }

        /** 거의 모든 픽셀이 비어 있는지 (첫 프레임·화면 꺼짐 대비). */
        internal fun isBlank(bitmap: Bitmap): Boolean {
            val stepX = maxOf(1, bitmap.width / 16)
            val stepY = maxOf(1, bitmap.height / 16)
            var y = 0
            while (y < bitmap.height) {
                var x = 0
                while (x < bitmap.width) {
                    val p = bitmap.getPixel(x, y)
                    val r = (p shr 16) and 0xFF
                    val g = (p shr 8) and 0xFF
                    val b = p and 0xFF
                    if (r + g + b > 24) return false
                    x += stepX
                }
                y += stepY
            }
            return true
        }

        /** 화면 캡처가 안 될 때 사용자에게 보여 줄 한글 안내. */
        internal fun captureErrorText(t: Throwable): String = when {
            t is SecurityException -> "휴대폰이 화면 캡처를 막았어요. Android 14 이상에서는 화면 공유를 허용한 뒤 바로 찍어야 해요. 다시 찍어 주세요."
            t is IllegalStateException && !t.message.isNullOrBlank() -> t.message!!
            else -> "화면을 찍지 못했어요 (${t.message ?: t.javaClass.simpleName}). 다시 한 번 해 주세요."
        }
    }
}
