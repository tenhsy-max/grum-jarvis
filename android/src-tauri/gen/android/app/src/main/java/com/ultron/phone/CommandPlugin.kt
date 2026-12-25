package com.ultron.phone

import android.app.Activity
import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.AlarmClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.KeyEvent
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.roundToInt

@InvokeArg
class CommandArgs {
    var action: String = ""
    var text: String = ""
    var number: Int = -1
    var hour: Int = -1
    var minute: Int = -1
}

@InvokeArg
class LookupArgs {
    var kind: String = ""
    var query: String = ""
}

@InvokeArg
class OrbArgs {
    var action: String = "status" // status | on | off | permission | roaming
    var roaming: Boolean = true // action = "roaming"일 때의 값
}

/**
 * The instant commands (frontend/src/lib/commands.ts), with what every app may do: no permission is
 * asked for. Media keys and volume are adapted from Vikas Kashyap's Ultron phone app (Player.kt).
 */
@TauriPlugin
class CommandPlugin(private val activity: Activity) : Plugin(activity) {
    private val work = Executors.newSingleThreadExecutor()
    private val audio get() = activity.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    @Command
    fun run(invoke: Invoke) {
        val a = invoke.parseArgs(CommandArgs::class.java)
        val said = try { act(a) } catch (_: ActivityNotFoundException) { if (a.action in CLOCK) "시계 앱이 그 설정을 허용하지 않아요. 직접 맞춰 주세요." else null }
            catch (_: SecurityException) { "휴대폰이 허용하지 않았어요." }
        val answer = { text: String? -> invoke.resolve(JSObject().apply { if (text != null) put("said", text) }) }
        val sound = when (a.action) { "play", "next", "previous" -> true; "pause" -> false; else -> null }
        if (said == null || sound == null || said == SILENT) return answer(said)
        // A music app may ignore the key, or none may be open: say what really happened.
        Handler(Looper.getMainLooper()).postDelayed({ answer(if (audio.isMusicActive == sound) said else if (sound) "재생이 시작되지 않았어요. 음악 앱을 먼저 열어 주세요." else "아직 재생 중이에요. 그 앱에서 멈춰 주세요.") }, 1500)
    }

    /** A search page or news feed for frontend/src/lib/skills.ts. Only these two addresses, and no redirects: a web page can't send Ultron anywhere. */
    @Command
    fun lookup(invoke: Invoke) {
        val a = invoke.parseArgs(LookupArgs::class.java)
        val base = LOOKUPS[a.kind] ?: return invoke.reject("Unknown lookup")
        val india = Locale.getDefault().country == "IN"
        val where = if (a.kind == "news") (if (india) "&hl=en-IN&gl=IN&ceid=IN:en" else "&hl=en-US&gl=US&ceid=US:en") else ""
        val url = if (a.kind == "news" && a.query.isBlank()) "https://news.google.com/rss?${where.drop(1)}" else base + Uri.encode(a.query.take(200)) + where
        work.execute {
            var c: HttpURLConnection? = null
            try {
                c = URL(url).openConnection() as HttpURLConnection
                c.instanceFollowRedirects = false
                c.connectTimeout = 6_000
                c.readTimeout = 8_000
                c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36")
                if (c.responseCode != 200) throw IOException("HTTP ${c.responseCode}")
                val page = c.inputStream.reader().use { r ->
                    val out = StringBuilder()
                    val part = CharArray(8192)
                    while (out.length < 400_000) { val n = r.read(part); if (n < 0) break; out.append(part, 0, n) }
                    out.toString()
                }
                invoke.resolve(JSObject().apply { put("page", page) })
            } catch (e: Exception) {
                invoke.reject("lookup failed: ${e.message}")
            } finally {
                c?.disconnect()
            }
        }
    }

    /** What Ultron says (in Korean), or null when this phone can't: the sentence then goes to the AI. */
    private fun act(a: CommandArgs): String? = when (a.action) {
        "open" -> open(a.text)
        "settings" -> PAGES[a.text]?.let { go(Intent(it)); "설정을 열었어요." }
        "alarm" -> if (a.hour !in 0..23 || a.minute !in 0..59) null else {
            go(Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, a.hour).putExtra(AlarmClock.EXTRA_MINUTES, a.minute)
                .putExtra(AlarmClock.EXTRA_MESSAGE, a.text.take(60)).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            "${clockKo(a.hour, a.minute)}에 알람을 맞췄어요."
        }
        "timer" -> if (a.number !in 1..86400) null else {
            countdown(a.number, "")?.let { "시계 앱이 타이머를 받지 않아서 대신 $it 알람으로 맞췄어요." } ?: "타이머를 시작했어요: ${spanKo(a.number)}."
        }
        "remindat" -> if (a.hour !in 0..23 || a.minute !in 0..59 || a.text.isBlank()) null else {
            go(Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, a.hour).putExtra(AlarmClock.EXTRA_MINUTES, a.minute)
                .putExtra(AlarmClock.EXTRA_MESSAGE, a.text.take(100)).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            "${clockKo(a.hour, a.minute)}에 “${a.text}” 알림을 맞췄어요. 시계 앱에 있어요."
        }
        "remindin" -> if (a.number !in 1..86400 || a.text.isBlank()) null else {
            val at = countdown(a.number, a.text.take(100))
            "알림을 맞췄어요: ${if (at == null) "${spanKo(a.number)} 뒤" else "$at"} · “${a.text}”. 시계 앱에 있어요."
        }
        "pause" -> if (!audio.isMusicActive) SILENT else { key(KeyEvent.KEYCODE_MEDIA_PAUSE); "음악을 멈췄어요." }
        "play" -> { key(KeyEvent.KEYCODE_MEDIA_PLAY); "음악을 재생했어요." }
        "next" -> { key(KeyEvent.KEYCODE_MEDIA_NEXT); "다음 곡으로 넘겼어요." }
        "previous" -> { key(KeyEvent.KEYCODE_MEDIA_PREVIOUS); "이전 곡으로 돌아갔어요." }
        "louder" -> { audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI); "소리를 키웠어요." }
        "quieter" -> { audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI); "소리를 줄였어요." }
        "volume" -> if (a.number !in 0..100) null else volume(a.number)
        "torch" -> torch(a.number == 1)
        "battery" -> battery()
        // The dialer opens with the number: you press call.
        "call" -> if (!Regex("""\+?\d{3,15}""").matches(a.text)) null else { go(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", a.text, null))); "전화 앱을 열었어요. 통화 버튼을 누르면 돼요." }
        "playthis" -> play(a.text.take(100))
        else -> null
    }

    /** 바탕화면 오브(OrbOverlayService.kt): status | on | off | permission(Android 설정 열기) | roaming(배회 켜기/끄기). 키는 없다. */
    @Command
    fun orb(invoke: Invoke) {
        val a = invoke.parseArgs(OrbArgs::class.java)
        val obj = { on: Boolean, perm: Boolean ->
            JSObject().apply {
                put("on", on)
                put("permission", perm)
                put("roaming", OrbOverlayService.isRoaming(activity))
            }
        }
        val state = {
            invoke.resolve(obj(OrbOverlayService.on, OrbOverlayService.canDraw(activity)))
        }
        when (a.action) {
            "on" -> {
                if (OrbOverlayService.canDraw(activity)) {
                    OrbOverlayService.start(activity)
                    invoke.resolve(obj(true, true))
                } else state()
            }
            "off" -> {
                OrbOverlayService.stop(activity)
                state()
            }
            "permission" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    runCatching { go(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${activity.packageName}"))) }
                }
                state()
            }
            "roaming" -> {
                OrbOverlayService.setRoaming(activity, a.roaming)
                state()
            }
            else -> state()
        }
    }

    /** Starts a timer. Samsung's clock takes none from other apps: then it sets an alarm, and gives its time. */
    private fun countdown(seconds: Int, label: String): String? {
        try {
            go(Intent(AlarmClock.ACTION_SET_TIMER).putExtra(AlarmClock.EXTRA_LENGTH, seconds).putExtra(AlarmClock.EXTRA_MESSAGE, label.ifEmpty { null }).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            return null
        } catch (e: ActivityNotFoundException) {
            val (hour, minute) = alarmFor(Calendar.getInstance(), seconds) ?: throw e
            go(Intent(AlarmClock.ACTION_SET_ALARM).putExtra(AlarmClock.EXTRA_HOUR, hour).putExtra(AlarmClock.EXTRA_MINUTES, minute)
                .putExtra(AlarmClock.EXTRA_MESSAGE, label.ifEmpty { null }).putExtra(AlarmClock.EXTRA_SKIP_UI, true))
            return clockKo(hour, minute)
        }
    }

    private fun go(intent: Intent) = activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    /** Only an app whose name is that, or starts with it: "open the door" is not for us. */
    private fun open(name: String): String? {
        val pm = activity.packageManager
        val want = name.trim().lowercase()
        if (want.length < 2) return null
        val apps = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.loadLabel(pm).toString() to it.activityInfo.packageName }
        val (label, id) = apps.firstOrNull { it.first.lowercase() == want } ?: apps.filter { it.first.lowercase().startsWith("$want ") }.minByOrNull { it.first.length } ?: return null
        go(pm.getLaunchIntentForPackage(id) ?: return null)
        return "${label} 앱을 열었어요."
    }

    private fun key(code: Int) {
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
    }

    private fun volume(percent: Int): String {
        val most = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, (percent * most / 100.0).roundToInt().coerceAtLeast(if (percent > 0) 1 else 0), AudioManager.FLAG_SHOW_UI)
        return if (percent == 0) "음소거했어요." else "볼륨을 $percent%로 맞췄어요."
    }

    private fun torch(on: Boolean): String {
        val cameras = activity.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val none = "이 휴대폰에는 손전등이 없어요."
        return try {
            val id = cameras.cameraIdList.firstOrNull { cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true } ?: return none
            cameras.setTorchMode(id, on)
            if (on) "손전등을 켰어요." else "손전등을 껐어요."
        } catch (_: Exception) {
            "카메라를 쓰고 있어서 손전등을 켤 수 없어요."
        }
    }

    private fun battery(): String {
        val b = activity.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        return "배터리가 ${b.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)}% 남았어요${if (b.isCharging) ", 충전 중이에요" else ""}."
    }

    /** Your music app plays it; without one that takes a search, YouTube shows it. */
    private fun play(what: String): String? {
        if (what.isBlank()) return null
        val ask = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).putExtra(SearchManager.QUERY, what).putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
        return try {
            // With several music apps and no favourite, Android asks which one.
            val asks = activity.packageManager.resolveActivity(ask, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName == "android"
            go(ask)
            if (asks) "재생할 앱을 골라 주세요." else "$what 재생을 시작했어요."
        } catch (_: ActivityNotFoundException) {
            go(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/results?search_query=${Uri.encode(what)}")))
            "유튜브에서 $what 찾아 드렸어요."
        }
    }

    companion object {
        private val LOOKUPS = mapOf("web" to "https://html.duckduckgo.com/html/?q=", "news" to "https://news.google.com/rss/search?q=")
        private const val SILENT = "재생 중인 음악이 없어요."
        private val PAGES = mapOf(
            "main" to Settings.ACTION_SETTINGS, "wifi" to Settings.ACTION_WIFI_SETTINGS, "bluetooth" to Settings.ACTION_BLUETOOTH_SETTINGS,
            "display" to Settings.ACTION_DISPLAY_SETTINGS, "sound" to Settings.ACTION_SOUND_SETTINGS, "battery" to Intent.ACTION_POWER_USAGE_SUMMARY,
            "storage" to Settings.ACTION_INTERNAL_STORAGE_SETTINGS, "apps" to Settings.ACTION_APPLICATION_SETTINGS,
            "location" to Settings.ACTION_LOCATION_SOURCE_SETTINGS, "notifications" to "android.settings.ALL_APPS_NOTIFICATION_SETTINGS",
        )

        fun clock(h: Int, m: Int) = "${if (h % 12 == 0) 12 else h % 12}:${"%02d".format(m)} ${if (h < 12) "AM" else "PM"}"

        /** 한국어 시각: "오후 7시 30분" */
        fun clockKo(h: Int, m: Int) = "${if (h < 12) "오전" else "오후"} ${if (h % 12 == 0) 12 else h % 12}시 ${m}분"

        fun span(s: Int): String = listOf(s / 3600 to "hour", s / 60 % 60 to "minute", s % 60 to "second")
            .filter { it.first > 0 }.joinToString(" ") { "${it.first} ${it.second}${if (it.first == 1) "" else "s"}" }

        /** 한국어 길이: "1시간 30분", "45초" */
        fun spanKo(s: Int): String = listOf(s / 3600 to "시간", s / 60 % 60 to "분", s % 60 to "초")
            .filter { it.first > 0 }.joinToString(" ") { "${it.first}${it.second}" }
    }
}

private val CLOCK = setOf("alarm", "timer", "remindat", "remindin")

/** The alarm that stands in for a timer: whole minutes, never early. Null when an alarm can't: under a minute, or a day away. */
internal fun alarmFor(now: Calendar, seconds: Int): Pair<Int, Int>? {
    if (seconds !in 60..86_000) return null
    val at = (now.clone() as Calendar).apply { add(Calendar.SECOND, seconds + 59) }
    return at.get(Calendar.HOUR_OF_DAY) to at.get(Calendar.MINUTE)
}
