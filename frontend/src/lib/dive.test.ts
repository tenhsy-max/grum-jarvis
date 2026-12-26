import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import diveSource from './dive.ts?raw';
import autoScanSource from './autoScan.ts?raw';
import nndSource from './nndBridge.ts?raw';
import houseSource from './houseDownload.ts?raw';
import diveServiceKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveService.kt?raw';
import diveRulesKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveRules.kt?raw';
import diveVisionKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveVision.kt?raw';
import diveAudioRulesKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveAudioRules.kt?raw';
import diveAudioListenerKt from '../../../android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/DiveAudioListener.kt?raw';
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

describe('🎙️ 다이브 듣기 = AudioRecord + RMS VAD + 구름 받아쓰기 (DiveService.kt · DiveAudioRules.kt · DiveAudioListener.kt)', () => {
  it('never uses SpeechRecognizer for dive listening — the restart/beep loop is gone for good', () => {
    // 옛 SpeechRecognizer 무한 재시작(0.35~1초) · 알림음 잠금(볼륨 강제 조작) 코드가 서비스에 없어요
    for (const gone of ['startListening(', 'RecognitionListener', 'RecognizerIntent', 'SpeechRecognizer.create', 'EXTRA_DICTATE_BEEP', 'ADJUST_MUTE', 'setStreamVolume', 'holdChime', 'tickChime', 'isMusicActive']) {
      expect(diveServiceKt, gone).not.toContain(gone);
    }
    expect(diveRulesKt).not.toContain('ChimeGuard');
    expect(diveRulesKt).not.toContain('ADJUST_MUTE');
    // TTS 로 말할 때 음소거하지 않아요 — 말하는 동안 listener 가 프레임을 버려 자기 목소리 에코를 막아요
    expect(diveServiceKt).toContain('{ isSpeaking() },');
    expect(diveAudioListenerKt).toContain('if (isSpeaking()) {\n                lastSpeakingAt = now\n                vad.reset()\n                continue\n            }');
    expect(diveAudioListenerKt).toContain('now - lastSpeakingAt < DiveAudioRules.SPEECH_RESUME_MS');
  });

  it('opens a continuous AudioRecord 16kHz mono PCM16 stream and keeps listening through silence', () => {
    expect(diveAudioListenerKt).toContain('AudioRecord(');
    expect(diveAudioListenerKt).toContain('MediaRecorder.AudioSource.VOICE_RECOGNITION');
    expect(diveAudioListenerKt).toContain('AudioFormat.CHANNEL_IN_MONO');
    expect(diveAudioListenerKt).toContain('AudioFormat.ENCODING_PCM_16BIT');
    expect(diveAudioListenerKt).toContain('DiveAudioRules.SAMPLE_RATE');
    expect(diveAudioListenerKt).toContain('Manifest.permission.RECORD_AUDIO');
    expect(diveAudioListenerKt).toContain('val vad = DiveAudioVad()');
    expect(diveAudioListenerKt).toContain('DiveAudioRules.VadEvent.SPEECH_START -> if (running) onSpeechStart()');
    expect(diveAudioListenerKt).toContain('DiveAudioRules.wavFromPcm(pcm)');
    expect(diveAudioListenerKt).toContain('rec.read(frame, 0, frame.size)');
    expect(manifestXml).toContain('android.permission.RECORD_AUDIO');
    // 서비스: 말이 없으면 조용히 계속 들어요(다시 켜는 루프 없음)
    const hu = diveServiceKt.slice(diveServiceKt.indexOf('private fun handleUtterance('), diveServiceKt.indexOf('private fun answer('));
    expect(hu).toContain('if (t.isEmpty()) return // 조용해요');
    expect(hu).not.toContain('scheduleListen(140)');
    expect(diveServiceKt).toContain('private val listenTask = Runnable { ensureListening() }');
    expect(diveServiceKt).toContain('private var audio: DiveAudioListener? = null');
    expect(diveServiceKt).toContain('l.start()');
    expect(diveServiceKt).toContain('stopAudioListener()');
  });

  it('keeps the VAD rules from the brief (16kHz, 1.1s end silence, 0.35s min, 12s max, in-memory WAV)', () => {
    expect(diveAudioRulesKt).toContain('const val SAMPLE_RATE = 16000');
    expect(diveAudioRulesKt).toContain('const val FRAME_MS = 20');
    expect(diveAudioRulesKt).toContain('const val SILENCE_END_MS = 1100');
    expect(diveAudioRulesKt).toContain('const val MIN_SPEECH_MS = 350');
    expect(diveAudioRulesKt).toContain('const val MAX_SPEECH_MS = 12000');
    expect(diveAudioRulesKt).toContain('const val PREROLL_MS = 200');
    expect(diveAudioRulesKt).toContain('const val MARGIN_DB = 9.0');
    expect(diveAudioRulesKt).toContain('const val ABS_MIN_DB = -50.0');
    expect(diveAudioRulesKt).toContain('class DiveAudioVad');
    expect(diveAudioRulesKt).toContain('fun rmsDbfs(samples: ShortArray, count: Int = samples.size): Double');
    expect(diveAudioRulesKt).toContain('fun wavFromPcm(');
    expect(diveAudioRulesKt).toContain('"RIFF"');
    expect(diveAudioRulesKt).toContain('"data"');
    expect(diveAudioRulesKt).toContain('fun sttUrl(base: String?): String?');
    expect(diveAudioRulesKt).toContain('return "$b/transcribe"');
    // 순수 Kotlin 규칙 — android.* 에 기대지 않아 JVM JUnit 으로 그대로 시험해요
    expect(diveAudioRulesKt).not.toContain('import android.');
    expect(diveAudioRulesKt).toContain('const val SPEECH_RESUME_MS = 300L');
  });

  it('posts the utterance WAV to the existing clover free STT route {base}/transcribe with the saved Bearer key', () => {
    expect(diveAudioListenerKt).toContain('DiveAudioRules.sttUrl(cfg?.base)');
    expect(diveAudioListenerKt).toContain('setRequestProperty("Authorization", "Bearer " + cfg.key)');
    expect(diveAudioListenerKt).toContain('DiveAudioRules.sttRequestBody(Base64.encodeToString(wav, Base64.NO_WRAP), "ko")');
    expect(diveAudioListenerKt).toContain('val t = DiveAudioRules.parseTranscript(text)');
    expect(diveAudioListenerKt).toContain('if (t.isNotEmpty()) onTranscript(t)');
    // 열쇠는 로그에 안 남기고, 다른 주소로 레다이렉트되지 않아요
    expect(diveAudioListenerKt).toContain('instanceFollowRedirects = false');
    expect(diveAudioListenerKt).not.toContain('Log.');
    // 구름 열쇠가 없으면 SpeechRecognizer 로 돌아가지 않고 소리 없는 안내만 하고 열쇠를 기다려요(재시작 루프 없음)
    const ensure = diveServiceKt.slice(diveServiceKt.indexOf('private fun ensureListening()'), diveServiceKt.indexOf('private fun onSpeechStart()'));
    expect(ensure).toContain('if (!canTranscribe()) {');
    expect(ensure).toContain('stopAudioListener()');
    expect(ensure).toContain('main.postDelayed(keyPoll, DiveAudioRules.KEY_POLL_MS)');
    expect(ensure).toContain('DiveAudioListener(');
    expect(diveServiceKt).toContain('private fun canTranscribe(): Boolean');
    expect(diveServiceKt).toContain('LiveCloverStore.load(this)');
    expect(diveServiceKt).toContain('DiveAudioRules.sttUrl(c.base)');
    // 일시 오류는 백오프로 쉬고, 권한·열쇠 거부만 다이브를 멈춰요
    expect(diveAudioListenerKt).toContain('DiveAudioRules.sttBackoffMs(fails)');
    expect(diveAudioListenerKt).toContain('if (code == 401 || code == 403)');
    expect(diveServiceKt).toContain('private fun onListenFatal(msg: String) {');
    expect(diveServiceKt).toContain('stopNow(msg)');
    // 다이브가 멈추거나 서비스가 사라질 때 마이크(AudioRecord)를 반드시 놓아요
    const end = diveServiceKt.slice(diveServiceKt.indexOf('private fun end('), diveServiceKt.indexOf('private fun stopNow('));
    expect(end).toContain('stopAudioListener()');
    const onDestroy = diveServiceKt.slice(diveServiceKt.indexOf('override fun onDestroy()'), diveServiceKt.indexOf('override fun onInterrupt()'));
    expect(onDestroy).toContain('stopAudioListener()');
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
