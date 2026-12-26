package com.ultron.phone

/**
 * 👁 구름 다이브 비전 보조 규칙 — Android 에 기대지 않는 순수 Kotlin (JVM 시험: DiveVisionTest.kt).
 *
 * clover `POST /v1/dive/step` 은 `image` 로 data URL 한 장을 받아요(JPEG/PNG/WebP, 900,000자 이하).
 * DiveService 는 Android 11(API 30) 이상에서 AccessibilityService.takeScreenshot 으로 화면을 한 장 찍어
 * 긴 변 480px·JPEG 로 줄인 뒤 이 규칙으로 검사해 UI 트리와 함께 보내요. API 30 미만·실패·시간 초과면
 * 그림 없이 UI 트리만으로 계속 가요(절대 멈추거나 던지지 않아요).
 *
 *  - `fitScale` · `fitSize`  : 긴 변이 480px 을 넘지 않게 줄일 배율·크기
 *  - `acceptedImage`         : 서버가 받는 모양(data URL)과 길이 상한을 넘은 것만 통과
 *  - `onLook`                : 서버가 "화면을 한 번 찍어 볼게(look)" 하면 멈추지 않고 다시 찍어 계속
 *  - `shouldAutoScroll` · `isTargetMissing` : 목표가 화면 밖에 있을 때(못 찾음) 스스로 한 번 내려 봄(횟수 제한)
 */
object DiveVision {
    /** 서버에 보내는 스크린샷의 긴 변 최대 픽셀. */
    const val SHOT_MAX_PX = 480
    /** 스크린샷 JPEG 품질(0–100). */
    const val JPEG_QUALITY = 55
    /** clover `/v1/dive/step` 이 받는 data URL 최대 길이(문자). 넘으면 그림 없이 보내요. */
    const val MAX_IMAGE_CHARS = 900_000
    /** `look` 을 받았을 때 다시 찍어 이어 갈 최대 횟수. 이 횟수를 넘기면 멈추고 주인에게 물어요. */
    const val MAX_LOOK_RETRIES = 2
    /** 목표가 안 보여 스스로 내려 볼 수 있는 최대 횟수(한 목표에). */
    const val MAX_AUTO_SCROLLS = 2
    /** takeScreenshot 콜백을 기다리는 최대 시간(ms). 넘으면 그림 없이 UI 트리만 보내요. */
    const val SCREENSHOT_TIMEOUT_MS = 1400L
    /** takeScreenshot 은 Android 11(API 30, Build.VERSION_CODES.R)부터. */
    const val MIN_SDK = 30

    private val DATA_URL = Regex("^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$", RegexOption.IGNORE_CASE)

    /** 이 기기에서 화면 캡처를 쓸 수 있나(API 30+). */
    fun supportsScreenshot(sdkInt: Int): Boolean = sdkInt >= MIN_SDK

    /** 긴 변이 maxPx 를 넘지 않도록 줄일 배율(0 < s <= 1). 크기가 0 이하면 1.0. */
    fun fitScale(w: Int, h: Int, maxPx: Int = SHOT_MAX_PX): Double {
        val m = maxOf(w, h)
        if (m <= 0 || maxPx <= 0 || m <= maxPx) return 1.0
        return maxPx.toDouble() / m.toDouble()
    }

    /** 배율을 적용한 크기(최소 1×1). 긴 변이 maxPx 이하. */
    fun fitSize(w: Int, h: Int, maxPx: Int = SHOT_MAX_PX): Pair<Int, Int> {
        val s = fitScale(w, h, maxPx)
        return maxOf(1, Math.round(w * s).toInt()) to maxOf(1, Math.round(h * s).toInt())
    }

    /** data:image/(jpeg|jpg|png|webp);base64,... 모양인가. */
    fun isDataUrl(s: String?): Boolean = s != null && DATA_URL.matches(s)

    /**
     * 서버가 받는 그림인지 검사해 돌려줘요. 모양이 아니거나 길이 상한(maxChars)을 넘으면 "" —
     * 그림은 빼고 UI 트리만 보내라는 표시로요.
     */
    fun acceptedImage(dataUrl: String?, maxChars: Int = MAX_IMAGE_CHARS): String {
        val s = dataUrl?.trim().orEmpty()
        if (s.isEmpty() || maxChars <= 0 || s.length > maxChars) return ""
        return if (isDataUrl(s)) s else ""
    }

    /** `look` 을 받았을 때 다음에 할 일. */
    enum class LookAction { RECAPTURE, CONTINUE_WAIT, STOP }

    /**
     * 서버가 `look` 을 돌려줬어요(looks 는 이번 것을 포함한 횟수, 1부터).
     *  - 캡처가 가능하면 다시 찍어 계속(RECAPTURE) — MAX_LOOK_RETRIES 번까지.
     *  - 캡처가 안 되면(API 30 미만) 잠깐 기다렸다 계속(CONTINUE_WAIT) — MAX_LOOK_RETRIES 번까지.
     *  - 횟수를 넘기면 멈추고 주인에게 물어요(STOP).
     */
    fun onLook(looks: Int, canCapture: Boolean): LookAction {
        if (looks <= 0) return LookAction.STOP
        if (looks <= MAX_LOOK_RETRIES) return if (canCapture) LookAction.RECAPTURE else LookAction.CONTINUE_WAIT
        return LookAction.STOP
    }

    /** 목표가 화면에 안 보여 스스로 내려 볼까. autoScrolls 는 이미 내려 본 횟수(0부터). */
    fun shouldAutoScroll(autoScrolls: Int): Boolean = autoScrolls >= 0 && autoScrolls < MAX_AUTO_SCROLLS

    /** 서버 오류 코드·질문이 "목표를 화면에서 못 찾음"을 뜻하나. */
    fun isTargetMissing(error: String?, question: String?): Boolean {
        val e = error?.trim()?.lowercase().orEmpty()
        if (e == "no_node" || e == "not_found" || e == "target_missing" || e == "not_visible") return true
        val q = question?.replace(Regex("\\s+"), " ")?.trim().orEmpty()
        if (q.isEmpty()) return false
        return q.contains("못 찾") || q.contains("찾지 못") || q.contains("안 보여") || q.contains("보이지 않")
    }
}
