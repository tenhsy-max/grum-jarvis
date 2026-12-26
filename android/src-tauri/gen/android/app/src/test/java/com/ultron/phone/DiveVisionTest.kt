package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DiveVisionTest {
    @Test fun screenshotsOnlyOnAndroid11AndUp() {
        assertFalse(DiveVision.supportsScreenshot(26))
        assertFalse(DiveVision.supportsScreenshot(29))
        assertTrue(DiveVision.supportsScreenshot(30))
        assertTrue(DiveVision.supportsScreenshot(35))
    }

    @Test fun scalesTheLongestSideDownTo480Px() {
        assertEquals(1.0, DiveVision.fitScale(400, 480), 0.0001)
        assertEquals(480.0 / 2400.0, DiveVision.fitScale(1080, 2400), 0.0001)
        assertEquals(216 to 480, DiveVision.fitSize(1080, 2400)) // 1080x2400 → 216x480
        assertEquals(480 to 480, Pair(480, 480))
        // landscape: longest side drives the scale too
        assertEquals(Pair(480, 216), DiveVision.fitSize(2400, 1080))
        // tiny or broken sizes never crash or become 0
        assertEquals(1.0, DiveVision.fitScale(0, 0), 0.0001)
        assertEquals(Pair(1, 1), DiveVision.fitSize(0, 0))
        assertEquals(Pair(30, 40), DiveVision.fitSize(30, 40))
    }

    @Test fun acceptsOnlyServerShapedDataUrlsUnderTheCharCap() {
        val ok = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=="
        assertTrue(DiveVision.isDataUrl(ok))
        assertTrue(DiveVision.isDataUrl("data:image/png;base64,AAAA"))
        assertTrue(DiveVision.isDataUrl("data:image/webp;base64,AAAA"))
        assertFalse(DiveVision.isDataUrl("http://example.com/a.jpg"))
        assertFalse(DiveVision.isDataUrl("data:text/html;base64,AAAA"))
        assertFalse(DiveVision.isDataUrl("data:image/jpeg;base64,"))
        assertFalse(DiveVision.isDataUrl(null))
        assertEquals(ok, DiveVision.acceptedImage(ok))
        assertEquals("", DiveVision.acceptedImage("  "))
        assertEquals("", DiveVision.acceptedImage("data:image/svg+xml;base64,AAAA"))
        // the clover /v1/dive/step cap is 900,000 chars
        assertEquals(900_000, DiveVision.MAX_IMAGE_CHARS)
        val justOver = "data:image/jpeg;base64," + "A".repeat(DiveVision.MAX_IMAGE_CHARS) // longer than the cap
        assertEquals("", DiveVision.acceptedImage(justOver))
        val fits = "data:image/jpeg;base64," + "A".repeat(DiveVision.MAX_IMAGE_CHARS - "data:image/jpeg;base64,".length)
        assertEquals(fits, DiveVision.acceptedImage(fits))
    }

    @Test fun smallScreenshotsAimAt480PxAndStayCompact() {
        // a 1080x2400 phone shot shrinks to 216x480 — a comfortable JPEG photo
        val (w, h) = DiveVision.fitSize(1080, 2400)
        assertEquals(480, maxOf(w, h))
        assertEquals(216, w)
        assertTrue(DiveVision.MAX_IMAGE_CHARS <= 900_000)
        assertTrue(DiveVision.JPEG_QUALITY in 30..80)
        assertTrue(DiveVision.SCREENSHOT_TIMEOUT_MS in 500..3000)
    }

    @Test fun lookRecapturesAndContinuesInsteadOfStopping() {
        // Android 11+: first and second look → take another screenshot and keep going
        assertEquals(DiveVision.LookAction.RECAPTURE, DiveVision.onLook(1, canCapture = true))
        assertEquals(DiveVision.LookAction.RECAPTURE, DiveVision.onLook(2, canCapture = true))
        // third look → stop and ask the owner (never loop forever)
        assertEquals(DiveVision.LookAction.STOP, DiveVision.onLook(3, canCapture = true))
        // older phones cannot capture: wait a beat once or twice, then stop
        assertEquals(DiveVision.LookAction.CONTINUE_WAIT, DiveVision.onLook(1, canCapture = false))
        assertEquals(DiveVision.LookAction.CONTINUE_WAIT, DiveVision.onLook(2, canCapture = false))
        assertEquals(DiveVision.LookAction.STOP, DiveVision.onLook(3, canCapture = false))
        assertEquals(DiveVision.LookAction.STOP, DiveVision.onLook(0, canCapture = true))
    }

    @Test fun autoScrollIsBoundedAndOnlyForMissingTargets() {
        assertTrue(DiveVision.shouldAutoScroll(0))
        assertTrue(DiveVision.shouldAutoScroll(1))
        assertFalse(DiveVision.shouldAutoScroll(2))
        assertFalse(DiveVision.shouldAutoScroll(-1))
        assertTrue(DiveVision.isTargetMissing("no_node", ""))
        assertTrue(DiveVision.isTargetMissing("NOT_FOUND", ""))
        assertTrue(DiveVision.isTargetMissing("", "화면에서 하려는 곳을 못 찾았어. 어떻게 할까?"))
        assertTrue(DiveVision.isTargetMissing(null, "버튼이 안 보여요"))
        assertFalse(DiveVision.isTargetMissing("", "어떻게 할까요?"))
        assertFalse(DiveVision.isTargetMissing("blocked_word", "'결제' 버튼은 내가 누르지 않을게."))
        assertFalse(DiveVision.isTargetMissing(null, null))
    }
}
