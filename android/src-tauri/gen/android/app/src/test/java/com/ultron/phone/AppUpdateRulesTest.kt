package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateRulesTest {
    private val good = "https://github.com/tenhsy-max/grum-jarvis/releases/download/v1.0.5/grum-jarvis-1.0.5.apk"

    @Test fun onlyPublicReleaseApkUrlsAreAllowed() {
        assertTrue(AppUpdateRules.isAllowedApkUrl(good))
        assertTrue(AppUpdateRules.isAllowedApkUrl("  $good  "))
        assertTrue(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/build-123/Grum_Jarvis.apk"))
        assertTrue(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/v1.0.5/Grum.Jarvis.APK"))

        // 다른 저장소·다른 스킴·다른 파일 형식
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/someone-else/grum-jarvis/releases/download/v1/x.apk"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("http://github.com/tenhsy-max/grum-jarvis/releases/download/v1/x.apk"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/actions/runs/1"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/x.zip"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/x.txt"))
        // 쿼리·조각·공백·경로 이동
        assertFalse(AppUpdateRules.isAllowedApkUrl("$good?token=abc"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("$good#frag"))
        assertFalse(AppUpdateRules.isAllowedApkUrl(good.replace("download/", "down load/")))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/../evil.apk"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/../../evil.apk"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/sub/x.apk"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://evil.com/https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/x.apk"))
        assertFalse(AppUpdateRules.isAllowedApkUrl("https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/a b.apk"))
        assertFalse(AppUpdateRules.isAllowedApkUrl(""))
        assertFalse(AppUpdateRules.isAllowedApkUrl(null))
    }

    @Test fun fileNameComesFromTheUrlAndIsSanitised() {
        assertEquals("grum-jarvis-1.0.5.apk", AppUpdateRules.fileNameFromUrl(good))
        assertNull(AppUpdateRules.fileNameFromUrl("https://evil.com/x.apk"))
        assertEquals("grum-jarvis-1.0.5.apk", AppUpdateRules.safeFileName("grum-jarvis-1.0.5.apk"))
        assertEquals("my_update.apk", AppUpdateRules.safeFileName("../../etc/my update"))
        assertEquals("evil.apk", AppUpdateRules.safeFileName("..\\evil.apk"))
        assertEquals("update.apk", AppUpdateRules.safeFileName("update"))
        assertEquals("grum-jarvis-update.apk", AppUpdateRules.safeFileName(""))
        assertEquals("grum-jarvis-update.apk", AppUpdateRules.safeFileName(null))
        assertEquals("a.apk", AppUpdateRules.safeFileName("...a.apk"))
        for (bad in listOf("../x.apk", "a/b/c.apk", "x.exe", "이름.apk")) {
            val safe = AppUpdateRules.safeFileName(bad)
            assertFalse(safe.contains("/"))
            assertFalse(safe.contains("\\"))
            assertFalse(safe.contains(".."))
            assertTrue(safe.endsWith(".apk"))
        }
    }

    @Test fun progressPercentHandlesUnknownTotalAndClamps() {
        assertEquals(50, AppUpdateRules.progressPercent(50, 100))
        assertEquals(0, AppUpdateRules.progressPercent(0, 100))
        assertEquals(100, AppUpdateRules.progressPercent(100, 100))
        assertEquals(100, AppUpdateRules.progressPercent(120, 100))
        assertEquals(0, AppUpdateRules.progressPercent(-5, 100))
        assertEquals(-1, AppUpdateRules.progressPercent(50, 0))
        assertEquals(-1, AppUpdateRules.progressPercent(50, -1))
    }

    @Test fun koreanGuidanceCoversEveryFailure() {
        assertTrue(AppUpdateRules.badUrlText().contains("받을 수 없어요"))
        assertTrue(AppUpdateRules.installPermissionText().contains("알 수 없는 앱 설치"))
        assertTrue(AppUpdateRules.emptyFileText().contains("비어"))
        assertTrue(AppUpdateRules.tooBigText().contains("너무 커요"))
        assertTrue(AppUpdateRules.timeoutText().contains("오래"))
        assertTrue(AppUpdateRules.networkErrorText().contains("인터넷"))
        assertTrue(AppUpdateRules.startingText().contains("이미"))
        assertTrue(AppUpdateRules.downloadErrorText(404).contains("404"))
        assertTrue(AppUpdateRules.downloadErrorText(403).contains("403"))
        assertTrue(AppUpdateRules.downloadErrorText(503).contains("503"))
        assertTrue(AppUpdateRules.downloadErrorText(418).contains("418"))
    }
}
