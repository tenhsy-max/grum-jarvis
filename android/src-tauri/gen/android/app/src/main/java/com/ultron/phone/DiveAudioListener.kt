package com.ultron.phone

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Process
import android.os.SystemClock
import android.util.Base64
import java.net.HttpURLConnection
import java.net.URL

/**
 * 🎙️ 구름 다이브 듣기 — AudioRecord(16kHz 모노 PCM16) 연속 스트림 + RMS VAD + 구름(clover) 무료 받아쓰기.
 *
 * SpeechRecognizer 는 듣기를 시작·끝낼 때마다 삼성 One UI 에서 시스템 삑 소리를 냈어요(2026-12-26 실기기 확정).
 * AudioRecord 는 소리 없이 조용히 마이크만 읽어요.
 *  - 캡처 스레드("grum-dive-audio")가 20ms 프레임([DiveAudioRules.FRAME_SAMPLES])을 계속 읽어 [DiveAudioVad] 에 넘겨요.
 *  - 말소리가 시작되면 onSpeechStart, 한 발화가 끝나면 그 구간만 in-memory WAV 로 만들어(메모리에만 — 파일로 저장 안 함)
 *    구름 서버의 기존 무료 창구 `POST {base}/transcribe` (Authorization: Bearer 열쇠)로 보내고, 받아쓴 글자를 onTranscript 로 넘겨요.
 *  - TTS 가 말하는 중(isSpeaking)에는 프레임을 버리고 VAD 를 다시 워밍업해 자기 목소리 에코를 막아요.
 *    말이 끝난 뒤 [DiveAudioRules.SPEECH_RESUME_MS] 동안은 목소리 꼬리를 기다려요.
 *  - 받아쓰기가 일시로 실패하면(네트워크·429 한도) [DiveAudioRules.sttBackoffMs] 만큼 쉬었다가 다시 보내요 — 폭주하는 재시도 루프는 없어요.
 *  - 마이크 권한 없음·열쇠 거부처럼 다시 해도 소용없는 문제만 onFatal 로 알려요(서비스가 다이브를 멈춰요).
 *  - 열쇠·소리·받아쓴 글자는 로그에 남기지 않아요.
 */
class DiveAudioListener(
    private val context: Context,
    private val config: () -> LiveCloverStore.Config?,
    private val isSpeaking: () -> Boolean,
    private val onSpeechStart: () -> Unit,
    private val onTranscript: (String) -> Unit,
    private val onNotice: (String) -> Unit,
    private val onFatal: (String) -> Unit,
) {
    @Volatile private var running = false
    private var record: AudioRecord? = null
    private var thread: Thread? = null
    @Volatile private var lastSpeakingAt = 0L
    @Volatile private var resumeAt = 0L
    @Volatile private var cooldownUntil = 0L
    private var fails = 0
    private var noticePending = false

    fun isRunning(): Boolean = running

    /** 마이크를 열고 캡처 스레드를 시작해요. 이미 들고 있으면 true. 권한·마이크가 없으면 onFatal 뒤 false. */
    fun start(): Boolean {
        if (running) return true
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            onFatal("마이크 권한이 없어서 다이브 듣기를 멈췄어. 앱을 열어 마이크를 허용해 줘.")
            return false
        }
        val min = AudioRecord.getMinBufferSize(
            DiveAudioRules.SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        if (min <= 0) {
            onFatal("마이크를 열지 못해서 다이브 듣기를 멈췄어.")
            return false
        }
        val rec = openRecord(maxOf(min, DiveAudioRules.FRAME_BYTES * 8))
        if (rec == null) {
            onFatal("마이크를 열지 못해서 다이브 듣기를 멈췄어.")
            return false
        }
        record = rec
        lastSpeakingAt = 0L
        resumeAt = 0L
        running = true
        val t = Thread({ loop(rec) }, "grum-dive-audio")
        thread = t
        t.start()
        return true
    }

    /** 음성 인식용 소스(VOICE_RECOGNITION)를 먼저, 안 되면 MIC. */
    private fun openRecord(buf: Int): AudioRecord? {
        for (src in intArrayOf(MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC)) {
            val rec = runCatching {
                AudioRecord(
                    src,
                    DiveAudioRules.SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    buf,
                )
            }.getOrNull() ?: continue
            if (rec.state == AudioRecord.STATE_INITIALIZED) return rec
            runCatching { rec.release() }
        }
        return null
    }

    /** 듣기를 멈추고 마이크를 놓아요. 두 번 불러도 안전해요. */
    fun stop() {
        if (!running && thread == null && record == null) return
        running = false
        val rec = record
        record = null
        runCatching { rec?.stop() }
        runCatching { rec?.release() }
        val t = thread
        thread = null
        if (t != null && t !== Thread.currentThread()) runCatching { t.join(600) }
    }

    private fun loop(rec: AudioRecord) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val vad = DiveAudioVad()
        val frame = ShortArray(DiveAudioRules.FRAME_SAMPLES)
        val started = runCatching { rec.startRecording() }.isSuccess &&
            rec.recordingState == AudioRecord.RECORDSTATE_RECORDING
        if (!started) {
            running = false
            onFatal("마이크를 켜지 못해서 다이브 듣기를 멈췄어.")
            return
        }
        while (running) {
            val n = runCatching { rec.read(frame, 0, frame.size) }.getOrDefault(AudioRecord.ERROR)
            if (!running) break
            if (n <= 0) {
                if (n == AudioRecord.ERROR_INVALID_OPERATION || n == AudioRecord.ERROR_BAD_VALUE || n == AudioRecord.ERROR_DEAD_OBJECT) {
                    sleep(40)
                }
                continue
            }
            val now = SystemClock.elapsedRealtime()
            // TTS 로 말하는 중 — 프레임을 버리고 VAD 를 다시 워밍업해요(자기 목소리 에코 방지).
            if (isSpeaking()) {
                lastSpeakingAt = now
                vad.reset()
                continue
            }
            // TTS 가 끝난 직후 목소리 꼬리가 남아 있을 수 있어요.
            if (lastSpeakingAt > 0L && now - lastSpeakingAt < DiveAudioRules.SPEECH_RESUME_MS) {
                vad.reset()
                continue
            }
            if (now < resumeAt) {
                vad.reset()
                continue
            }
            when (vad.feed(frame, n)) {
                DiveAudioRules.VadEvent.SPEECH_START -> if (running) onSpeechStart()
                DiveAudioRules.VadEvent.SPEECH_END -> {
                    val pcm = vad.takePcm()
                    if (pcm == null || pcm.isEmpty()) continue
                    transcribe(DiveAudioRules.wavFromPcm(pcm))
                    if (!running) break
                    drain(rec) // 받아쓰는 동안 AudioRecord 버퍼에 쌓인 소리는 버려요
                    vad.reset()
                    resumeAt = SystemClock.elapsedRealtime() + DiveAudioRules.STT_SETTLE_MS
                }
                DiveAudioRules.VadEvent.TOO_SHORT -> { /* 0.35초보다 짧은 소리는 그냥 버려요 */ }
                DiveAudioRules.VadEvent.NONE -> {}
            }
        }
        runCatching { rec.stop() }
    }

    /** 받아쓰는 동안 쌓인 버퍼를 비워요(다음에 옛 소리를 다시 듣지 않게). */
    private fun drain(rec: AudioRecord) {
        val buf = ShortArray(DiveAudioRules.FRAME_SAMPLES)
        var guard = 0
        while (running && guard++ < 200) {
            val n = runCatching { rec.read(buf, 0, buf.size, AudioRecord.READ_NON_BLOCKING) }.getOrDefault(0)
            if (n <= 0) break
        }
    }

    /** 한 발화(WAV)를 구름 서버 무료 받아쓰기 창구로 보내요. 받아쓴 글이 있으면 onTranscript 로 넘겨요. */
    private fun transcribe(wav: ByteArray) {
        val now = SystemClock.elapsedRealtime()
        if (now < cooldownUntil) {
            if (noticePending) {
                noticePending = false
                onNotice("받아쓰기가 잠시 쉬는 중이야. 조금 뒤에 다시 말해 줘.")
            }
            return
        }
        val cfg = config()
        val url = DiveAudioRules.sttUrl(cfg?.base)
        if (cfg == null || cfg.key.isBlank() || url == null) {
            running = false
            onFatal("구름 열쇠가 없어서 말 받아쓰기를 못 해. 앱 설정에서 구름 열쇠를 확인해 줘.")
            return
        }
        val body = DiveAudioRules.sttRequestBody(Base64.encodeToString(wav, Base64.NO_WRAP), "ko")
        var c: HttpURLConnection? = null
        try {
            c = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = DiveAudioRules.STT_CONNECT_TIMEOUT_MS
                readTimeout = DiveAudioRules.STT_READ_TIMEOUT_MS
                doOutput = true
                instanceFollowRedirects = false // 열쇠가 다른 곳으로 가지 않게
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Authorization", "Bearer " + cfg.key)
            }
            c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            val input = if (code >= 400) c.errorStream else c.inputStream
            val text = input?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
            if (code == 401 || code == 403) {
                running = false
                onFatal("구름 열쇠를 받아들이지 않았어 ($code). 앱 설정에서 열쇠를 확인해 줘.")
                return
            }
            if (code >= 400) {
                fails++
                cooldownUntil = SystemClock.elapsedRealtime() + DiveAudioRules.sttBackoffMs(fails)
                val err = DiveAudioRules.parseSttError(text)
                if (err == "transcribe_limit") {
                    noticePending = false
                    onNotice("오늘 무료 받아쓰기 한도를 다 썼어. 잠시 뒤에 다시 시도할게.")
                } else if (fails == 1) {
                    noticePending = true
                    onNotice("받아쓰기가 잠시 안 돼. 조금 뒤에 다시 들을게.")
                } else {
                    noticePending = true
                }
                return
            }
            fails = 0
            val t = DiveAudioRules.parseTranscript(text)
            if (t.isNotEmpty()) onTranscript(t)
        } catch (_: Exception) {
            fails++
            cooldownUntil = SystemClock.elapsedRealtime() + DiveAudioRules.sttBackoffMs(fails)
            if (fails == 1) {
                noticePending = true
                onNotice("구름 서버에 연결이 안 돼서 받아쓰기를 잠시 건너뛸게.")
            } else {
                noticePending = true
            }
        } finally {
            runCatching { c?.disconnect() }
        }
    }

    private fun sleep(ms: Long) {
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
        }
    }
}
