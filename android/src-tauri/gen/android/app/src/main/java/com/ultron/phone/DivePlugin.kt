package com.ultron.phone

import android.app.Activity
import android.content.Intent
import android.provider.Settings
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class DiveStartArgs {
    var goal: String = ""
}

/**
 * 🪂 구름 다이브 다리 — 자비스 HUD(PhoneHud·UltronPage)가 다이브를 켜고 끄고 상태를 읽는다.
 * (plugin:ultrondive|state · allow · start · stop)
 *
 * - state: { ready(접근성 서비스가 붙어 있나) · active · phase · goal · last · numbers · sessionLeftMs }
 *   열쇠·화면 글자는 여기로 나오지 않는다.
 * - allow: Android 접근성 설정을 연다. '구름 자비스 다이브' 스위치는 주인이 직접 켠다.
 * - start: 목표가 비면 '무엇을 해 줄까요?' 하고 듣기부터, 있으면 그 목표로 바로.
 * - stop: 다이브를 멈추고 배지·번호표를 곧바로 내린다.
 *
 * 실제 화면 조종은 DiveService(접근성 서비스)가 하고, 이 플러그인은 상태·켜기·끄기만 맡는다.
 */
@TauriPlugin
class DivePlugin(private val activity: Activity) : Plugin(activity) {
    private fun stateObject() = JSObject().apply {
        put("ready", DiveService.ready())
        put("active", DiveService.isActive())
        put("phase", DiveService.phaseName())
        put("goal", DiveService.goalNow())
        put("last", DiveService.lastSaid())
        put("numbers", DiveService.numbersShowing())
        put("sessionLeftMs", DiveService.sessionLeftMs())
    }

    @Command
    fun state(invoke: Invoke) = invoke.resolve(stateObject())

    /** Android 의 접근성 설정 화면: '구름 자비스 다이브'를 켜는 것은 주인이 직접 해요. */
    @Command
    fun allow(invoke: Invoke) {
        try {
            activity.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Throwable) { }
        invoke.resolve()
    }

    @Command
    fun start(invoke: Invoke) {
        val a = invoke.parseArgs(DiveStartArgs::class.java)
        val ok = if (a.goal.isBlank()) DiveService.startReady() else DiveService.start(a.goal)
        if (!ok) return invoke.reject("off")
        invoke.resolve(stateObject())
    }

    @Command
    fun stop(invoke: Invoke) {
        DiveService.stop("다이브를 멈췄어.", flash = false)
        invoke.resolve(stateObject())
    }
}
