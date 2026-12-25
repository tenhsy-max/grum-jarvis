package com.ultron.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.media.AudioAttributes
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.webkit.WebView
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

@InvokeArg
class ListenArgs {
    var lang: String = "en-US"
    // full-duplex: partial words while the user is still speaking (barge-in before the sentence ends)
    var onPartial: Channel? = null
}

@InvokeArg
class SpeakArgs {
    var text: String = ""
    var lang: String = "en-US"
    // voice attributes from Settings (persona/tone → rate, pitch)
    var rate: Float = 1.0f
    var pitch: Float = 1.0f
}

@InvokeArg
class QrArgs {
    var gray: String = "" // base64, one brightness byte per pixel
    var width: Int = 0
}

/**
 * The phone's own ears and voice for the Ultron HUD (Android's WebView has no
 * Web Speech API). listen: one sentence via SpeechRecognizer. speak: Android
 * TextToSpeech, resolved when the sentence finishes. stop: cut both off.
 * qr: the text of a QR code in one camera picture (Android's web BarcodeDetector
 * needs a Google module many phones lack, and then silently finds nothing).
 * Nothing here talks to the network itself; Android's recognizer may.
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class VoicePlugin(private val activity: Activity) : Plugin(activity) {
    private var recognizer: SpeechRecognizer? = null
    private var pending: Invoke? = null // the listen call still waiting for a sentence
    private var disconnects = 0 // error 11s in a row, without a sentence in between
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var ttsInitFailed = false
    private var ttsInitError: String? = null
    private val ui = Handler(Looper.getMainLooper())
    private val speaking = ConcurrentHashMap<String, Invoke>()

    override fun load(webView: WebView) {
        tts = TextToSpeech(activity) { status ->
            if (status != TextToSpeech.SUCCESS) {
                ttsReady = false
                ttsInitFailed = true
                ttsInitError = "이 휴대폰의 음성 합성(TTS)을 켤 수 없어요. Android 설정 → 텍스트 음성 변환에서 엔진을 켜 주세요."
                return@TextToSpeech
            }
            ttsReady = true
            tts?.let { t ->
                // Speak through the media stream as speech, not as a ringtone or alarm.
                t.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                // Korean is the app's default: aim the engine at ko-KR as soon as it is up.
                applyLanguage(t, "ko-KR")
                t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String) {}
                    override fun onDone(id: String) { speaking.remove(id)?.resolve() }
                    override fun onError(id: String, errorCode: Int) { speaking.remove(id)?.reject(onErrorText(errorCode)) }
                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String) { speaking.remove(id)?.reject(onErrorText(TextToSpeech.ERROR)) }
                    override fun onStop(id: String, interrupted: Boolean) { speaking.remove(id)?.resolve() }
                })
            }
        }
    }

    private fun onErrorText(code: Int) = "음성(TTS)을 재생하지 못했어요 (오류 $code)."

    private fun langAvailable(result: Int): Boolean =
        result != TextToSpeech.LANG_MISSING_DATA && result != TextToSpeech.LANG_NOT_SUPPORTED

    /**
     * Makes `t` speak `lang` (ko-KR, en-US, …). Returns null when the phone has that
     * language, or a short Korean message telling the user what to install.
     */
    private fun applyLanguage(t: TextToSpeech, lang: String): String? {
        val locale = Locale.forLanguageTag(lang.ifBlank { "ko-KR" })
        if (langAvailable(t.setLanguage(locale))) return null
        // Some engines only offer a regional voice (e.g. ko_KR): pick it from the engine's voice list.
        val voices = try { t.voices } catch (_: Exception) { null }
        val voice = voices?.firstOrNull { it.locale.language.equals(locale.language, true) && it.locale.country.equals(locale.country, true) }
            ?: voices?.firstOrNull { it.locale.language.equals(locale.language, true) }
        if (voice != null && t.setVoice(voice) == TextToSpeech.SUCCESS && langAvailable(t.setLanguage(voice.locale))) return null
        val name = if (locale.language == "ko") "한국어" else locale.getDisplayName(locale)
        return "이 휴대폰에 $name 음성이 설치돼 있지 않아요. Android 설정 → 텍스트 음성 변환에서 음성 데이터를 설치해 주세요."
    }

    @Command
    fun listen(invoke: Invoke) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "micAnswered")
            return
        }
        startListening(invoke)
    }

    @PermissionCallback
    private fun micAnswered(invoke: Invoke) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(invoke)
        else invoke.reject("Microphone permission denied")
    }

    private fun startListening(invoke: Invoke) {
        val args = invoke.parseArgs(ListenArgs::class.java)
        MainActivity.listening = true // 퀵타일이 '듣는 중'으로 보이게
        activity.runOnUiThread {
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) {
                invoke.reject("This phone has no speech recognizer")
                return@runOnUiThread
            }
            if (pending != null) {
                recognizer?.cancel()
                answer(pending, "") // a newer listen replaces it
            }
            pending = invoke
            begin(invoke, args.lang, args.onPartial)
        }
    }

    /** Resolve a waiting listen once with what was heard ("" means listen again). */
    private fun answer(invoke: Invoke?, text: String) {
        if (invoke == null || pending !== invoke) return
        pending = null
        disconnects = 0
        val out = JSObject()
        out.put("text", text)
        invoke.resolve(out)
    }

    private fun fail(invoke: Invoke, error: Int) {
        if (pending !== invoke) return
        pending = null
        invoke.reject(if (error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED) "Your phone's speech service isn't answering. Tap the core to try again." else "Speech recognizer error $error")
    }

    // One recognizer, reused. Destroying and re-binding it for every sentence makes some
    // phones' recognition service drop the connection: error 11, ERROR_SERVER_DISCONNECTED.
    private fun begin(invoke: Invoke, lang: String, onPartial: Channel? = null) {
        if (pending !== invoke) return // stopped or replaced while waiting to retry
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(activity).also { recognizer = it }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                answer(invoke, results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: "")
            }
            override fun onError(error: Int) {
                // A dropped recognizer may send more errors after its first: those are not about the new one.
                if (pending !== invoke || recognizer !== r) return
                when (error) {
                    // silence, nothing matched, or cut off by stop: just listen again
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
                    SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> answer(invoke, "")
                    // The recognition service went away (seen on an Honor and a Pixel 11, also while
                    // nobody speaks): start over with a fresh one, a few times, slower each time: a new
                    // connection made while the old one still closes is dropped with it.
                    SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> {
                        recognizer?.destroy()
                        recognizer = null
                        if (++disconnects <= 3) {
                            Handler(Looper.getMainLooper()).postDelayed({ begin(invoke, lang, onPartial) }, 1_000L * disconnects)
                        } else {
                            disconnects = 0
                            fail(invoke, error)
                        }
                    }
                    else -> fail(invoke, error)
                }
            }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {
                // Full duplex: pass the words along as they arrive, without finishing this listen.
                // The HUD decides whether it is the user talking over the voice or its own echo.
                if (onPartial == null || pending !== invoke) return
                val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
                if (text.isNotEmpty()) onPartial.send(JSObject().apply { put("text", text) })
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, onPartial != null)
        })
    }

    @Command
    fun speak(invoke: Invoke) {
        val args = invoke.parseArgs(SpeakArgs::class.java)
        speakWhenReady(invoke, args, 0)
    }

    /** The engine starts a moment after the app opens: wait briefly instead of failing at once. */
    private fun speakWhenReady(invoke: Invoke, args: SpeakArgs, attempt: Int) {
        val t = tts
        if (t == null || !ttsReady) {
            if (!ttsInitFailed && attempt < 30) {
                ui.postDelayed({ speakWhenReady(invoke, args, attempt + 1) }, 100)
                return
            }
            invoke.reject(ttsInitError ?: "음성(TTS)이 아직 준비되지 않았어요. 잠시 후 다시 말해 보세요.")
            return
        }
        val text = args.text.trim()
        if (text.isEmpty()) {
            invoke.resolve()
            return
        }
        applyLanguage(t, args.lang)?.let {
            invoke.reject(it)
            return
        }
        // Voice attributes from Settings: clamp to what Android TTS accepts.
        t.setSpeechRate(args.rate.coerceIn(0.5f, 2.0f))
        t.setPitch(args.pitch.coerceIn(0.5f, 2.0f))
        val id = UUID.randomUUID().toString()
        speaking[id] = invoke
        val result = t.speak(text.take(3500), TextToSpeech.QUEUE_ADD, null, id)
        if (result == TextToSpeech.ERROR) speaking.remove(id)?.reject(onErrorText(result))
    }

    /** Stop the voice only (barge-in): the recognizer keeps listening to the new sentence. */
    @Command
    fun hush(invoke: Invoke) {
        tts?.stop()
        speaking.values.forEach { it.resolve() }
        speaking.clear()
        invoke.resolve()
    }

    /** 퀵타일·바탕화면 오브가 남긴 "바로 듣기" 신호를 한 번만 돌려준다. */
    @Command
    fun launch(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("listen", MainActivity.takePendingListen()) })
    }

    @Command
    fun stop(invoke: Invoke) {
        MainActivity.listening = false
        activity.runOnUiThread {
            recognizer?.cancel()
            answer(pending, "") // the page stops waiting too
        }
        tts?.stop()
        speaking.values.forEach { it.resolve() }
        speaking.clear()
        invoke.resolve()
    }

    @Command
    fun qr(invoke: Invoke) {
        val args = invoke.parseArgs(QrArgs::class.java)
        val gray = Base64.decode(args.gray, Base64.DEFAULT)
        val w = args.width
        if (w <= 0 || gray.size < w || gray.size > 4_000_000) return invoke.reject("Bad picture")
        val h = gray.size / w
        val out = JSObject()
        val picture = PlanarYUVLuminanceSource(gray, w, h, 0, 0, w, h, false)
        out.put("text", try {
            QRCodeReader().decode(BinaryBitmap(HybridBinarizer(picture))).text
        } catch (_: ReaderException) {
            "" // no code in this picture
        })
        invoke.resolve(out)
    }

    override fun onDestroy() {
        recognizer?.destroy()
        tts?.shutdown()
        super.onDestroy()
    }
}
