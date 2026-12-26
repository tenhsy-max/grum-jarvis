package com.ultron.phone

import java.io.ByteArrayOutputStream
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sqrt
import org.json.JSONObject

/**
 * 🎙️ 구름 다이브 듣기 규칙 — AudioRecord 16kHz 모노 PCM16 위의 RMS 에너지 VAD · WAV 만들기 · 구름 받아쓰기 창구.
 * Android(android.*)에 기대지 않는 순수 Kotlin 이라 JVM JUnit([DiveAudioRulesTest])으로 그대로 시험해요.
 *
 * 왜 SpeechRecognizer 를 안 쓰나:
 *  - 삼성 One UI(갤럭시 A42, 2026-12-26 실기기 확정)에서 SpeechRecognizer 는 듣기를 시작·끝낼 때마다 시스템 삑 소리를 냈고,
 *    0.35~1초마다 다시 켜지는 동안 "딩동" 소리가 반복됐어요. 볼륨을 잠가도 소리는 남았어요.
 *  - AudioRecord 는 소리 없이 마이크 스트림만 조용히 읽어요. 말소리 구간(VAD)만 잘라 WAV 로 만들어
 *    구름(clover) 서버의 기존 무료 받아쓰기 창구 `POST {base}/transcribe` (Bearer 열쇠)로 보내요(DiveAudioListener.kt).
 *
 * VAD 요약:
 *  - 20ms 프레임(320샘플 · 640바이트)의 RMS 를 dBFS 로 재요([rmsDbfs]).
 *  - 배경 소음 바닥(noiseDb)은 조용한 프레임에서만 적응해요 — 내려갈 때 빠르게, 올라갈 때 천천히.
 *  - threshold = max(noiseDb + MARGIN_DB, ABS_MIN_DB).
 *  - START_FRAMES(3프레임) 연속 말소리 → SPEECH_START. 그 앞 PREROLL_FRAMES(10프레임)도 함께 담아 첫 자음을 살려요.
 *  - 발화 중 SILENCE_END_MS(1.1초) 연속 조용 → SPEECH_END. 내용이 MIN_SPEECH_MS(0.35초)보다 짧으면 TOO_SHORT 로 버려요.
 *  - MAX_SPEECH_MS(12초)에 닿으면 조용해도 그 자리에서 SPEECH_END.
 */
object DiveAudioRules {
    /** AudioRecord 설정: 16kHz · 모노 · PCM 16bit. */
    const val SAMPLE_RATE = 16000
    const val CHANNELS = 1
    const val BITS_PER_SAMPLE = 16

    /** VAD 프레임 하나 = 20ms = 320샘플 = 640바이트. */
    const val FRAME_MS = 20
    const val FRAME_SAMPLES = SAMPLE_RATE * FRAME_MS / 1000
    const val FRAME_BYTES = FRAME_SAMPLES * BITS_PER_SAMPLE / 8

    /** 16bit 정수(±32768) 기준 dBFS 바닥값. */
    const val SILENCE_DB = -120.0
    /** 아무리 조용해도 이보다 큰 소리라야 말소리 후보예요 — 아주 작은 잡음에 반응하지 않게. */
    const val ABS_MIN_DB = -50.0
    /** 배경 소음 바닥보다 이만큼 커야 말소리로 봐요. */
    const val MARGIN_DB = 9.0
    /** 발화 시작을 확인하는 연속 말소리 프레임 수 — 3프레임(60ms). 딸깍·숨소리 거르기. */
    const val START_FRAMES = 3
    /** 말소리 뒤 이만큼 조용하면 한 발화가 끝났다고 봐요. */
    const val SILENCE_END_MS = 1100
    const val SILENCE_END_FRAMES = SILENCE_END_MS / FRAME_MS
    /** 이보다 짧은 발화는 버려요(0.35초 이상). 18프레임 = 360ms. */
    const val MIN_SPEECH_MS = 350
    const val MIN_SPEECH_FRAMES = (MIN_SPEECH_MS + FRAME_MS - 1) / FRAME_MS
    /** 한 발화 최대 길이(12초) — 넘으면 그 자리에서 끊어 보내요. */
    const val MAX_SPEECH_MS = 12000
    const val MAX_SPEECH_FRAMES = MAX_SPEECH_MS / FRAME_MS
    /** 발화 시작 전 미리 담아 두는 소리(0.2초) — 첫 자음이 잘리지 않게. */
    const val PREROLL_MS = 200
    const val PREROLL_FRAMES = PREROLL_MS / FRAME_MS
    /** 발화 끝에서 남겨 두는 꼬리(0.1초) — 마지막 자음이 잘리지 않게. */
    const val TRAIL_PAD_FRAMES = 5
    /** 듣기(다시) 시작 직후 소음 바닥을 재는 동안(0.24초)은 말소리로 안 잡아요. */
    const val WARMUP_FRAMES = 12

    /** 소음 바닥 추적: 조용해지면 빨리 내리고(NOISE_DOWN_ALPHA), 시끄러워지면 천천히 올라가요(NOISE_UP_ALPHA). */
    const val NOISE_INIT_DB = -60.0
    const val NOISE_DOWN_ALPHA = 0.30
    const val NOISE_UP_ALPHA = 0.03
    const val NOISE_MAX_DB = -30.0

    /** TTS 가 말을 끝낸 뒤 이만큼은 목소리 꼬리가 마이크에 남아 있을 수 있어 새 발화로 안 잡아요. */
    const val SPEECH_RESUME_MS = 300L
    /** 받아쓰기 응답 뒤 AudioRecord 버퍼에 쌓인 소리를 비우고 VAD 를 다시 시작하기 전 여유. */
    const val STT_SETTLE_MS = 150L
    /** 구름 열쇠가 아직 없을 때 다시 확인하는 간격(소리·재시작 루프 없음). */
    const val KEY_POLL_MS = 3000L
    /** 받아쓰기 연결·응답 시간 상한. */
    const val STT_CONNECT_TIMEOUT_MS = 4000
    const val STT_READ_TIMEOUT_MS = 20000
    /** 받아쓴 글자 최대 길이(서버 cleanStt 와 같은 800자). */
    const val TRANSCRIPT_MAX_CHARS = 800

    enum class VadEvent { NONE, SPEECH_START, SPEECH_END, TOO_SHORT }

    /** 16bit PCM 프레임 하나의 RMS 크기(dBFS). 0 이면 SILENCE_DB. */
    fun rmsDbfs(samples: ShortArray, count: Int = samples.size): Double {
        val n = minOf(count, samples.size)
        if (n <= 0) return SILENCE_DB
        var sum = 0.0
        for (i in 0 until n) {
            val v = samples[i].toDouble()
            sum += v * v
        }
        val rms = sqrt(sum / n)
        if (rms <= 0.0) return SILENCE_DB
        val db = 20.0 * log10(rms / 32768.0)
        return if (db < SILENCE_DB) SILENCE_DB else db
    }

    /** 16bit 샘플 → little-endian 바이트(PCM16LE). */
    fun pcm16Le(samples: ShortArray, count: Int = samples.size): ByteArray {
        val n = minOf(count, samples.size)
        val out = ByteArray(n * 2)
        for (i in 0 until n) {
            val v = samples[i].toInt()
            out[i * 2] = (v and 0xFF).toByte()
            out[i * 2 + 1] = ((v shr 8) and 0xFF).toByte()
        }
        return out
    }

    /** 메모리 안 PCM16LE 에 44바이트 WAV 머리말을 붙여요 — 16kHz 모노 16bit. */
    fun wavFromPcm(
        pcm: ByteArray,
        sampleRate: Int = SAMPLE_RATE,
        channels: Int = CHANNELS,
        bits: Int = BITS_PER_SAMPLE,
    ): ByteArray {
        val out = ByteArray(44 + pcm.size)
        val blockAlign = channels * bits / 8
        val byteRate = sampleRate * blockAlign
        putAscii(out, 0, "RIFF")
        putLe32(out, 4, 36 + pcm.size)
        putAscii(out, 8, "WAVE")
        putAscii(out, 12, "fmt ")
        putLe32(out, 16, 16) // fmt 청크 크기
        putLe16(out, 20, 1) // PCM
        putLe16(out, 22, channels)
        putLe32(out, 24, sampleRate)
        putLe32(out, 28, byteRate)
        putLe16(out, 32, blockAlign)
        putLe16(out, 34, bits)
        putAscii(out, 36, "data")
        putLe32(out, 40, pcm.size)
        pcm.copyInto(out, 44)
        return out
    }

    private fun putAscii(out: ByteArray, at: Int, s: String) {
        for (i in s.indices) out[at + i] = s[i].code.toByte()
    }

    private fun putLe16(out: ByteArray, at: Int, v: Int) {
        out[at] = (v and 0xFF).toByte()
        out[at + 1] = ((v shr 8) and 0xFF).toByte()
    }

    private fun putLe32(out: ByteArray, at: Int, v: Int) {
        out[at] = (v and 0xFF).toByte()
        out[at + 1] = ((v shr 8) and 0xFF).toByte()
        out[at + 2] = ((v shr 16) and 0xFF).toByte()
        out[at + 3] = ((v shr 24) and 0xFF).toByte()
    }

    /**
     * 구름(clover) 서버의 무료 받아쓰기 창구: `{base}/transcribe`.
     * base 예: https://si-character-server.seacat.workers.dev/v1 → https://…/v1/transcribe. https 만 받아요.
     */
    fun sttUrl(base: String?): String? {
        val b = base?.trim()?.trimEnd('/').orEmpty()
        if (b.isEmpty() || !b.startsWith("https://") || b.length <= "https://".length) return null
        if (b.any { it.isWhitespace() || it == '@' }) return null
        return "$b/transcribe"
    }

    /** `POST {base}/transcribe` 요청 본문 — 서버 transcribe(body) 가 받는 모양 그대로(`{audio, language}`). */
    fun sttRequestBody(wavBase64: String, language: String = "ko"): String =
        JSONObject().put("audio", "data:audio/wav;base64," + wavBase64).put("language", language).toString()

    /** 서버 답 `{text, segments, engine}` 에서 받아쓴 글자만 꺼내요. 실패·모양이 다르면 "". */
    fun parseTranscript(body: String?, maxChars: Int = TRANSCRIPT_MAX_CHARS): String {
        val s = body?.trim().orEmpty()
        if (s.isEmpty()) return ""
        return try {
            val t = JSONObject(s).optString("text", "").trim()
            if (t.length > maxChars) t.substring(0, maxChars) else t
        } catch (_: Throwable) {
            ""
        }
    }

    /** 서버 오류 본문 `{error: "..."}` 의 오류 이름. 모르면 "". */
    fun parseSttError(body: String?): String {
        val s = body?.trim().orEmpty()
        if (s.isEmpty()) return ""
        return try {
            JSONObject(s).optString("error", "")
        } catch (_: Throwable) {
            ""
        }
    }

    /** 받아쓰기가 일시로 실패했을 때 다음 발화를 보내기까지 쉬는 시간: 4s → 12s → 30s → 60s(상한). */
    fun sttBackoffMs(fails: Int): Long = when {
        fails <= 1 -> 4_000L
        fails == 2 -> 12_000L
        fails == 3 -> 30_000L
        else -> 60_000L
    }
}

/**
 * RMS 에너지 VAD 상태 기계 — 20ms 프레임을 하나씩 넣으면 [DiveAudioRules.VadEvent] 를 돌려줘요.
 *
 * - 배경 소음 바닥(noiseDb)은 조용한 프레임에서만 적응해요. 말소리로 잡힌 프레임은 바닥을 올리지 않아요.
 * - [feed] 가 SPEECH_END 를 돌려주면 [takePcm] 이 그 발화의 PCM16LE(앞 PREROLL_FRAMES 포함, 뒤 꼬리는 TRAIL_PAD_FRAMES 만 남김)를 줘요.
 * - [reset] 은 발화 상태만 비워요(noiseDb 는 유지).
 * - 듣기 시작 직후 WARMUP_FRAMES 동안은 소음 바닥만 재요 — 그동안 가장 조용했던 프레임을 바닥으로 삼아,
 *   시끄러운 배경에서 바로 거짓 발화가 잡히지 않고 동시에 사용자가 곧장 말해도 바닥이 말소리 쪽으로 올라가지 않아요.
 */
class DiveAudioVad {
    private var noiseDb = DiveAudioRules.NOISE_INIT_DB
    private var warmupLeft = DiveAudioRules.WARMUP_FRAMES
    private var warmupMinDb = Double.MAX_VALUE
    private var speechFrames = 0
    private var inSpeech = false
    private var silenceFrames = 0
    private var totalFrames = 0
    private var leadingSilence = 0
    private val preroll = ArrayDeque<ShortArray>()
    private var utterance: ByteArrayOutputStream? = null
    private var lastPcm: ByteArray? = null

    fun noiseFloorDb(): Double = noiseDb
    fun isInSpeech(): Boolean = inSpeech

    /** 방금 끝난 발화의 PCM16LE. 한 번 꺼내면 비워요. */
    fun takePcm(): ByteArray? {
        val p = lastPcm
        lastPcm = null
        return p
    }

    /** 발화 상태를 비워요. 배운 소음 바닥(noiseDb)은 그대로 둬요. */
    fun reset() {
        inSpeech = false
        speechFrames = 0
        silenceFrames = 0
        totalFrames = 0
        leadingSilence = 0
        preroll.clear()
        utterance = null
        lastPcm = null
    }

    /** 20ms 프레임 하나를 넣어요. */
    fun feed(samples: ShortArray, count: Int = samples.size): DiveAudioRules.VadEvent {
        val n = minOf(count, samples.size)
        if (n <= 0) return DiveAudioRules.VadEvent.NONE
        val db = DiveAudioRules.rmsDbfs(samples, n)
        val frame = samples.copyOf(n)

        if (warmupLeft > 0) {
            warmupLeft--
            if (db < warmupMinDb) warmupMinDb = db
            if (warmupLeft == 0) {
                // 워밍업 동안 가장 조용했던 프레임을 소음 바닥으로 삼아요(NOISE_INIT_DB ~ NOISE_MAX_DB 안에서).
                noiseDb = max(DiveAudioRules.NOISE_INIT_DB, minOf(warmupMinDb, DiveAudioRules.NOISE_MAX_DB))
            }
            pushPreroll(frame)
            return DiveAudioRules.VadEvent.NONE
        }

        val threshold = max(noiseDb + DiveAudioRules.MARGIN_DB, DiveAudioRules.ABS_MIN_DB)
        val speech = db > threshold

        if (!inSpeech) {
            if (speech) {
                speechFrames++
                pushPreroll(frame)
                if (speechFrames >= DiveAudioRules.START_FRAMES) {
                    inSpeech = true
                    silenceFrames = 0
                    totalFrames = preroll.size
                    leadingSilence = totalFrames - speechFrames
                    val buf = ByteArrayOutputStream(totalFrames * DiveAudioRules.FRAME_BYTES + 64 * 1024)
                    for (f in preroll) buf.write(DiveAudioRules.pcm16Le(f))
                    utterance = buf
                    preroll.clear()
                    return DiveAudioRules.VadEvent.SPEECH_START
                }
                return DiveAudioRules.VadEvent.NONE
            }
            speechFrames = 0
            adaptNoise(db, if (db < noiseDb) DiveAudioRules.NOISE_DOWN_ALPHA else DiveAudioRules.NOISE_UP_ALPHA)
            pushPreroll(frame)
            return DiveAudioRules.VadEvent.NONE
        }

        // 발화 중
        utterance?.write(DiveAudioRules.pcm16Le(frame))
        totalFrames++
        if (speech) silenceFrames = 0 else silenceFrames++
        val contentFrames = totalFrames - leadingSilence
        if (contentFrames >= DiveAudioRules.MAX_SPEECH_FRAMES) return finish(bySilence = false)
        if (silenceFrames >= DiveAudioRules.SILENCE_END_FRAMES) return finish(bySilence = true)
        return DiveAudioRules.VadEvent.NONE
    }

    private fun finish(bySilence: Boolean): DiveAudioRules.VadEvent {
        val buf = utterance?.toByteArray() ?: ByteArray(0)
        // 뒤쪽 조용한 구간은 TRAIL_PAD_FRAMES(0.1초)만 남기고 잘라 내요.
        val dropTail = if (bySilence) max(0, silenceFrames - DiveAudioRules.TRAIL_PAD_FRAMES) else 0
        val cut = (dropTail * DiveAudioRules.FRAME_BYTES).coerceAtMost(buf.size)
        val pcm = if (cut > 0) buf.copyOf(buf.size - cut) else buf
        // 발화 길이 = 첫 말소리 프레임 ~ 마지막 말소리 프레임(중간의 짧은 숨 고르기는 포함).
        val speechSpan = totalFrames - leadingSilence - silenceFrames
        val ev = if (speechSpan >= DiveAudioRules.MIN_SPEECH_FRAMES) {
            lastPcm = pcm
            DiveAudioRules.VadEvent.SPEECH_END
        } else {
            lastPcm = null
            DiveAudioRules.VadEvent.TOO_SHORT
        }
        inSpeech = false
        speechFrames = 0
        silenceFrames = 0
        totalFrames = 0
        leadingSilence = 0
        preroll.clear()
        utterance = null
        return ev
    }

    private fun adaptNoise(db: Double, alpha: Double) {
        noiseDb += alpha * (db - noiseDb)
        if (noiseDb > DiveAudioRules.NOISE_MAX_DB) noiseDb = DiveAudioRules.NOISE_MAX_DB
        if (noiseDb < DiveAudioRules.NOISE_INIT_DB) noiseDb = DiveAudioRules.NOISE_INIT_DB
    }

    private fun pushPreroll(frame: ShortArray) {
        preroll.addLast(frame)
        while (preroll.size > DiveAudioRules.PREROLL_FRAMES) preroll.removeFirst()
    }
}
