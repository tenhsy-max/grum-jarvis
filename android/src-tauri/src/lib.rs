//! Open Ultron for Android. The HUD (frontend/) does the work; this shell adds
//! the phone's own speech recognizer and voice (VoicePlugin.kt), since Android's
//! WebView has no Web Speech API.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;

fn voice<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ultronvoice")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ultron.phone", "VoicePlugin")?;
            Ok(())
        })
        .build()
}

/// The phone's own brain: Gemma on the phone, and AI services a web page can't call.
fn brain<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ultronbrain")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ultron.phone", "BrainPlugin")?;
            Ok(())
        })
        .build()
}

/// Pilot: does things in other apps for you, once Android's Accessibility switch is on.
fn pilot<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ultronpilot")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ultron.phone", "PilotPlugin")?;
            Ok(())
        })
        .build()
}

/// 🪂 구름 다이브: 말로 다른 앱을 조종하는 접근성 서비스(DiveService.kt)를 HUD 에서 켜고 끈다.
fn dive<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ultrondive")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ultron.phone", "DivePlugin")?;
            Ok(())
        })
        .build()
}

/// Instant commands that need no AI: open an app, alarms, timers, music, volume, flashlight.
fn command<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ultroncommand")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ultron.phone", "CommandPlugin")?;
            Ok(())
        })
        .build()
}

/// 화면 분석: 다른 앱에 보이는 화면을 MediaProjection으로 한 장 찍는다 (ScreenCapturePlugin.kt).
fn screen<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ultronscreen")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ultron.phone", "ScreenCapturePlugin")?;
            Ok(())
        })
        .build()
}

/// 원탭 인앱 업데이트: 공개 릴리스 APK를 내려받아 시스템 설치 창을 연다 (AppUpdatePlugin.kt).
fn update<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ultronupdate")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.ultron.phone", "AppUpdatePlugin")?;
            Ok(())
        })
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(voice())
        .plugin(brain())
        .plugin(pilot())
        .plugin(dive())
        .plugin(command())
        .plugin(screen())
        .plugin(update())
        .run(tauri::generate_context!())
        .expect("error while running Ultron");
}
