package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DiveRulesTest {
    @Test fun hearsTheStartWordAndTheGoal() {
        assertEquals("", DiveRules.triggerGoal("다이브"))
        assertEquals("", DiveRules.triggerGoal("다이브 모드"))
        assertEquals("", DiveRules.triggerGoal("구름 다이브"))
        assertEquals("", DiveRules.triggerGoal("다이브 켜줘"))
        assertEquals("", DiveRules.triggerGoal("다이브모드"))
        assertEquals("설정에서 Wi-Fi 켜 줘", DiveRules.triggerGoal("다이브 설정에서 Wi-Fi 켜 줘"))
        assertEquals("사진 보내 줘", DiveRules.triggerGoal("구름 다이브: 사진 보내 줘"))
        assertEquals("유튜브 켜줘", DiveRules.triggerGoal("다이브 모드, 유튜브 켜줘"))
        // A noun that happens to start with 다이브 is not a command
        assertNull(DiveRules.triggerGoal("다이브를 해줘"))
        assertNull(DiveRules.triggerGoal("다이브영상 틀어줘"))
        assertNull(DiveRules.triggerGoal("유튜브 켜줘"))
        assertNull(DiveRules.triggerGoal(""))
        assertNull(DiveRules.triggerGoal(null))
    }

    @Test fun hearsTheStopWord() {
        for (s in listOf("다이브 그만", "다이브 그만해", "다이브 끝", "다이브 종료", "다이브 멈춰", "다이브 멈춰 줘", "그만", "그만해", "멈춰", "멈춰줘", "중지", "정지")) {
            assertTrue(s, DiveRules.isStop(s))
        }
        for (s in listOf("다이브", "유튜브 멈춰", "그만큼", "정지 화면 보여줘", "")) assertFalse(s, DiveRules.isStop(s))
    }

    @Test fun routesSpeechByState() {
        assertFalse(DiveRules.route("유튜브 켜줘", active = false, standby = false, waiting = false, speaking = false) != DiveRules.ROUTE_IGNORE)
        assertEquals(DiveRules.ROUTE_IGNORE, DiveRules.route("유튜브 켜줘", true, false, false, speaking = true)) // own TTS echo
        assertEquals(DiveRules.ROUTE_STOP, DiveRules.route("멈춰", true, true, false, false))
        assertEquals(DiveRules.ROUTE_ANSWER, DiveRules.route("엄마한테", true, false, true, false))
        assertEquals(DiveRules.ROUTE_NEXT, DiveRules.route("유튜브 켜줘", true, true, false, false))
        assertEquals(DiveRules.ROUTE_REDIRECT, DiveRules.route("그만 내려", true, false, false, false))
        assertEquals(DiveRules.ROUTE_IGNORE, DiveRules.route("  ", true, false, false, false))
    }

    @Test fun stripsTheStartWordFromTheNextGoal() {
        assertEquals("설정에서 WiFi 켜줘", DiveRules.goalFrom("다이브: 설정에서 WiFi 켜줘"))
        assertEquals("유튜브 켜줘", DiveRules.goalFrom("유튜브 켜줘"))
        assertEquals("", DiveRules.goalFrom("다이브"))
    }

    @Test fun countsSilenceWithoutEverEndingDive() {
        assertEquals(1, DiveRules.silenceCount(0))
        assertEquals(2, DiveRules.silenceCount(1))
        assertEquals(6, DiveRules.silenceCount(5))
        assertEquals(1, DiveRules.silenceCount(-3))
        // 말이 없어도 다이브는 스스로 꺼지지 않아요 (예전: 2회 연속 침묵이면 종료)
        assertFalse(DiveRules.endsAfterSilence(2, true))
        assertFalse(DiveRules.endsAfterSilence(99, true))
        assertFalse(DiveRules.endsAfterSilence(2, false))
        assertFalse(DiveRules.endsAfterSilence(1, true))
    }

    @Test fun silenceBackoffGrowsGentlyThenStaysCapped() {
        assertEquals(350L, DiveRules.silenceBackoffMs(0))
        assertEquals(350L, DiveRules.silenceBackoffMs(1))
        assertEquals(600L, DiveRules.silenceBackoffMs(2))
        assertEquals(1000L, DiveRules.silenceBackoffMs(3))
        assertEquals(1000L, DiveRules.silenceBackoffMs(4))
        assertEquals(1000L, DiveRules.silenceBackoffMs(50))
        // 말소리를 들으면 다시 250ms 로 빠르게
        assertEquals(250L, DiveRules.LISTEN_AFTER_SPEECH_MS)
    }

    @Test fun transientErrorsRetryWithCappedExponentialBackoff() {
        assertEquals(500L, DiveRules.retryBackoffMs(0))
        assertEquals(500L, DiveRules.retryBackoffMs(1))
        assertEquals(1000L, DiveRules.retryBackoffMs(2))
        assertEquals(2000L, DiveRules.retryBackoffMs(3))
        assertEquals(4000L, DiveRules.retryBackoffMs(4))
        assertEquals(5000L, DiveRules.retryBackoffMs(5))
        assertEquals(5000L, DiveRules.retryBackoffMs(20))
    }

    @Test fun onlyHardErrorsEndListening() {
        // 가만히 있어 못 알아들은 오류 — 다이브를 끄지 않고 다시 들어요
        assertTrue(DiveRules.isSilenceError(DiveRules.ERR_NO_MATCH))
        assertTrue(DiveRules.isSilenceError(DiveRules.ERR_SPEECH_TIMEOUT))
        // 일시 오류(네트워크·오디오·서버·클라이언트·바쁨·요청 과다·서버 끊김) — 끄지 않고 재시도
        for (e in listOf(
            DiveRules.ERR_NETWORK_TIMEOUT, DiveRules.ERR_NETWORK, DiveRules.ERR_AUDIO, DiveRules.ERR_SERVER,
            DiveRules.ERR_CLIENT, DiveRules.ERR_RECOGNIZER_BUSY, DiveRules.ERR_TOO_MANY_REQUESTS, DiveRules.ERR_SERVER_DISCONNECTED,
        )) {
            assertFalse("error $e", DiveRules.isSilenceError(e))
            assertFalse("error $e", DiveRules.isFatalListenError(e))
        }
        // 다시 들어도 소용없는 오류만 멈춰요 (권한 없음·한국어 인식 없음)
        for (e in listOf(DiveRules.ERR_INSUFFICIENT_PERMISSIONS, DiveRules.ERR_LANGUAGE_NOT_SUPPORTED, DiveRules.ERR_LANGUAGE_UNAVAILABLE)) {
            assertFalse("error $e", DiveRules.isSilenceError(e))
            assertTrue("error $e", DiveRules.isFatalListenError(e))
        }
        // android.speech.SpeechRecognizer 상수와 같은 번호인지 못 박아 둬요
        assertEquals(1, DiveRules.ERR_NETWORK_TIMEOUT)
        assertEquals(2, DiveRules.ERR_NETWORK)
        assertEquals(3, DiveRules.ERR_AUDIO)
        assertEquals(4, DiveRules.ERR_SERVER)
        assertEquals(5, DiveRules.ERR_CLIENT)
        assertEquals(6, DiveRules.ERR_SPEECH_TIMEOUT)
        assertEquals(7, DiveRules.ERR_NO_MATCH)
        assertEquals(8, DiveRules.ERR_RECOGNIZER_BUSY)
        assertEquals(9, DiveRules.ERR_INSUFFICIENT_PERMISSIONS)
        assertEquals(12, DiveRules.ERR_LANGUAGE_NOT_SUPPORTED)
        assertEquals(13, DiveRules.ERR_LANGUAGE_UNAVAILABLE)
    }

    @Test fun chimeGuardMutesOnlyWhatItMutedAndRestoresOnce() {
        val g = DiveRules.ChimeGuard(listOf(1, 5, 3)) // STREAM_SYSTEM · STREAM_NOTIFICATION · STREAM_MUSIC
        // 주인이 이미 꺼 둔 스트림(알림음 꺼 둠)은 건드리지 않아요
        assertFalse(g.shouldMute(5, blocked = true))
        assertFalse(g.holds(5))
        // 처음 끄는 스트림만 true → 두 번째부터는 이미 끈 것이라 false(짝 안 맞는 중복 방지)
        assertTrue(g.shouldMute(1, blocked = false))
        assertFalse(g.shouldMute(1, blocked = false))
        assertTrue(g.isHolding())
        // 허용 목록 밖 — STREAM_ALARM(4)·STREAM_RING(2)·STREAM_VOICE_CALL(0) 등은 절대 끄지 않아요
        assertFalse(g.shouldMute(4, blocked = false))
        assertFalse(g.shouldMute(2, blocked = false))
        assertFalse(g.shouldMute(0, blocked = false))
        assertFalse(g.holds(4))
        // 미디어 스트림은 지금 음악이 나고 있으면(blocked) 건드리지 않고, 조용할 때만 잠가요
        assertFalse(g.shouldMute(3, blocked = true))
        assertFalse(g.holds(3))
        assertTrue(g.shouldMute(3, blocked = false))
        assertTrue(g.holds(3))
        assertEquals(listOf(1, 3), g.drainUnmute())
        // 한 번 되돌린 뒤에는 아무것도 안 돌려줘요(두 번 UNMUTE 안 함)
        assertTrue(g.drainUnmute().isEmpty())
        assertFalse(g.isHolding())
        // 1 → 5 를 끄면 끈 순서대로 한 번에 돌려줘요
        assertTrue(g.shouldMute(1, false))
        assertTrue(g.shouldMute(5, false))
        assertEquals(listOf(1, 5), g.drainUnmute())
    }

    @Test fun chimeGuardForgetsStreamsThatFailedToMute() {
        val g = DiveRules.ChimeGuard(listOf(1, 5, 3))
        assertTrue(g.shouldMute(5, blocked = false)) // 방해 금지(DND)로 SecurityException → muteFailed
        g.muteFailed(5)
        assertFalse(g.holds(5))
        assertTrue(g.drainUnmute().isEmpty()) // 실패한 스트림을 나중에 UNMUTE 하지 않아요
        // 다음에 다시 시도 가능
        assertTrue(g.shouldMute(5, blocked = false))
        assertEquals(listOf(5), g.drainUnmute())
    }

    @Test fun chimeGuardRemembersTheOriginalVolumeAndRestoresItOnce() {
        val g = DiveRules.ChimeGuard(listOf(1, 5, 3))
        assertTrue(g.shouldMute(1, blocked = false, originalVolume = 4))
        assertTrue(g.shouldMute(3, blocked = false, originalVolume = 7))
        // 이미 잠근 스트림은 원래 음량을 덮어쓰지 않아요
        assertFalse(g.shouldMute(3, blocked = false, originalVolume = 1))
        assertEquals(4, g.originalVolume(1))
        assertEquals(7, g.originalVolume(3))
        assertEquals(DiveRules.VOLUME_UNKNOWN, g.originalVolume(5))
        // 되돌릴 때 (스트림, 원래 음량) 짝을 잠근 순서대로 한 번만 돌려줘요
        assertEquals(listOf(1 to 4, 3 to 7), g.drainRestore())
        assertTrue(g.drainRestore().isEmpty())
        assertTrue(g.drainUnmute().isEmpty())
        // 2-인자 shouldMute 는 원래 음량을 모름(VOLUME_UNKNOWN)으로 기록해요
        assertTrue(g.shouldMute(5, blocked = false))
        assertEquals(DiveRules.VOLUME_UNKNOWN, g.originalVolume(5))
        assertEquals(listOf(5), g.drainUnmute())
    }

    @Test fun chimeHoldsAreLongEnoughForSamsungDelayedBeeps() {
        // 삼성 One UI 실기기에서 비프음이 콜백보다 늦게 나도 덮이도록 이전(700/450/600/350)보다 넉넉하게
        assertEquals(1800L, DiveRules.CHIME_START_HOLD_MS)
        assertEquals(1200L, DiveRules.CHIME_READY_HOLD_MS)
        assertEquals(1200L, DiveRules.CHIME_STOP_HOLD_MS)
        assertEquals(1000L, DiveRules.CHIME_RESULT_HOLD_MS)
        assertEquals(1500L, DiveRules.CHIME_GRACE_MS)
        // 결과·오류 뒤에는 결과 홀드 + 여유(1500ms)를 합친 동안 더 덮어요
        assertEquals(2500L, DiveRules.chimeAfterResultMs())
        assertEquals(250L, DiveRules.CHIME_TICK_MS)
        assertTrue(DiveRules.CHIME_LISTEN_WATCHDOG_MS > 0L)
        assertEquals("android.speech.extra.DICTATE_BEEP", DiveRules.EXTRA_DICTATE_BEEP)
    }

    @Test fun chimeStaysHeldThroughTheWholeListenAndNeverWhileSpeaking() {
        // 듣고 있으면 만료 시각 전이어도 계속 잠가요
        assertTrue(DiveRules.chimeShouldHold(active = true, speaking = false, listening = true, holdUntil = 0L, now = 10_000L))
        // 결과·오류 뒤 여유 시간 안에는 잠금 유지
        assertTrue(DiveRules.chimeShouldHold(active = true, speaking = false, listening = false, holdUntil = 12_500L, now = 11_000L))
        assertFalse(DiveRules.chimeShouldHold(active = true, speaking = false, listening = false, holdUntil = 12_500L, now = 12_500L))
        // TTS 로 말하는 중에는 절대 잠그지 않아요 · 다이브가 꺼져 있으면 잠그지 않아요
        assertFalse(DiveRules.chimeShouldHold(active = true, speaking = true, listening = true, holdUntil = 99_999L, now = 10_000L))
        assertFalse(DiveRules.chimeShouldHold(active = false, speaking = false, listening = true, holdUntil = 99_999L, now = 10_000L))
        // 듣는 동안 chimeTick 이 만료 시각을 계속 미뤄요(연속 잠금) — 듣지 않을 때는 그대로
        assertEquals(13_200L, DiveRules.chimeExtendUntil(12_000L, 10_000L, listening = true))
        assertEquals(20_000L, DiveRules.chimeExtendUntil(12_000L, 20_000L, listening = true))
        assertEquals(10_000L, DiveRules.chimeExtendUntil(12_000L, 10_000L, listening = false))
    }

    @Test fun chimeMusicExceptionIgnoresBeepResidueButProtectsRealMusic() {
        // 직전 비프음으로 잠깐 켜진 isMusicActive(잔여)는 음악으로 치지 않아요 → STREAM_MUSIC 도 잠가요
        assertFalse(DiveRules.musicIsReallyPlaying(active = true, activeForMs = 300L))
        assertFalse(DiveRules.musicIsReallyPlaying(active = true, activeForMs = DiveRules.MUSIC_BUSY_MS - 1))
        assertFalse(DiveRules.musicIsReallyPlaying(active = false, activeForMs = 60_000L))
        // MUSIC_BUSY_MS 넘게 계속 켜져 있으면 진짜 재생 중 → 미디어 스트림은 건드리지 않아요
        assertTrue(DiveRules.musicIsReallyPlaying(active = true, activeForMs = DiveRules.MUSIC_BUSY_MS))
        assertEquals(2000L, DiveRules.MUSIC_BUSY_MS)
    }

    @Test fun showsThePhaseAndMessages() {
        assertEquals("off", DiveRules.phase(false, false, false))
        assertEquals("running", DiveRules.phase(true, false, false))
        assertEquals("listening", DiveRules.phase(true, true, false))
        assertEquals("listening", DiveRules.phase(true, false, true))
        assertEquals("🎙️ 듣는 중", DiveRules.phaseLabel("listening"))
        assertEquals("🪂 실행 중", DiveRules.phaseLabel("running"))
        assertEquals("", DiveRules.phaseLabel("off"))
        assertEquals("듣는 중: 유튜브", DiveRules.partialLabel("유튜브", 18))
        assertEquals("완료! 다음 뭐 할까요?", DiveRules.completeMessage("다 됐어."))
        assertEquals("완료! 유튜브 켰어. 다음 뭐 할까요?", DiveRules.completeMessage("유튜브 켰어."))
    }

    @Test fun saysYesToAConfirm() {
        for (s in listOf("네", "예", "응", "해줘", "눌러줘", "좋아", "확인", "ok")) assertTrue(s, DiveRules.isYes(s))
        for (s in listOf("아니", "아니요", "취소", "하지 마", "")) assertFalse(s, DiveRules.isYes(s))
    }

    @Test fun fastNavigationWithoutTheServer() {
        assertEquals("back", DiveRules.navKind("뒤로"))
        assertEquals("back", DiveRules.navKind("뒤로 가"))
        assertEquals("back", DiveRules.navKind("이전 화면으로 가"))
        assertEquals("home", DiveRules.navKind("홈으로"))
        assertEquals("home", DiveRules.navKind("바탕화면"))
        assertEquals("scroll_down", DiveRules.navKind("스크롤 내려"))
        assertEquals("scroll_down", DiveRules.navKind("아래로 또 내려"))
        assertEquals("scroll_up", DiveRules.navKind("올려"))
        assertEquals("scroll_up", DiveRules.navKind("스크롤 올려줘"))
        // volume or another action is left to the AI
        assertNull(DiveRules.navKind("볼륨 올려"))
        assertNull(DiveRules.navKind("유튜브 켜줘"))
        assertNull(DiveRules.navKind("엄마한테 보내"))
    }

    @Test fun findsTheAppToOpen() {
        assertEquals("유튜브", DiveRules.appQuery("유튜브 켜줘"))
        assertEquals("구름", DiveRules.appQuery("구름이 열어줘")) // 조사 '이'를 떼어요
        assertEquals("카톡", DiveRules.appQuery("카톡 좀 켜줘"))
        assertEquals("설정", DiveRules.appQuery("설정 실행해"))
        assertNull(DiveRules.appQuery("유튜브에서 검색해"))
        assertNull(DiveRules.appQuery("뒤로"))
        val labels = listOf("카카오톡", "YouTube", "설정", "계산기", "구름 자비스")
        val pkgs = listOf("com.kakao.talk", "com.google.android.youtube", "com.android.settings", "com.sec.android.app.popupcalculator", "com.seacat.grumjarvis")
        assertEquals("com.kakao.talk", DiveRules.matchApp("카톡", labels, pkgs))
        assertEquals("com.google.android.youtube", DiveRules.matchApp("유튜브", labels, pkgs))
        assertEquals("com.android.settings", DiveRules.matchApp("설정", labels, pkgs))
        assertEquals("com.sec.android.app.popupcalculator", DiveRules.matchApp("계산기", labels, pkgs))
        assertNull(DiveRules.matchApp("없는앱", labels, pkgs))
    }

    @Test fun typesOrSearchesWithoutTheServer() {
        assertEquals("날씨" to "search", DiveRules.typeCommand("날씨 검색해"))
        assertEquals("생일 축하해" to "input", DiveRules.typeCommand("생일 축하해 입력해"))
        assertEquals("잔여세상" to "search", DiveRules.typeCommand("잔여세상 검색해줘"))
        assertNull(DiveRules.typeCommand("유튜브에서 잔여세상 검색해")) // another screen: the AI plans it
        assertNull(DiveRules.typeCommand("뒤로"))
        assertNull(DiveRules.typeCommand("카드번호 입력해"))
    }

    @Test fun numbersAreShownAndPickedByVoice() {
        assertTrue(DiveRules.showNumbers("번호 보여줘"))
        assertTrue(DiveRules.showNumbers("번호 붙여줘"))
        assertTrue(DiveRules.showNumbers("숫자 표시해"))
        assertFalse(DiveRules.showNumbers("번호 꺼"))
        assertTrue(DiveRules.hideNumbers("번호 꺼"))
        assertTrue(DiveRules.hideNumbers("숫자 지워"))
        assertEquals(3, DiveRules.numberPick("3번"))
        assertEquals(3, DiveRules.numberPick("3번 눌러"))
        assertEquals(3, DiveRules.numberPick("삼 번 클릭"))
        assertEquals(13, DiveRules.numberPick("십삼 번 눌러"))
        assertEquals(24, DiveRules.numberPick("이십사 번 눌러"))
        assertEquals(0, DiveRules.numberPick("십삼번")) // 동사 없이 한글 숫자만이면 번호로 보지 않아요
        assertEquals(0, DiveRules.numberPick("3번째 영상 틀어줘"))
        assertEquals(0, DiveRules.numberPick("번호 보여줘"))
        assertEquals(0, DiveRules.numberPick("이번에"))
    }

    @Test fun cancelsTheCurrentStepWithoutEndingDive() {
        assertTrue(DiveRules.isCancel("취소"))
        assertTrue(DiveRules.isCancel("잠깐"))
        assertTrue(DiveRules.isCancel("보내지 마"))
        assertTrue(DiveRules.isCancel("됐어"))
        assertFalse(DiveRules.isCancel("유튜브 켜줘"))
        assertEquals("down", DiveRules.autoScroll("계속 내려"))
        assertEquals("up", DiveRules.autoScroll("쭉 올려줘"))
        assertNull(DiveRules.autoScroll("내려"))
    }

    @Test fun picksTheClickTargetFromTheSentence() {
        assertEquals("확인", DiveRules.clickTarget("확인 눌러줘"))
        assertEquals("설정", DiveRules.clickTarget("설정"))
        assertNull(DiveRules.clickTarget("유튜브 켜줘"))
        assertTrue(DiveRules.isExplicitClick("확인 눌러줘"))
        assertFalse(DiveRules.isExplicitClick("확인"))
    }

    @Test fun badgeSpotsStayInBoundsAndApart() {
        val rects = listOf(
            intArrayOf(40, 300, 1000, 500),
            intArrayOf(40, 520, 1000, 720),
            intArrayOf(40, 740, 1000, 940),
            intArrayOf(900, 80, 1040, 160),
        )
        val w = 1080
        val h = 2400
        val size = 70
        val spots = DiveRules.badgeSpots(rects, w, h, size)
        val xs = spots[0]
        val ys = spots[1]
        assertEquals(4, xs.size)
        for (i in rects.indices) {
            assertTrue("x in bounds", xs[i] >= size / 2 && xs[i] <= w - size / 2)
            assertTrue("y in bounds", ys[i] >= size / 2 && ys[i] <= h - size / 2)
            // the badge sits inside its item
            assertTrue("inside item $i", xs[i] >= rects[i][0] && xs[i] <= rects[i][2] && ys[i] >= rects[i][1] && ys[i] <= rects[i][3])
        }
        for (i in rects.indices) for (j in i + 1 until rects.size) {
            val gap = kotlin.math.hypot((xs[i] - xs[j]).toDouble(), (ys[i] - ys[j]).toDouble())
            assertTrue("badges $i and $j are apart: $gap", gap >= size * 1.1)
        }
    }

    @Test fun ordersTargetsTopToBottomThenLeftToRight() {
        val rects = listOf(
            intArrayOf(500, 300, 900, 400),
            intArrayOf(40, 300, 400, 400),
            intArrayOf(40, 100, 400, 200),
        )
        assertEquals(listOf(2, 1, 0), DiveRules.sortOrder(rects, 2400))
    }

    @Test fun numbersNeverCoverTheStopBadge() {
        // 배지가 (10, 6) 에 180x60 으로 떠 있어요 (px 기준 27.5배: 10dp …)
        val hud = DiveRules.chromeRect(28, 16, 420, 96, 78)
        assertNotNull(hud)
        val bar = DiveRules.chromeRect(28, 110, 126, 115, 78)
        // 배지 한가운데에 놓일 번호(skip) 와 화면 아래쪽 번호(그리기)
        assertTrue(DiveRules.skipBadge(hud, bar, 150, 20, 78))
        assertTrue(DiveRules.skipBadge(hud, bar, 40, 120, 78)) // 손 단추(🔢) 위
        assertFalse(DiveRules.skipBadge(hud, bar, 900, 1800, 78))
        assertFalse(DiveRules.skipBadge(null, null, 0, 0, 78))
        // 재 본 크기가 0 이어도 최소 크기로 자리를 잡아요
        assertTrue(DiveRules.skipBadge(DiveRules.chromeRect(0, 0, 0, 0, 40), null, 0, 0, 30))
        assertNull(DiveRules.chromeRect(0, 0, 0, 0, 0))
    }

    @Test fun safetyBlocksMoneyPasswordsAndInstallers() {
        assertTrue(DiveSafety.isBlockedPackage("com.android.packageinstaller"))
        assertTrue(DiveSafety.isBlockedPackage("com.google.android.permissioncontroller"))
        assertFalse(DiveSafety.isBlockedPackage("com.android.settings"))
        assertTrue(DiveSafety.isBlockedAppName("설치 관리"))
        assertTrue(DiveSafety.isBlockedAppName("Package installer"))
        assertTrue(DiveSafety.blockedText("결제하기"))
        assertTrue(DiveSafety.blockedText("송금"))
        assertTrue(DiveSafety.blockedText("Password"))
        assertFalse(DiveSafety.blockedText("검색"))
        assertTrue(DiveSafety.isSensitive("비밀번호 입력"))
        assertTrue(DiveSafety.isSensitive("Card number"))
        assertNull(DiveSafety.sensitiveWord("검색어 입력"))
        assertTrue(DiveSafety.needsConfirm("보내기"))
        assertTrue(DiveSafety.needsConfirm("삭제"))
        assertTrue(DiveSafety.needsConfirm("Order now"))
        assertFalse(DiveSafety.needsConfirm("검색"))
        assertTrue(DiveSafety.dangerousText("rm -rf /"))
        assertTrue(DiveSafety.dangerousText("sudo su -c x"))
        assertFalse(DiveSafety.dangerousText("잔여세상"))
        assertEquals("Bearer •••", DiveSafety.maskLog("Bearer abc.def-123"))
        assertEquals("cards ••••", DiveSafety.maskLog("cards 1234-5678"))
        assertFalse(DiveSafety.maskLog("비밀번호: 123456").contains("123456"))
        assertNotNull(DiveSafety.logLine(0L, 2, "click_node \"검색\"", null))
    }

    @Test fun visionDiveKeepsEverySafetyBlockInPlace() {
        // 화면 그림을 곁들여도 결제·비밀번호·인증·설치 화면은 그대로 막아요 (PR #490 보존).
        assertNotNull(DiveSafety.blockedWord("간편결제"))
        assertNotNull(DiveSafety.blockedWord("송금"))
        assertNotNull(DiveSafety.blockedWord("계좌번호"))
        assertTrue(DiveSafety.isSensitive("인증번호 입력"))
        assertTrue(DiveSafety.isSensitive("비밀번호"))
        assertTrue(DiveSafety.isSensitive("cvc"))
        assertTrue(DiveSafety.needsConfirm("업로드"))
        assertTrue(DiveSafety.needsConfirm("삭제"))
        assertTrue(DiveSafety.isBlockedPackage("com.android.permissioncontroller"))
        // 스크린샷 상한·모양은 DiveVision 이 지켜요
        assertEquals(900_000, DiveVision.MAX_IMAGE_CHARS)
        assertEquals(480, DiveVision.SHOT_MAX_PX)
        assertFalse(DiveVision.supportsScreenshot(29))
        assertEquals("", DiveVision.acceptedImage("data:image/jpeg;base64," + "A".repeat(900_001)))
        assertEquals(DiveVision.LookAction.RECAPTURE, DiveVision.onLook(1, true))
        assertEquals(DiveVision.LookAction.STOP, DiveVision.onLook(3, true))
    }
}
