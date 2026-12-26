import { afterEach, describe, expect, it, vi } from 'vitest';
import autoScanSource from './autoScan.ts?raw';
import ultronPageSource from '../pages/UltronPage.tsx?raw';
import {
  AUTO_SCAN_FAILED,
  AUTO_SCAN_NO_FRAME,
  AUTO_SCAN_NOTICE,
  CAMERA_OFF_REPLY,
  detectAutoScan,
  isCameraFrame,
  runAutoScan,
  waitForAutoScanFrame,
  type AutoScanPlan,
} from './autoScan';

const FRAME = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('detectAutoScan — 카메라가 필요한 말인지 읽기', () => {
  it('detects when the user asks about what the camera can see', () => {
    expect(detectAutoScan('이거 봐 줘')).toMatchObject({ kind: 'scan', facing: 'back', reason: 'deictic' });
    expect(detectAutoScan('이거 뭐야?')).toMatchObject({ kind: 'scan', facing: 'back' });
    expect(detectAutoScan('이것 좀 설명해 줘')).toMatchObject({ kind: 'scan', facing: 'back' });
    expect(detectAutoScan('내 손에 든 거 뭐야')).toMatchObject({ kind: 'scan', facing: 'back', reason: 'hand' });
    expect(detectAutoScan('들고 있는 거 뭔지 봐 줘')).toMatchObject({ kind: 'scan', facing: 'back' });
    expect(detectAutoScan('문서 읽어 줘')).toMatchObject({ kind: 'scan', facing: 'back', reason: 'document' });
    expect(detectAutoScan('이 문제 풀어 줘')).toMatchObject({ kind: 'scan', facing: 'back', reason: 'problem' });
    expect(detectAutoScan('what is this?')).toMatchObject({ kind: 'scan', facing: 'back', reason: 'english' });
  });

  it('picks the front camera for faces, expressions and selfies', () => {
    for (const s of ['내 얼굴 봐', '내 표정 봐', '표정 어때?', '셀카 찍어 줘', '내 모습 어때', '앞 카메라로 봐 줘', 'how do I look?', 'look at my face']) {
      expect(detectAutoScan(s), s).toMatchObject({ kind: 'scan', facing: 'front' });
    }
    for (const s of ['뒤 카메라로 찍어 줘', '뒷 카메라로 읽어 줘', 'back camera look']) {
      expect(detectAutoScan(s), s).toMatchObject({ kind: 'scan', facing: 'back' });
    }
    // explicit camera use with a front question wins over the default
    expect(detectAutoScan('카메라로 내 얼굴 봐 줘')).toMatchObject({ kind: 'scan', facing: 'front' });
  });

  it('keeps the words to ask the model (wake word stripped)', () => {
    const d = detectAutoScan('구름아, 이거 봐 줘');
    expect(d).toMatchObject({ kind: 'scan', query: '이거 봐 줘' });
  });

  it('hears the manual camera commands — off immediately, on stays on', () => {
    for (const s of ['카메라 꺼', '카메라 꺼 줘', '카메라 꺼줘', '카메라를 꺼', '카메라 끄기', '카메라 끄세요', '카메라 닫아', '카메라 종료', '시각 모드 꺼', '카메라 그만', '카메라 off', 'turn off the camera', 'close camera', 'stop vision mode']) {
      expect(detectAutoScan(s), s).toEqual({ kind: 'off' });
    }
    for (const s of ['카메라 켜', '카메라 켜 줘', '카메라 열어', '앞 카메라 켜 줘', '뒤 카메라 켜줘']) {
      expect(detectAutoScan(s), s).toMatchObject({ kind: 'on' });
    }
    expect(detectAutoScan('앞 카메라 켜 줘')).toEqual({ kind: 'on', facing: 'front' });
    expect(detectAutoScan('뒤 카메라 켜 줘')).toEqual({ kind: 'on', facing: 'back' });
  });

  it('leaves ordinary questions, dive and NND commands alone', () => {
    for (const s of ['오늘 하루 계획 짜 줘', '오늘 뉴스 뭐 있어?', '유튜브 켜줘', '다이브 유튜브 켜줘', 'NND에 이거 뭐야라고 올려 줘', '구름집에 https://example.com/a.pdf 넣어 줘', '3 곱하기 4는?', '']) {
      expect(detectAutoScan(s), s).toBeNull();
    }
  });

  it('has a notice for each facing', () => {
    expect(AUTO_SCAN_NOTICE.front).toContain('앞쪽 카메라');
    expect(AUTO_SCAN_NOTICE.back).toContain('뒤쪽 카메라');
    expect(CAMERA_OFF_REPLY).toContain('껐어요');
  });
});

describe('waitForAutoScanFrame — 첫 프레임 기다리기', () => {
  it('polls until a real camera frame arrives and skips null / garbage', async () => {
    const throws = () => {
      throw new Error('not yet');
    };
    const grab = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce('black').mockReturnValueOnce(throws).mockReturnValueOnce(FRAME);
    const sleep = vi.fn().mockResolvedValue(undefined);
    const frame = await waitForAutoScanFrame(grab, { sleep, timeoutMs: 5000, pollMs: 100, now: () => 0 });
    expect(frame).toBe(FRAME);
    expect(grab).toHaveBeenCalledTimes(4);
    expect(sleep).toHaveBeenCalledWith(100);
  });

  it('gives up at the timeout or when cancelled — never loops forever', async () => {
    let t = 0;
    const sleep = async (ms: number) => {
      t += ms;
    };
    expect(await waitForAutoScanFrame(() => null, { now: () => t, sleep, timeoutMs: 300, pollMs: 100 })).toBeNull();
    expect(t).toBeGreaterThanOrEqual(300);
    const cancelAt = 200;
    let tt = 0;
    const sleep2 = async (ms: number) => {
      tt += ms;
    };
    expect(await waitForAutoScanFrame(() => null, { now: () => tt, sleep: sleep2, timeoutMs: 5000, pollMs: 100, isCancelled: () => tt >= cancelAt })).toBeNull();
    expect(tt).toBeLessThan(1000);
  });

  it('accepts only data-url camera frames', () => {
    expect(isCameraFrame(FRAME)).toBe(true);
    expect(isCameraFrame('data:image/png;base64,AAAA')).toBe(true);
    expect(isCameraFrame('data:image/webp;base64,AAAA')).toBe(true);
    expect(isCameraFrame('data:text/html;base64,AAAA')).toBe(false);
    expect(isCameraFrame('https://example.com/a.jpg')).toBe(false);
    expect(isCameraFrame(null)).toBe(false);
    expect(isCameraFrame(undefined)).toBe(false);
  });
});

describe('runAutoScan — 켜고 → 한 장 → 끄고 → 분석', () => {
  const plan: AutoScanPlan = { kind: 'scan', facing: 'back', query: '이거 봐 줘', reason: 'deictic' };
  const sleep = async () => undefined;

  it('opens the camera, captures one frame, turns the camera OFF right away, then analyzes', async () => {
    const order: string[] = [];
    const env = {
      open: vi.fn(async (facing: string) => {
        order.push(`open:${facing}`);
      }),
      grab: vi.fn(async () => {
        order.push('grab');
        return FRAME;
      }),
      close: vi.fn(async () => {
        order.push('close');
      }),
      analyze: vi.fn(async (q: string, image: string) => {
        order.push('analyze');
        expect(q).toBe('이거 봐 줘');
        expect(image).toBe(FRAME);
        return '머그컵이에요';
      }),
    };
    const res = await runAutoScan(plan, env, { sleep, now: () => 0 });
    expect(res).toEqual({ ok: true, answer: '머그컵이에요', facing: 'back', image: FRAME });
    expect(order[0]).toBe('open:back');
    expect(order).toContain('close');
    expect(order.indexOf('close')).toBeLessThan(order.indexOf('analyze')); // 카메라는 분석 중에도 꺼져 있어요
    expect(env.close).toHaveBeenCalledTimes(1);
  });

  it('turns the camera off even when no frame arrives (timeout)', async () => {
    let t = 0;
    const env = {
      open: vi.fn(async () => undefined),
      grab: vi.fn(() => null),
      close: vi.fn(async () => undefined),
      analyze: vi.fn(),
    };
    const res = await runAutoScan(plan, env, { timeoutMs: 300, pollMs: 100, now: () => t, sleep: async (ms) => { t += ms; } });
    expect(res).toEqual({ ok: false, error: 'no_frame', message: AUTO_SCAN_NO_FRAME });
    expect(env.close).toHaveBeenCalledTimes(1);
    expect(env.analyze).not.toHaveBeenCalled();
  });

  it('turns the camera off when analysis throws', async () => {
    const env = {
      open: vi.fn(async () => undefined),
      grab: vi.fn(async () => FRAME),
      close: vi.fn(async () => undefined),
      analyze: vi.fn(async () => {
        throw new Error('clover down');
      }),
    };
    const res = await runAutoScan(plan, env, { sleep, now: () => 0 });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe('failed');
      expect(res.message).toContain(AUTO_SCAN_FAILED);
    }
    expect(env.close).toHaveBeenCalledTimes(1);
  });

  it('aborts mid-scan on manual override ("카메라 꺼") — camera off, answer discarded', async () => {
    const ctrl = new AbortController();
    const env = {
      open: vi.fn(async () => undefined),
      grab: vi.fn(async () => {
        ctrl.abort(); // 주인이 "카메라 꺼"라고 함
        return FRAME;
      }),
      close: vi.fn(async () => undefined),
      analyze: vi.fn(async () => 'should not run'),
    };
    const res = await runAutoScan(plan, env, { signal: ctrl.signal, sleep, now: () => 0 });
    expect(res).toEqual({ ok: false, error: 'cancelled', message: '' });
    expect(env.close).toHaveBeenCalledTimes(1);
    expect(env.analyze).not.toHaveBeenCalled();
  });

  it('never opens the camera when already cancelled', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const env = { open: vi.fn(), grab: vi.fn(), close: vi.fn(), analyze: vi.fn() };
    const res = await runAutoScan(plan, env, { signal: ctrl.signal });
    expect(res.ok).toBe(false);
    expect(env.open).not.toHaveBeenCalled();
    expect(env.analyze).not.toHaveBeenCalled();
  });

  it('uses the front camera the plan asked for', async () => {
    const env = {
      open: vi.fn(async () => undefined),
      grab: vi.fn(async () => FRAME),
      close: vi.fn(async () => undefined),
      analyze: vi.fn(async () => '웃고 있어요'),
    };
    const res = await runAutoScan({ kind: 'scan', facing: 'front', query: '내 표정 봐', reason: 'self' }, env, { sleep, now: () => 0 });
    expect(res).toMatchObject({ ok: true, facing: 'front' });
    expect(env.open).toHaveBeenCalledWith('front');
  });
});

describe('old Android WebView (Galaxy A42 5G) safety', () => {
  it('never uses AbortSignal.any', () => {
    expect(autoScanSource).not.toContain('AbortSignal.any');
  });

  it('is wired into the Jarvis conversation (UltronPage) with the camera turned off on every exit', () => {
    expect(ultronPageSource).toContain("from '../lib/autoScan'");
    expect(ultronPageSource).toContain('detectAutoScan(text)');
    expect(ultronPageSource).toContain('runAutoScan(');
    expect(ultronPageSource).toContain('close: () => setVision(false)');
    expect(ultronPageSource).toContain('autoScanRef.current = null;\n        prevScan.abort();\n        setVision(false);');
    expect(ultronPageSource).toContain('if (auto?.kind === \'off\')');
  });
});
