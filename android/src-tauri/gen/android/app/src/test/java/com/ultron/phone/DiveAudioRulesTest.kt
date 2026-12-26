package com.ultron.phone

import kotlin.math.abs
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DiveAudioRulesTest {
    private val q = DiveAudioRules.VadEvent.NONE
    private val start = DiveAudioRules.VadEvent.SPEECH_START
    private val end = DiveAudioRules.VadEvent.SPEECH_END
    private val short = DiveAudioRules.VadEvent.TOO_SHORT

    private fun tone(amp: Int) = ShortArray(DiveAudioRules.FRAME_SAMPLES) { amp.toShort() }
    private fun quiet() = tone(0)
    private fun noise() = tone(40) // ≈ -58 dBFS — 조용한 방 배경음
    private fun voice() = tone(3000) // ≈ -21 dBFS — 말소리

    private fun vadAfterWarmup(): DiveAudioVad {
        val vad = DiveAudioVad()
        repeat(DiveAudioRules.WARMUP_FRAMES) { assertEquals(q, vad.feed(noise())) }
        return vad
    }

    private fun le16(b: ByteArray, at: Int): Int = (b[at].toInt() and 0xFF) or (b[at + 1].toInt() shl 8)
    private fun le32(b: ByteArray, at: Int): Int =
        (b[at].toInt() and 0xFF) or ((b[at + 1].toInt() and 0xFF) shl 8) or ((b[at + 2].toInt() and 0xFF) shl 16) or ((b[at + 3].toInt() and 0xFF) shl 24)

    @Test fun audioRecordSettingIs16kMonoPcm16With20msFrames() {
        assertEquals(16000, DiveAudioRules.SAMPLE_RATE)
        assertEquals(1, DiveAudioRules.CHANNELS)
        assertEquals(16, DiveAudioRules.BITS_PER_SAMPLE)
        assertEquals(20, DiveAudioRules.FRAME_MS)
        assertEquals(320, DiveAudioRules.FRAME_SAMPLES) // 16000 * 20ms
        assertEquals(640, DiveAudioRules.FRAME_BYTES)
    }

    @Test fun vadTimingsMatchTheBrief() {
        assertEquals(1100, DiveAudioRules.SILENCE_END_MS) // 무음 1.1초에 발화 끝
        assertEquals(55, DiveAudioRules.SILENCE_END_FRAMES)
        assertEquals(350, DiveAudioRules.MIN_SPEECH_MS) // 최소 0.35초
        assertEquals(18, DiveAudioRules.MIN_SPEECH_FRAMES) // 0.36초 이상만 남겨요
        assertEquals(12000, DiveAudioRules.MAX_SPEECH_MS) // 최대 12초
        assertEquals(600, DiveAudioRules.MAX_SPEECH_FRAMES)
        assertEquals(200, DiveAudioRules.PREROLL_MS)
        assertEquals(10, DiveAudioRules.PREROLL_FRAMES)
        assertEquals(3, DiveAudioRules.START_FRAMES)
    }

    @Test fun rmsDbfsMeasuresFrameLoudness() {
        assertEquals(DiveAudioRules.SILENCE_DB, DiveAudioRules.rmsDbfs(quiet()), 0.0001)
        assertEquals(DiveAudioRules.SILENCE_DB, DiveAudioRules.rmsDbfs(ShortArray(0)), 0.0001)
        // 진폭 3277 ≈ 10% full-scale → -20 dBFS
        assertEquals(-20.0, DiveAudioRules.rmsDbfs(tone(3277)), 0.05)
        // 진폭 3000 → 20*log10(3000/32768) ≈ -20.77 dBFS
        assertEquals(-20.77, DiveAudioRules.rmsDbfs(voice()), 0.05)
        // count 로 앞부분만 잴 수 있어요(뒤가 조용해도 앞이 크면 큼)
        val half = ShortArray(640) { if (it < 320) 3000.toShort() else 0 }
        assertEquals(-20.77, DiveAudioRules.rmsDbfs(half, 320), 0.05)
        assertEquals(DiveAudioRules.SILENCE_DB, DiveAudioRules.rmsDbfs(half, 0), 0.0001)
    }

    @Test fun pcm16LeWritesLittleEndianBytes() {
        val b = DiveAudioRules.pcm16Le(shortArrayOf(0x0102, -2, 0, 32767))
        assertEquals(8, b.size)
        assertEquals(0x02, b[0].toInt() and 0xFF)
        assertEquals(0x01, b[1].toInt() and 0xFF)
        assertEquals(0xFE, b[2].toInt() and 0xFF)
        assertEquals(0xFF, b[3].toInt() and 0xFF)
        assertEquals(0, b[4].toInt())
        assertEquals(0, b[5].toInt())
        assertEquals(0xFF, b[6].toInt() and 0xFF)
        assertEquals(0x7F, b[7].toInt() and 0xFF)
        // count 로 앞부분만
        assertEquals(2, DiveAudioRules.pcm16Le(shortArrayOf(1, 2, 3), 1).size)
    }

    @Test fun wavFromPcmWritesAValid16kMonoHeader() {
        val pcm = ByteArray(640) { (it % 7).toByte() }
        val wav = DiveAudioRules.wavFromPcm(pcm)
        assertEquals(44 + pcm.size, wav.size)
        assertEquals("RIFF", String(wav, 0, 4, Charsets.US_ASCII))
        assertEquals(36 + pcm.size, le32(wav, 4)) // RIFF 청크 크기
        assertEquals("WAVE", String(wav, 8, 4, Charsets.US_ASCII))
        assertEquals("fmt ", String(wav, 12, 4, Charsets.US_ASCII))
        assertEquals(16, le32(wav, 16)) // fmt 청크 크기
        assertEquals(1, le16(wav, 20)) // PCM
        assertEquals(1, le16(wav, 22)) // 모노
        assertEquals(16000, le32(wav, 24)) // 샘플링
        assertEquals(32000, le32(wav, 28)) // byteRate = 16000 * 1 * 2
        assertEquals(2, le16(wav, 32)) // blockAlign
        assertEquals(16, le16(wav, 34)) // 비트
        assertEquals("data", String(wav, 36, 4, Charsets.US_ASCII))
        assertEquals(pcm.size, le32(wav, 40))
        // PCM 데이터가 그대로 붙어요
        for (i in 0 until 16) assertEquals(pcm[i], wav[44 + i])
        // 빈 PCM 도 44바이트 WAV
        assertEquals(44, DiveAudioRules.wavFromPcm(ByteArray(0)).size)
    }

    @Test fun ignoresSilenceAndKeepsListeningWithoutEvents() {
        val vad = vadAfterWarmup()
        // 2초 동안 가만히 — 아무 이벤트도 없고 발화 중도 아니에요
        repeat(100) { assertEquals(q, vad.feed(noise())) }
        assertFalse(vad.isInSpeech())
        assertNull(vad.takePcm())
    }

    @Test fun detectsSpeechStartEndAndCutsAnInMemoryPcmUtterance() {
        val vad = vadAfterWarmup()
        // 말소리 전 조용한 10프레임(0.2초) → 미리 담김(preroll)
        repeat(10) { assertEquals(q, vad.feed(noise())) }
        // 말소리 25프레임(0.5초): 3프레임째에 SPEECH_START
        for (i in 0 until 25) {
            val ev = vad.feed(voice())
            if (i == 2) assertEquals(start, ev) else assertEquals(q, ev)
        }
        assertTrue(vad.isInSpeech())
        // 1.1초(55프레임) 미만의 조용함은 아직 끝이 아니에요
        repeat(DiveAudioRules.SILENCE_END_FRAMES - 1) { assertEquals(q, vad.feed(quiet())) }
        assertTrue(vad.isInSpeech())
        // 55프레임째에 SPEECH_END
        assertEquals(end, vad.feed(quiet()))
        assertFalse(vad.isInSpeech())
        val pcm = vad.takePcm()
        assertNotNull(pcm)
        pcm!!
        // preroll 10프레임 중 앞 7개는 조용함 + 말소리 25프레임 + 꼬리 5프레임 = 37프레임
        val expectedFrames = (DiveAudioRules.PREROLL_FRAMES - DiveAudioRules.START_FRAMES) + 25 + DiveAudioRules.TRAIL_PAD_FRAMES
        assertEquals(expectedFrames, pcm.size / DiveAudioRules.FRAME_BYTES)
        // 첫 7프레임은 배경음(진폭 40), 그 다음 말소리(3000)가 little-endian 으로 들어 있어요
        val speechAt = (DiveAudioRules.PREROLL_FRAMES - DiveAudioRules.START_FRAMES) * DiveAudioRules.FRAME_BYTES
        assertEquals(40, le16(pcm, 0))
        assertEquals(40, le16(pcm, speechAt - 2))
        assertEquals(3000, le16(pcm, speechAt))
        assertEquals(3000, le16(pcm, speechAt + 200))
        // 한 번 꺼내면 비워요
        assertNull(vad.takePcm())
        // WAV 로 만들면 44바이트 머리말이 붙어요
        val wav = DiveAudioRules.wavFromPcm(pcm)
        assertEquals(44 + pcm.size, wav.size)
        assertEquals(16000, le32(wav, 24))
    }

    @Test fun discardsUtterancesShorterThan350ms() {
        val vad = vadAfterWarmup()
        repeat(5) { assertEquals(q, vad.feed(noise())) }
        // 말소리 10프레임(0.2초) — 0.35초보다 짧아요
        for (i in 0 until 10) {
            val ev = vad.feed(voice())
            if (i == 2) assertEquals(start, ev) else assertEquals(q, ev)
        }
        // 1.1초 조용하면 너무 짧다고 버려요(TOO_SHORT · 보낼 PCM 없음)
        repeat(DiveAudioRules.SILENCE_END_FRAMES - 1) { assertEquals(q, vad.feed(quiet())) }
        assertEquals(short, vad.feed(quiet()))
        assertNull(vad.takePcm())
        assertFalse(vad.isInSpeech())
    }

    @Test fun cutsLongSpeechAt12SecondsEvenWithoutSilence() {
        val vad = vadAfterWarmup()
        repeat(3) { assertEquals(q, vad.feed(noise())) }
        var started = false
        var endedAt = -1
        for (i in 0 until DiveAudioRules.MAX_SPEECH_FRAMES + 50) {
            val ev = vad.feed(voice())
            if (ev == start) started = true
            if (ev == end) { endedAt = i; break }
        }
        assertTrue(started)
        assertEquals(DiveAudioRules.MAX_SPEECH_FRAMES - 1, endedAt) // 600프레임(12초)째에 끊어요
        val pcm = vad.takePcm()!!
        // preroll 10프레임(그 안에 말소리 3프레임 포함) + 나머지 597프레임 = 607프레임
        assertEquals(DiveAudioRules.PREROLL_FRAMES + DiveAudioRules.MAX_SPEECH_FRAMES - DiveAudioRules.START_FRAMES, pcm.size / DiveAudioRules.FRAME_BYTES)
        assertFalse(vad.isInSpeech())
    }

    @Test fun adaptsToBackgroundNoiseAndIgnoresSoundsBelowTheMargin() {
        // 시끄러운 배경(진폭 500 ≈ -36 dBFS): 워밍업 동안 소음 바닥을 스스로 올려요
        val vad = DiveAudioVad()
        repeat(DiveAudioRules.WARMUP_FRAMES) { assertEquals(q, vad.feed(tone(500))) }
        assertTrue("noise floor follows loud background: ${vad.noiseFloorDb()}", vad.noiseFloorDb() > -42.0)
        // 배경보다 5dB 정도 큰 소리(진폭 800 ≈ -32 dBFS)는 말소리로 안 봐요(margin 9dB)
        repeat(10) { assertEquals(q, vad.feed(tone(800))) }
        assertFalse(vad.isInSpeech())
        // 확실히 큰 말소리(진폭 3000 ≈ -21 dBFS)는 말소리로 봐요
        var sawStart = false
        repeat(5) { if (vad.feed(voice()) == start) sawStart = true }
        assertTrue(sawStart)
    }

    @Test fun quietRoomBumpsBelowAbsoluteFloorDoNotStartSpeech() {
        val vad = vadAfterWarmup()
        // 진폭 85 ≈ -51.7 dBFS < max(noise+9, -50) = -49.2 → 말소리 아님
        repeat(20) { assertEquals(q, vad.feed(tone(85))) }
        assertFalse(vad.isInSpeech())
        // 진폭 1000 ≈ -30 dBFS → 말소리
        var sawStart = false
        repeat(5) { if (vad.feed(tone(1000)) == start) sawStart = true }
        assertTrue(sawStart)
    }

    @Test fun resetClearsTheUtteranceButKeepsTheLearnedNoiseFloor() {
        val vad = vadAfterWarmup()
        repeat(5) { vad.feed(voice()) } // 발화 시작됨
        assertTrue(vad.isInSpeech())
        val floor = vad.noiseFloorDb()
        vad.reset()
        assertFalse(vad.isInSpeech())
        assertNull(vad.takePcm())
        assertEquals(floor, vad.noiseFloorDb(), 0.0001) // 배운 소음 바닥은 그대로
        // 다시 듣기 시작하면 새 발화를 잡아요(음수 프레임에서 이어지지 않음)
        var sawStart = false
        repeat(5) { if (vad.feed(voice()) == start) sawStart = true }
        assertTrue(sawStart)
    }

    @Test fun warmupLearnsTheQuietestFrameSoSpeechRightAtTheStartIsNotMissed() {
        // 워밍업 중간에 곧장 말을 시작해도 바닥은 조용했던 프레임(-58 dBFS)으로 잡혀요
        val vad = DiveAudioVad()
        repeat(6) { assertEquals(q, vad.feed(noise())) }
        repeat(6) { assertEquals(q, vad.feed(voice())) }
        assertTrue(vad.noiseFloorDb() < -55.0)
        // 워밍업이 끝나자마자 이어지는 말소리는 그대로 잡아요
        var sawStart = false
        repeat(5) { if (vad.feed(voice()) == start) sawStart = true }
        assertTrue(sawStart)
    }

    @Test fun sttUrlPointsAtTheExistingCloverTranscribeRoute() {
        assertEquals(
            "https://si-character-server.seacat.workers.dev/v1/transcribe",
            DiveAudioRules.sttUrl("https://si-character-server.seacat.workers.dev/v1"),
        )
        assertEquals(
            "https://si-character-server.seacat.workers.dev/v1/transcribe",
            DiveAudioRules.sttUrl("https://si-character-server.seacat.workers.dev/v1/"),
        )
        assertEquals(
            "https://si-character-server.seacat.workers.dev/v1/transcribe",
            DiveAudioRules.sttUrl("  https://si-character-server.seacat.workers.dev/v1  "),
        )
        assertNull(DiveAudioRules.sttUrl(null))
        assertNull(DiveAudioRules.sttUrl(""))
        assertNull(DiveAudioRules.sttUrl("   "))
        assertNull(DiveAudioRules.sttUrl("http://si-character-server.seacat.workers.dev/v1")) // https 만
        assertNull(DiveAudioRules.sttUrl("https://"))
        assertNull(DiveAudioRules.sttUrl("https://user@evil.example/v1"))
    }

    @Test fun sttRequestBodyMatchesTheCloverTranscribeShape() {
        val body = DiveAudioRules.sttRequestBody("UklGRg==", "ko")
        val o = JSONObject(body)
        assertEquals("data:audio/wav;base64,UklGRg==", o.getString("audio"))
        assertEquals("ko", o.getString("language"))
        assertEquals("ko", JSONObject(DiveAudioRules.sttRequestBody("AAAA")).getString("language"))
    }

    @Test fun parseTranscriptReadsTheServerTextSafely() {
        assertEquals("유튜브 켜줘", DiveAudioRules.parseTranscript("""{"text":" 유튜브 켜줘 ","segments":[],"engine":"whisper"}"""))
        assertEquals("", DiveAudioRules.parseTranscript("""{"text":"   "}"""))
        assertEquals("", DiveAudioRules.parseTranscript("""{"error":"transcribe_limit"}"""))
        assertEquals("", DiveAudioRules.parseTranscript(""))
        assertEquals("", DiveAudioRules.parseTranscript(null))
        assertEquals("", DiveAudioRules.parseTranscript("not json"))
        // 너무 길면 800자에서 자르고(서버 cleanStt 와 같아요)
        val long = "가".repeat(900)
        assertEquals(800, DiveAudioRules.parseTranscript("""{"text":"$long"}""").length)
        assertEquals(10, DiveAudioRules.parseTranscript("""{"text":"abcdefghijklmnop"}""", 10).length)
        assertEquals("transcribe_limit", DiveAudioRules.parseSttError("""{"error":"transcribe_limit"}"""))
        assertEquals("", DiveAudioRules.parseSttError("oops"))
        assertEquals("", DiveAudioRules.parseSttError(null))
    }

    @Test fun sttRetryBackoffGrowsAndStaysCapped() {
        assertEquals(4000L, DiveAudioRules.sttBackoffMs(0))
        assertEquals(4000L, DiveAudioRules.sttBackoffMs(1))
        assertEquals(12000L, DiveAudioRules.sttBackoffMs(2))
        assertEquals(30000L, DiveAudioRules.sttBackoffMs(3))
        assertEquals(60000L, DiveAudioRules.sttBackoffMs(4))
        assertEquals(60000L, DiveAudioRules.sttBackoffMs(50))
        // TTS 꼬리 대기·정착 여유·열쇠 재확인 간격
        assertEquals(300L, DiveAudioRules.SPEECH_RESUME_MS)
        assertEquals(150L, DiveAudioRules.STT_SETTLE_MS)
        assertEquals(3000L, DiveAudioRules.KEY_POLL_MS)
        // 듣기는 계속 이어지고, 말 뒤 다시 듣기 여유만 남아 있어요
        assertEquals(250L, DiveRules.LISTEN_AFTER_SPEECH_MS)
        assertTrue(abs(DiveAudioRules.ABS_MIN_DB - (-50.0)) < 0.0001)
        assertEquals(9.0, DiveAudioRules.MARGIN_DB, 0.0001)
    }
}
