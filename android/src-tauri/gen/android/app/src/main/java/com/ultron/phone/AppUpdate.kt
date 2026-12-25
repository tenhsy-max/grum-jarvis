package com.ultron.phone

/**
 * 원탭 인앱 업데이트(AppUpdatePlugin.kt)의 순수 규칙 — 주소 허용 목록, 파일 이름 정리, 진행률, 한글 안내.
 * Android 클래스가 없어 JVM 단위 테스트(AppUpdateRulesTest.kt)로 검증한다.
 *
 * 허용 주소: https://github.com/tenhsy-max/grum-jarvis/releases/download/<태그>/<파일>.apk 뿐이다.
 * 다른 저장소·다른 스킴·쿼리·경로 이동(..)은 모두 거절한다.
 */
object AppUpdateRules {
    const val RELEASE_PREFIX = "https://github.com/tenhsy-max/grum-jarvis/releases/download/"
    /** 이보다 큰 파일은 받지 않는다 (APK 디버그 빌드가 이보다 클 일은 없다). */
    const val MAX_APK_BYTES = 400L * 1024L * 1024L

    /** 공개 릴리스에 첨부된 grum-jarvis APK 주소인가. */
    fun isAllowedApkUrl(url: String?): Boolean {
        val u = url?.trim().orEmpty()
        if (u.isEmpty() || u.length > 600) return false
        if (!u.startsWith(RELEASE_PREFIX)) return false
        if (u.any { it.isWhitespace() || it == '?' || it == '#' || it == '\\' }) return false
        val rest = u.removePrefix(RELEASE_PREFIX)
        if (rest.isEmpty()) return false
        val parts = rest.split('/')
        if (parts.size != 2) return false // <태그>/<파일>.apk 만
        val tag = parts[0]
        val name = parts[1]
        if (tag.isEmpty() || tag == "." || tag == ".." || tag.contains("..")) return false
        if (name.isEmpty() || name == "." || name == ".." || name.contains("..")) return false
        if (!name.lowercase().endsWith(".apk") || name.length <= 4) return false
        if (!name.all { it.isLetterOrDigit() || it == '.' || it == '_' || it == '-' }) return false
        return true
    }

    /** 주소의 마지막 조각(파일 이름). 허용 주소가 아니면 null. */
    fun fileNameFromUrl(url: String?): String? {
        if (!isAllowedApkUrl(url)) return null
        return url!!.trim().removePrefix(RELEASE_PREFIX).substringAfter('/')
    }

    /** 저장할 안전한 파일 이름: 경로 이동·특수문자를 걷어 내고 .apk 를 보장한다. */
    fun safeFileName(name: String?, fallback: String = "grum-jarvis-update.apk"): String {
        val raw = name?.trim().orEmpty().substringAfterLast('/').substringAfterLast('\\')
        val cleaned = raw.replace(Regex("[^A-Za-z0-9._-]"), "_").trimStart('.')
        val base = cleaned.ifEmpty { fallback }.take(80)
        return if (base.lowercase().endsWith(".apk") && base.length > 4) base else "${base.trimEnd('.')}.apk"
    }

    /** 진행률 0..100. 전체 크기를 모르면 -1. */
    fun progressPercent(downloaded: Long, total: Long): Int {
        if (total <= 0L) return -1
        return ((downloaded.coerceAtLeast(0L) * 100L) / total).coerceIn(0L, 100L).toInt()
    }

    fun badUrlText(): String = "이 주소에서는 업데이트를 받을 수 없어요. 다운로드 페이지에서 받아 주세요."
    fun installPermissionText(): String = "이 앱에서 APK를 설치할 수 있게 '알 수 없는 앱 설치 허용'을 켜 주세요. 켠 뒤 다시 [지금 업데이트]를 눌러 주세요."
    fun emptyFileText(): String = "받은 파일이 비어 있어 설치하지 못했어요. 다시 해 보세요."
    fun tooBigText(): String = "업데이트 파일이 너무 커요. 다운로드 페이지에서 받아 주세요."
    fun timeoutText(): String = "다운로드가 오래 걸려 멈췄어요. 다시 해 보세요."
    fun networkErrorText(): String = "인터넷에 연결할 수 없어 업데이트를 내려받지 못했어요. 연결을 확인하고 다시 해 보세요."
    fun startingText(): String = "업데이트를 이미 내려받고 있어요. 잠시만 기다려 주세요."
    fun downloadErrorText(code: Int): String = when {
        code == 404 -> "새 버전 APK를 찾지 못했어요(404). 다운로드 페이지에서 받아 주세요."
        code == 403 || code == 429 -> "다운로드가 잠시 막혔어요($code). 잠시 뒤에 다시 해 보세요."
        code in 500..599 -> "서버가 잠시 바빠요($code). 잠시 뒤에 다시 해 보세요."
        else -> "업데이트를 내려받지 못했어요(HTTP $code)."
    }
}
