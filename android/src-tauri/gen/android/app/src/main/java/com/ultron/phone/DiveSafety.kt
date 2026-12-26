package com.ultron.phone

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.regex.Pattern

/**
 * 🛡 구름 다이브 안전 장치 — Android에 기대지 않는 순수 Kotlin (JVM 시험: DiveRulesTest.kt).
 *
 * clover DiveSafety.java(PR #490)를 그대로 옮겼어요.
 *  - 설치·권한·비밀번호 패키지 화면에서는 누르기·입력을 하지 않는다
 *  - 비밀번호/OTP/PIN·카드번호 칸과 위험한 셸 명령은 입력하지 않는다
 *  - 결제·송금 낱말이 있는 곳은 누르지 않는다 (blockedText)
 *  - 전송·삭제·게시·주문 같은 되돌리기 어려운 동작은 주인 확인([네]) 뒤에만 (needsConfirm)
 *  - 실행 로그에서 비밀번호·토큰·긴 숫자를 가린다 (maskLog)
 */
object DiveSafety {
    private val BLOCKED_PACKAGES = setOf(
        "com.android.packageinstaller", "com.google.android.packageinstaller",
        "com.android.permissioncontroller", "com.google.android.permissioncontroller",
        "com.android.settings.password",
    )

    private val CONFIRM = listOf(
        "보내기", "전송", "보내", "삭제", "지우기", "지워", "게시", "발행", "올리기", "업로드",
        "주문하기", "주문", "결제", "송금", "이체", "구매하기", "구매", "예약하기", "예약", "해지", "탈퇴",
        "로그아웃", "초기화", "포맷", "제거", "신고하기", "차단하기", "숨기기", "나가기", "sendmessage",
    )
    private val CONFIRM_EN = Pattern.compile(
        "\\b(send|submit|post|publish|delete|remove|erase|wipe|reset|uninstall|pay|purchase|buy|order|transfer|checkout|confirm payment|sign out|log out|close account|deactivate|format|factory)\\b",
        Pattern.CASE_INSENSITIVE,
    )
    private val BLOCKED_APP = Pattern.compile("installer|packageinstaller|permission|설치\\s*관리|권한\\s*관리", Pattern.CASE_INSENSITIVE)

    /** 결제·송금·비밀번호처럼 아예 누르지 않는 낱말 (clover DIVE_BLOCK_WORDS 와 DiveSkill.BLOCK). */
    private val BLOCK_WORDS = listOf(
        "결제하기", "결제", "송금", "이체", "현금인출", "출금", "자동이체",
        "비밀번호", "암호", "카드번호", "cvc", "유효기간", "인증번호", "otp",
        "간편결제", "계좌번호", "예금주", "충전하기", "상품권", "기프트카드", "대출",
        "구매하기", "주문하기", "payment", "transfer", "password",
    )

    private val SENSITIVE = Pattern.compile(
        "(?:^|[^a-z])(?:password|passcode|passwd|otp|verification code|one[ -]?time code|cvv|cvc|card number|secret|private key|seed phrase|recovery phrase|api key|pin)(?:[^a-z]|$)|비밀번호|인증번호|카드번호|계좌번호|유효기간|일회용\\s*번호|보안\\s*코드",
        Pattern.CASE_INSENSITIVE,
    )
    private val DANGER = listOf(
        Pattern.compile("\\brm\\s+-[^\\n]*r[^\\n]*f\\s+/", Pattern.CASE_INSENSITIVE),
        Pattern.compile("\\bsu\\s+-c\\b", Pattern.CASE_INSENSITIVE),
        Pattern.compile("\\bmkfs\\.", Pattern.CASE_INSENSITIVE),
        Pattern.compile("\\bdd\\s+if=.*of=/dev/", Pattern.CASE_INSENSITIVE),
        Pattern.compile("\\bformat\\s+[a-z]:", Pattern.CASE_INSENSITIVE),
        Pattern.compile(":\\(\\)\\{\\s*:\\|:&\\s*\\};:"),
        Pattern.compile("\\bchmod\\s+-R\\s+777\\s+/", Pattern.CASE_INSENSITIVE),
    )
    private val MASK_BEARER = Pattern.compile("(bearer\\s+)[A-Za-z0-9._\\-]+", Pattern.CASE_INSENSITIVE)
    private val MASK_GROUPED = Pattern.compile("\\b\\d{2,}(?:[- ]\\d{2,})+\\b")
    private val MASK_LONGNUM = Pattern.compile("\\b\\d{4,}\\b")
    private val MASK_TOKEN = Pattern.compile("[A-Za-z0-9_\\-]{24,}")
    private val MASK_KV = Pattern.compile("((?:token|password|passcode|otp|secret|api[ _-]?key|비밀번호|인증번호)\\s*[:=]?\\s*)\\S+", Pattern.CASE_INSENSITIVE)

    fun norm(s: String?): String = if (s == null) "" else s.replace(Regex("\\s+"), " ").trim()

    fun isBlockedPackage(pkg: String?): Boolean {
        if (pkg == null) return false
        return pkg.trim().lowercase(Locale.ROOT) in BLOCKED_PACKAGES
    }

    fun isBlockedAppName(app: String?): Boolean = app != null && BLOCKED_APP.matcher(app).find()

    /** 민감한 입력칸 글자에서 걸린 낱말. 없으면 null. */
    fun sensitiveWord(label: String?): String? {
        val s = norm(label)
        if (s.isEmpty()) return null
        val m = SENSITIVE.matcher(s)
        if (!m.find()) return null
        val hit = m.group().replace(Regex("^[^a-zA-Z가-힣]+|[^a-zA-Z가-힣]+$"), "").trim()
        return if (hit.isEmpty()) m.group().trim() else hit
    }

    fun isSensitive(label: String?): Boolean = sensitiveWord(label) != null

    /** 되돌리기 어려운 동작의 버튼 글자. 없으면 null. */
    fun confirmWord(label: String?): String? {
        val s = norm(label)
        if (s.isEmpty()) return null
        val low = s.lowercase(Locale.ROOT)
        for (w in CONFIRM) if (low.contains(w)) return w
        val m = CONFIRM_EN.matcher(s)
        if (m.find()) return m.group(1).lowercase(Locale.ROOT)
        return null
    }

    fun needsConfirm(label: String?): Boolean = confirmWord(label) != null

    /** 결제·송금·비밀번호처럼 누르면 안 되는 글자에서 걸린 낱말. 없으면 null. */
    fun blockedWord(label: String?): String? {
        if (label == null) return null
        val h = label.lowercase(Locale.ROOT)
        for (w in BLOCK_WORDS) if (h.contains(w)) return w
        return null
    }

    fun blockedText(label: String?): Boolean = blockedWord(label) != null

    fun dangerousText(text: String?): Boolean {
        if (text == null) return false
        for (p in DANGER) if (p.matcher(text).find()) return true
        return false
    }

    /** 로그에 남기기 전에 비밀번호·토큰·긴 숫자를 가림. */
    fun maskLog(text: String?): String {
        if (text == null) return ""
        var s = MASK_BEARER.matcher(text).replaceAll("$1•••")
        s = MASK_GROUPED.matcher(s).replaceAll("••••")
        s = MASK_LONGNUM.matcher(s).replaceAll("••••")
        s = MASK_TOKEN.matcher(s).replaceAll("•••")
        s = MASK_KV.matcher(s).replaceAll("$1•••")
        return s
    }

    /** [HH:MM:SS] step N · 동작 · 결과 (가림 처리) */
    fun logLine(at: Long, step: Int, action: String?, result: String?): String {
        val hhmmss = SimpleDateFormat("HH:mm:ss", Locale.KOREA).format(Date(at))
        val a = action ?: "?"
        val r = if (result.isNullOrEmpty()) "ok" else result
        return maskLog("[$hhmmss] step $step · $a · $r")
    }
}
