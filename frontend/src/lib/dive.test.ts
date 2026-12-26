import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import diveSource from './dive.ts?raw';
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
  });
});
