import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import diveSource from './dive.ts?raw';
import autoScanSource from './autoScan.ts?raw';
import nndSource from './nndBridge.ts?raw';
import houseSource from './houseDownload.ts?raw';
import diveServiceKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveService.kt?raw';
import diveRulesKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveRules.kt?raw';
import diveVisionKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveVision.kt?raw';
import diveXml from '../../../android/src-tauri/gen/android/app/src/main/res/xml/dive.xml?raw';
import manifestXml from '../../../android/src-tauri/gen/android/app/src/main/AndroidManifest.xml?raw';
import stringsXml from '../../../android/src-tauri/gen/android/app/src/main/res/values/strings.xml?raw';
import { allowDive, DIVE_OFF, diveState, diveStatusLine, diveTrigger, startDive, stopDive, toDiveState } from './dive';

beforeEach(() => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-A426N)' });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DivePlugin (plugin:ultrondive) 다리', () => {
  it('reads the state from the phone plugin', async () => {
    const fn = vi.fn().mockResolvedValue({ ready: true, active: true, phase: 'listening', goal: '', last: '다이브 모드', numbers: false, sessionLeftMs: 590000 });
    const s = await diveState(fn);
    expect(fn).toHaveBeenCalledWith('plugin:ultrondive|state');
    expect(s).toMatchObject({ ready: true, active: true, phase: 'listening', sessionLeftMs: 590000 });
  });

  it('starts with or without a goal, and stops', async () => {
    const fn = vi.fn().mockResolvedValue({ ready: true, active: true, phase: 'running', goal: '유튜브 켜줘' });
    expect((await startDive('유튜브 켜줘', fn)).goal).toBe('유튜브 켜줘');
    expect(fn).toHaveBeenCalledWith('plugin:ultrondive|start', { goal: '유튜브 켜줘' });
    await startDive('', fn);
    expect(fn).toHaveBeenLastCalledWith('plugin:ultrondive|start', { goal: '' });
    fn.mockResolvedValue({ ready: true, active: false, phase: 'off' });
    expect((await stopDive(fn)).active).toBe(false);
    expect(fn).toHaveBeenLastCalledWith('plugin:ultrondive|stop');
    await allowDive(fn);
    expect(fn).toHaveBeenLastCalledWith('plugin:ultrondive|allow');
  });

  it('returns the off state when access is off, the plugin is missing, or not on Android', async () => {
    const off = vi.fn().mockRejectedValue({ message: 'off' }); // DivePlugin.start rejects "off" when accessibility is off
    expect(await startDive('', off)).toEqual(DIVE_OFF);
    const boom = vi.fn().mockRejectedValue(new Error('plugin not found'));
    expect(await diveState(boom)).toEqual(DIVE_OFF);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
    const notPhone = vi.fn();
    expect(await diveState(notPhone)).toEqual(DIVE_OFF);
    expect(await startDive('x', notPhone)).toEqual(DIVE_OFF);
    expect(notPhone).not.toHaveBeenCalled();
  });

  it('sanitizes whatever the plugin returned', () => {
    expect(toDiveState(null)).toEqual(DIVE_OFF);
    expect(toDiveState({ ready: 1, active: 'yes', phase: 3, sessionLeftMs: '1' })).toEqual(DIVE_OFF);
    expect(toDiveState({ ready: true, active: true, phase: 'running', goal: 'g', last: 'l', numbers: true, sessionLeftMs: 10 })).toEqual({
      ready: true,
      active: true,
      phase: 'running',
      goal: 'g',
      last: 'l',
      numbers: true,
      sessionLeftMs: 10,
    });
  });
});

describe('diveTrigger (말에서 다이브 명령 읽기 — DiveRules 와 같은 규칙)', () => {
  it('hears the start word and the goal', () => {
    expect(diveTrigger('다이브')).toEqual({ kind: 'start', goal: '' });
    expect(diveTrigger('다이브 모드')).toEqual({ kind: 'start', goal: '' });
    expect(diveTrigger('구름 다이브')).toEqual({ kind: 'start', goal: '' });
    expect(diveTrigger('다이브 켜줘')).toEqual({ kind: 'start', goal: '' });
    expect(diveTrigger('다이브모드')).toEqual({ kind: 'start', goal: '' });
    expect(diveTrigger('다이브: 유튜브에서 재즈 틀어줘')).toEqual({ kind: 'start', goal: '유튜브에서 재즈 틀어줘' });
    expect(diveTrigger('다이브 설정에서 Wi-Fi 켜 줘')).toEqual({ kind: 'start', goal: '설정에서 Wi-Fi 켜 줘' });
  });

  it('hears the stop word', () => {
    for (const s of ['다이브 그만', '다이브 멈춰', '다이브 끝', '그만해', '멈춰', '정지']) expect(diveTrigger(s)).toEqual({ kind: 'stop' });
  });

  it('does not treat a plain noun as a command', () => {
    for (const s of ['다이브를 해줘', '다이브영상 틀어줘', '유튜브 켜줘', '안녕', '']) expect(diveTrigger(s)).toBeNull();
  });
});

describe('diveStatusLine', () => {
  it('tells what to say or where the stop badge is', () => {
    expect(diveStatusLine(DIVE_OFF)).toContain('접근성');
    expect(diveStatusLine({ ...DIVE_OFF, ready: true, active: true, phase: 'listening' })).toContain('듣는 중');
    expect(diveStatusLine({ ...DIVE_OFF, ready: true, active: true, phase: 'running', goal: '유튜브 켜줘' })).toContain('유튜브 켜줘');
  });
});

describe('old Android WebView (Galaxy A42 5G) safety', () => {
  it('never uses AbortSignal.any — PR #8 anySignal() is the only way', () => {
    expect(diveSource).not.toContain('AbortSignal.any');
    expect(autoScanSource).not.toContain('AbortSignal.any');
    expect(nndSource).not.toContain('AbortSignal.any');
    expect(houseSource).not.toContain('AbortSignal.any');
  });
});

describe('👁 Skydive급 비전 다이브 (DiveService.kt · DiveVision.kt)', () => {
  it('captures a 480px JPEG screenshot with API 30+ takeScreenshot and falls back safely', () => {
    expect(diveServiceKt).toContain('takeScreenshot(Display.DEFAULT_DISPLAY');
    expect(diveServiceKt).toContain('DiveVision.supportsScreenshot(Build.VERSION.SDK_INT)');
    expect(diveServiceKt).toContain('Bitmap.wrapHardwareBuffer');
    expect(diveServiceKt).toContain('Bitmap.CompressFormat.JPEG');
    expect(diveServiceKt).toContain('DiveVision.fitSize(');
    expect(diveServiceKt).toContain('DiveVision.acceptedImage(');
    // screenshot failure / timeout / old API → "" and the UI-tree loop keeps going (never throws)
    expect(diveServiceKt).toContain('catch (_: Throwable) {\n            ""\n        }');
    expect(diveServiceKt).toContain('latch.await(DiveVision.SCREENSHOT_TIMEOUT_MS');
    expect(diveVisionKt).toContain('const val SHOT_MAX_PX = 480');
    expect(diveVisionKt).toContain('const val MAX_IMAGE_CHARS = 900_000');
    expect(diveVisionKt).toContain('const val MIN_SDK = 30');
    expect(diveVisionKt).toContain('fun supportsScreenshot(sdkInt: Int): Boolean = sdkInt >= MIN_SDK');
    // the accessibility service declares the screenshot capability (API 30+)
    expect(diveXml).toContain('android:canTakeScreenshot="true"');
  });

  it('sends the image data URL next to the UI tree to POST {base}/v1/dive/step', () => {
    expect(diveServiceKt).toContain('if (shot.isNotEmpty()) put("image", shot)');
    expect(diveServiceKt).toContain('"data:image/jpeg;base64," + Base64.encodeToString');
    expect(diveServiceKt).toContain('val url = base.trimEnd(\'/\') + "/dive/step"');
    // the screenshot is taken before the request and the generation is re-checked before posting
    expect(diveServiceKt.indexOf('val shot = if (ds.hasPassword) "" else captureShot(g)')).toBeLessThan(diveServiceKt.indexOf('diveHttp(cfg.base, cfg.key, body)'));
    expect(diveServiceKt).toContain('val shot = if (ds.hasPassword) "" else captureShot(g)\n            if (!active || g != gen.get()) return');
    // a screen with a password field is never screenshotted
    expect(diveServiceKt).toContain('if (ds.hasPassword) "" else captureShot(g)');
  });

  it('keeps going on the server\'s "look" action instead of stopping (re-captures, bounded)', () => {
    const lookBranch = diveServiceKt.slice(diveServiceKt.indexOf('"look" ->'), diveServiceKt.indexOf('"wait" ->'));
    expect(lookBranch).toContain('DiveVision.onLook(looks');
    expect(lookBranch).toContain('DiveVision.LookAction.RECAPTURE ->');
    expect(lookBranch).toContain('continue');
    expect(lookBranch).not.toContain('"look" -> { enterStandby');
    expect(diveVisionKt).toContain('fun onLook(looks: Int, canCapture: Boolean): LookAction');
    expect(diveVisionKt).toContain('const val MAX_LOOK_RETRIES = 2');
  });

  it('auto-scrolls a bounded number of times when the target is not visible', () => {
    expect(diveServiceKt).toContain('DiveVision.isTargetMissing(r.optString("error", ""), q)');
    expect(diveServiceKt).toContain('DiveVision.shouldAutoScroll(autoScrolls)');
    expect(diveServiceKt).toContain('put("a", "scroll:auto")');
    expect(diveServiceKt).toContain('!ds.hasPassword && DiveVision.isTargetMissing');
    expect(diveVisionKt).toContain('const val MAX_AUTO_SCROLLS = 2');
  });

  it('preserves every PR #490 safety guarantee (blocked payments/passwords, stop badge cleanup, no ghost badges)', () => {
    for (const guard of [
      'fun stopFromHud()',
      'DiveSafety.isBlockedPackage(ds.pkg)',
      'DiveSafety.blockedWord(',
      'DiveSafety.isSensitive(',
      'DiveSafety.needsConfirm(label)',
      'if (n.pass) return "비밀번호 칸은 누르지 않을게"',
      'if (!ds.hasPassword && DiveVision.isTargetMissing',
    ]) {
      expect(diveServiceKt, guard).toContain(guard);
    }
    const stopFromHud = diveServiceKt.slice(diveServiceKt.indexOf('fun stopFromHud()'), diveServiceKt.indexOf('fun toggleNumbers()'));
    expect(stopFromHud).toContain('stop("다이브를 멈췄어.", flash = false)');
    expect(stopFromHud).toContain('DiveOverlay.dismissAll()');
    // interruption mid-loop: generation checks before acting and after the HTTP answer
    expect(diveServiceKt.match(/if \(!active \|\| g != gen\.get\(\)\) return/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(diveServiceKt).toContain('if (g != gen.get()) return');
    // the HUD stop badge stays reachable (numbers are placed with badgeSpots, avoiding the HUD)
    expect(diveServiceKt).toContain('DiveRules.badgeSpots(');
  });
});

describe('🔇 다이브 삑 소리 끄기 · 계속 음성 듣기 (DiveService.kt · DiveRules.kt)', () => {
  it('mutes only the chime streams (SYSTEM · NOTIFICATION · MUSIC) with volume backup and restore', () => {
    expect(diveServiceKt).toContain('DiveRules.ChimeGuard(listOf(AudioManager.STREAM_SYSTEM, AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_MUSIC))');
    for (const forbidden of ['AudioManager.STREAM_ALARM', 'AudioManager.STREAM_RING', 'AudioManager.STREAM_VOICE_CALL']) {
      expect(diveServiceKt, forbidden).not.toContain(forbidden);
    }
    // 표준 ADJUST_MUTE → 삼성 One UI 에서 무시되면 setStreamVolume(0) — 원래 음량은 백업해 두고 되돌려요
    expect(diveServiceKt).toContain('am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, 0)');
    expect(diveServiceKt).toContain('am.setStreamVolume(s, 0, 0)');
    expect(diveServiceKt).toContain('am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, 0)');
    expect(diveServiceKt).toContain('am.setStreamVolume(s, orig, 0)');
    expect(diveServiceKt).toContain('chime.drainRestore()');
    // 이미 주인이 꺼 둔 스트림(isStreamMute)은 건드리지 않고, 원래 음량을 백업해 shouldMute 에 넘겨요
    expect(diveServiceKt).toContain('am.isStreamMute(s)');
    expect(diveServiceKt).toContain('val orig = runCatching { am.getStreamVolume(s) }.getOrNull()');
    expect(diveServiceKt).toContain('if (!chime.shouldMute(s, false, orig)) continue');
    expect(diveServiceKt).toContain('if (!ok) chime.muteFailed(s)');
    // 미디어 스트림 예외는 '진짜 음악 재생'(MUSIC_BUSY_MS 넘게 계속)만 — 비프음 잔여 isMusicActive 는 잠가요
    expect(diveServiceKt).toContain('DiveRules.musicIsReallyPlaying(true, now - musicActiveSince)');
    expect(diveServiceKt).toContain('DiveRules.CHIME_LISTEN_WATCHDOG_MS');
    expect(diveRulesKt).toContain('fun musicIsReallyPlaying(active: Boolean, activeForMs: Long): Boolean');
    expect(diveRulesKt).toContain('const val MUSIC_BUSY_MS = 2000L');
  });

  it('keeps the chime held through the whole listen session, never while TTS speaks, and always restores it', () => {
    const startListen = diveServiceKt.slice(diveServiceKt.indexOf('private fun startListen()'), diveServiceKt.indexOf('private fun listenerFor('));
    expect(startListen).toContain('holdChime(DiveRules.CHIME_START_HOLD_MS)');
    expect(startListen.indexOf('holdChime(DiveRules.CHIME_START_HOLD_MS)')).toBeLessThan(startListen.indexOf('r.startListening('));
    expect(startListen).toContain('restoreChimeNow()'); // startListening 이 던지면 바로 되돌려요
    // 알려진 비프음 무음 extra (기기가 무시해도 안전)
    expect(startListen).toContain('putExtra(DiveRules.EXTRA_DICTATE_BEEP, false)');
    expect(diveRulesKt).toContain('const val EXTRA_DICTATE_BEEP = "android.speech.extra.DICTATE_BEEP"');
    const onReady = diveServiceKt.slice(diveServiceKt.indexOf('override fun onReadyForSpeech'), diveServiceKt.indexOf('override fun onBeginningOfSpeech'));
    expect(onReady).toContain('errRetry = 0');
    expect(onReady).toContain('holdChime(DiveRules.CHIME_READY_HOLD_MS)');
    const onEnd = diveServiceKt.slice(diveServiceKt.indexOf('override fun onEndOfSpeech'), diveServiceKt.indexOf('override fun onEvent'));
    expect(onEnd).toContain('holdChime(DiveRules.CHIME_STOP_HOLD_MS)');
    const onResults = diveServiceKt.slice(diveServiceKt.indexOf('override fun onResults'), diveServiceKt.indexOf('override fun onError'));
    expect(onResults).toContain('holdChime(DiveRules.chimeAfterResultMs())');
    const onError = diveServiceKt.slice(diveServiceKt.indexOf('override fun onError'), diveServiceKt.indexOf('private fun heardSpeech()'));
    expect(onError).toContain('holdChime(DiveRules.chimeAfterResultMs())');
    // TTS 전(speak) · 멈춤(end) · 서비스 종료(onDestroy) 때 반드시 되돌려요
    const speak = diveServiceKt.slice(diveServiceKt.indexOf('private fun speak('), diveServiceKt.indexOf('private fun stopSpeaking()'));
    expect(speak).toContain('restoreChime()');
    const end = diveServiceKt.slice(diveServiceKt.indexOf('private fun end('), diveServiceKt.indexOf('private fun stopNow('));
    expect(end).toContain('if (chime.isHolding()) releaseChimeSoon()');
    const onDestroy = diveServiceKt.slice(diveServiceKt.indexOf('override fun onDestroy()'), diveServiceKt.indexOf('override fun onInterrupt()'));
    expect(onDestroy).toContain('restoreChimeNow()');
    // TTS 로 말하는 중에는 절대 잠그지 않아요 · 듣는 동안 chimeTick 이 연속으로 이어요
    const holdChime = diveServiceKt.slice(diveServiceKt.indexOf('private fun holdChime('), diveServiceKt.indexOf('private fun restoreChime()'));
    expect(holdChime).toContain('if (!active || isSpeaking()) return');
    expect(holdChime).toContain('private fun tickChime()');
    expect(holdChime).toContain('DiveRules.chimeShouldHold(active, isSpeaking(), listening, chimeHoldUntil, now)');
    expect(holdChime).toContain('DiveRules.chimeExtendUntil(now, chimeHoldUntil, listening)');
    expect(holdChime).toContain('main.postDelayed(chimeRestore, maxOf(1L, chimeHoldUntil - now))');
    expect(holdChime).toContain('main.postDelayed(chimeTick, DiveRules.CHIME_TICK_MS)');
    expect(diveServiceKt).toContain('private val chimeRestore = Runnable { restoreChime() }');
    expect(diveServiceKt).toContain('private val chimeTick = Runnable { tickChime() }');
    // 듣는 동안의 시간 값은 DiveRules 에서 넉넉하게 (700/450/600/350 → 1800/1200/1200/1000 + grace 1500)
    expect(diveRulesKt).toContain('const val CHIME_START_HOLD_MS = 1800L');
    expect(diveRulesKt).toContain('const val CHIME_READY_HOLD_MS = 1200L');
    expect(diveRulesKt).toContain('const val CHIME_STOP_HOLD_MS = 1200L');
    expect(diveRulesKt).toContain('const val CHIME_RESULT_HOLD_MS = 1000L');
    expect(diveRulesKt).toContain('const val CHIME_GRACE_MS = 1500L');
    expect(diveRulesKt).toContain('fun chimeShouldHold(');
    expect(diveRulesKt).toContain('fun chimeExtendUntil(');
    expect(diveRulesKt).toContain('fun chimeAfterResultMs(): Long = CHIME_RESULT_HOLD_MS + CHIME_GRACE_MS');
  });

  it('gives the recognizer silence-length hints so a quiet room does not restart it every second', () => {
    expect(diveServiceKt).toContain('putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, DiveRules.LISTEN_MIN_LENGTH_MS)');
    expect(diveServiceKt).toContain('putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, DiveRules.LISTEN_COMPLETE_SILENCE_MS)');
    expect(diveServiceKt).toContain('putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, DiveRules.LISTEN_POSSIBLY_COMPLETE_SILENCE_MS)');
    expect(diveRulesKt).toContain('const val LISTEN_MIN_LENGTH_MS = 800');
    expect(diveRulesKt).toContain('const val LISTEN_COMPLETE_SILENCE_MS = 1200');
    expect(diveRulesKt).toContain('const val LISTEN_POSSIBLY_COMPLETE_SILENCE_MS = 600');
  });

  it('keeps listening continuously — silence never stops Dive, only backs off gently', () => {
    const onSilence = diveServiceKt.slice(diveServiceKt.indexOf('private fun onSilence()'), diveServiceKt.indexOf('private fun handleListenError('));
    expect(onSilence).not.toContain('stopNow');
    expect(onSilence).not.toContain('endsAfterSilence');
    expect(onSilence).toContain('silent = DiveRules.silenceCount(silent)');
    expect(onSilence).toContain('scheduleListen(DiveRules.silenceBackoffMs(silent))');
    expect(diveServiceKt).not.toContain('endsAfterSilence');
    expect(diveRulesKt).toContain('fun endsAfterSilence(consecutive: Int, awaitingUser: Boolean): Boolean = false');
    // 말소리를 들으면(발화 시작·부분 결과·알아들은 발화) 침묵·재시도 횟수를 되돌려요
    expect(diveServiceKt).toContain('override fun onBeginningOfSpeech() { heardSpeech() }');
    expect(diveServiceKt.slice(diveServiceKt.indexOf('private fun onPartial('), diveServiceKt.indexOf('private fun onSilence('))).toContain('heardSpeech()');
    expect(diveServiceKt).toContain('scheduleListen(DiveRules.LISTEN_AFTER_SPEECH_MS)');
  });

  it('never gives up after 4 misses — transient listen errors retry with capped exponential backoff', () => {
    const handler = diveServiceKt.slice(diveServiceKt.indexOf('private fun handleListenError('), diveServiceKt.indexOf('private fun handleUtterance('));
    expect(handler).not.toContain('errRetry > 4');
    expect(handler).not.toContain('음성 인식이 계속 안 돼서');
    expect(handler).not.toContain('잠시 말씀이 없어서');
    expect(handler).toContain('if (DiveRules.isSilenceError(error)) { onSilence(); return }');
    expect(handler).toContain('if (DiveRules.isFatalListenError(error))');
    expect(handler).toContain('errRetry = minOf(errRetry + 1, 99)');
    expect(handler).toContain('scheduleListen(DiveRules.retryBackoffMs(errRetry))');
    // hard errors only: permission · language missing
    expect(handler).toContain('DiveRules.ERR_INSUFFICIENT_PERMISSIONS');
    expect(handler).toContain('stopNow("마이크 권한이 없어서 다이브를 멈췄어.")');
    expect(handler).toContain('stopNow("이 폰에 한국어 음성 인식이 없어서 다이브 듣기를 멈췄어.")');
    // pure rules
    expect(diveRulesKt).toContain('fun retryBackoffMs(retry: Int): Long');
    expect(diveRulesKt).toContain('fun silenceBackoffMs(consecutive: Int): Long');
    expect(diveRulesKt).toContain('fun isSilenceError(error: Int): Boolean = error == ERR_NO_MATCH || error == ERR_SPEECH_TIMEOUT');
    expect(diveRulesKt).toContain('fun isFatalListenError(error: Int): Boolean');
  });

  it('keeps the chime guard pure and paired (only what it muted is restored once)', () => {
    expect(diveRulesKt).toContain('class ChimeGuard(val streams: List<Int>)');
    expect(diveRulesKt).toContain('fun shouldMute(stream: Int, blocked: Boolean): Boolean');
    expect(diveRulesKt).toContain('fun drainUnmute(): List<Int>');
    expect(diveRulesKt).toContain('fun muteFailed(stream: Int)');
    // the manifest asks for MODIFY_AUDIO_SETTINGS (install-time normal permission, no prompt)
    expect(manifestXml).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
  });
});

describe('CI: Android string resources flatten cleanly (aapt2)', () => {
  it('dive_about has no backslash escapes escaping into an invalid unicode escape', () => {
    const line = stringsXml.split('\n').find((l) => l.includes('name="dive_about"')) ?? '';
    expect(line).toContain('dive_about');
    expect(line).not.toContain('\\');
    expect(line).not.toContain("'");
    expect(line).toContain('‘탭 멈춤’');
    // no Android resource line should smuggle a \u escape without four hex digits
    for (const l of stringsXml.split('\n')) {
      expect(l).not.toMatch(/\\u(?![0-9a-fA-F]{4})/);
    }
  });
});
