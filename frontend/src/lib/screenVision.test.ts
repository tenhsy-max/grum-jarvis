import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_IMAGE_CHARS,
  SCREEN_DEFAULT_QUESTION,
  SCREEN_IMAGE_NOTE,
  SCREEN_TTL_MS,
  buildScreenContent,
  buildScreenMessages,
  captureScreen,
  clearScreenShot,
  isImageDataUrl,
  markScreenUsed,
  peekScreenShot,
  recaptureScreen,
  requestScreenPermission,
  screenAskText,
  screenStatus,
  screenWhy,
  setScreenShot,
  takeScreenLaunch,
  tooLargeForClover,
} from './screenVision';
import { withImage } from './phone';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

afterEach(() => clearScreenShot());

describe('screen context (이어서 설명하기)', () => {
  it('keeps the captured screen and expires it 10 minutes after the last use', () => {
    const shot = setScreenShot({ image: JPEG, width: 576, height: 1280 }, 1000);
    expect(shot).toMatchObject({ width: 576, height: 1280, uses: 0 });
    expect(peekScreenShot(1000 + SCREEN_TTL_MS)).not.toBeNull();
    expect(peekScreenShot(1000 + SCREEN_TTL_MS + 1)).toBeNull();
  });

  it('refreshes the memory on every follow-up question and counts uses', () => {
    setScreenShot({ image: JPEG }, 0);
    markScreenUsed(5 * 60 * 1000);
    expect(peekScreenShot(12 * 60 * 1000)?.uses).toBe(1); // 10분이 지났지만 마지막 사용이 7분 전이라 살아 있다
    markScreenUsed(12 * 60 * 1000);
    expect(peekScreenShot(22 * 60 * 1000)?.uses).toBe(2);
    expect(peekScreenShot(23 * 60 * 1000)).toBeNull();
  });

  it('only accepts image data URLs', () => {
    expect(isImageDataUrl(JPEG)).toBe(true);
    expect(isImageDataUrl('data:text/html;base64,PGgxPg==')).toBe(false);
    expect(setScreenShot({ image: 'https://example.com/a.jpg' })).toBeNull();
  });

  it('clearScreenShot forgets the screen', () => {
    setScreenShot({ image: JPEG });
    clearScreenShot();
    expect(peekScreenShot()).toBeNull();
  });
});

describe('multimodal message (OpenAI 형식)', () => {
  it('sends text + image_url data URL exactly as clover expects', () => {
    const content = buildScreenContent(screenAskText('이 화면 뭐야?'), JPEG);
    expect(content[0]).toEqual({ type: 'text', text: `${screenAskText('이 화면 뭐야?')}\n\n${SCREEN_IMAGE_NOTE}` });
    expect(content[1]).toEqual({ type: 'image_url', image_url: { url: JPEG } });
  });

  it('re-sends the same image with every follow-up question', () => {
    const history = [
      { role: 'system', content: 's' },
      { role: 'user', content: '이 화면 뭐야?' },
      { role: 'assistant', content: '설정 화면이에요.' },
    ];
    const first = buildScreenMessages(history, '그 다음은?', JPEG, { followUp: true }) as Array<{ role: string; content: unknown }>;
    const last = first[first.length - 1];
    expect(last.role).toBe('user');
    expect(last.content).toMatchObject([{ type: 'text' }, { type: 'image_url', image_url: { url: JPEG } }]);
    expect(JSON.stringify(last.content)).toContain('이어서 답해 줘');
    expect(history).toHaveLength(3); // history is not changed
  });

  it('uses the screen wording through withImage instead of the camera sentence', () => {
    const msgs = [{ role: 'user', content: screenAskText(SCREEN_DEFAULT_QUESTION) }];
    const out = withImage(msgs, JPEG, SCREEN_IMAGE_NOTE) as Array<{ content: Array<{ type: string; text?: string }> }>;
    expect(out[0].content[0].text).toContain(SCREEN_IMAGE_NOTE);
    expect(out[0].content[0].text).not.toMatch(/phone camera/i);
  });

  it('never puts pilot wording or problem-solve words in a general screen prompt', () => {
    // 구름(clover)은 'Pilot mode'·'click #N'·'screen elements'·'JSON action' 을 보면 파일럿으로,
    // '문제/풀이/정답/계산해/구해' 를 보면 문제 풀이 모드로 바꾼다 → 일반 설명 문구에 넣으면 안 된다.
    for (const q of [SCREEN_DEFAULT_QUESTION, '저 버튼이 뭐야?', '그 다음은?']) {
      for (const followUp of [false, true]) {
        const text = `${screenAskText(q, { followUp })} ${SCREEN_IMAGE_NOTE}`;
        expect(text).not.toMatch(/Pilot mode|click #\d|screen elements|JSON action/i);
        expect(text).not.toMatch(/문제|풀이|정답|계산해|구해/);
      }
    }
  });

  it('adds the problem-solve wording only in solve mode', () => {
    expect(screenAskText('이 문제를 풀어 줘', { solve: true })).toContain('문제 풀이');
    expect(screenAskText('이 화면 뭐야?')).not.toContain('문제 풀이');
  });
});

describe('clover size limit and Korean errors', () => {
  it('flags images over the 1,800,000 character limit', () => {
    expect(tooLargeForClover(`data:image/jpeg;base64,${'A'.repeat(100)}`)).toBe(false);
    expect(tooLargeForClover(`data:image/jpeg;base64,${'A'.repeat(MAX_IMAGE_CHARS)}`)).toBe(true);
  });

  it('explains 413 and vision-unsupported answers in Korean', () => {
    expect(screenWhy('구름', new Error('413'))).toContain('413');
    expect(screenWhy('구름', new Error('413'))).toContain('너무 커서');
    expect(screenWhy('구름', new Error('사진이 너무 커요'))).toContain('너무 커서');
    expect(screenWhy('NVIDIA', new Error('400'))).toContain('화면 사진 읽기를 지원하지 않아요');
    expect(screenWhy('구름', new Error('401'))).toContain('키를 받아들이지 않았어요');
    expect(screenWhy('구름', new Error('429'))).toContain('사용 한도');
    expect(screenWhy('구름', new Error('503'))).toContain('서버가 잠시 바빠요');
    expect(screenWhy('구름', new TypeError('Failed to fetch'))).toContain('인터넷에 연결할 수 없어요');
  });
});

describe('plugin bridge (plugin:ultronscreen)', () => {
  const call = (answers: Record<string, unknown>) =>
    vi.fn(async (cmd: string) => {
      const key = cmd.split('|')[1];
      if (!(key in answers)) throw new Error('no command');
      const v = answers[key];
      if (v instanceof Error) throw v;
      return v;
    });

  it('reads status and treats a missing plugin as unsupported', async () => {
    expect(await screenStatus(call({ status: { granted: true, capturing: false, supported: true } }))).toEqual({
      granted: true,
      capturing: false,
      supported: true,
    });
    expect(await screenStatus(call({}))).toEqual({ granted: false, capturing: false, supported: false });
  });

  it('asks for consent and returns a Korean message when denied', async () => {
    expect(await requestScreenPermission(call({ request: { granted: true } }))).toEqual({ granted: true, error: undefined });
    const denied = await requestScreenPermission(call({ request: { granted: false, error: '화면 공유를 허용하지 않았어요.' } }));
    expect(denied).toEqual({ granted: false, error: '화면 공유를 허용하지 않았어요.' });
  });

  it('requests permission first when capture is called without consent', async () => {
    const fn = call({
      status: { granted: false, capturing: false, supported: true },
      request: { granted: true },
      capture: { ok: true, image: JPEG, width: 576, height: 1280, bytes: 1234 },
    });
    const out = await captureScreen({}, fn);
    expect(out).toEqual({ ok: true, image: JPEG, width: 576, height: 1280, bytes: 1234 });
    expect(fn.mock.calls.map((c) => c[0])).toEqual([
      'plugin:ultronscreen|status',
      'plugin:ultronscreen|request',
      'plugin:ultronscreen|capture',
    ]);
  });

  it('does not capture when the user denies permission', async () => {
    const fn = call({
      status: { granted: false, capturing: false, supported: true },
      request: { granted: false, error: '화면 공유를 허용하지 않았어요.' },
    });
    const out = await captureScreen({}, fn);
    expect(out).toMatchObject({ ok: false, needPermission: true, error: '화면 공유를 허용하지 않았어요.' });
    expect(fn.mock.calls.map((c) => c[0])).not.toContain('plugin:ultronscreen|capture');
  });

  it('reports the plugin error without throwing', async () => {
    const fn = call({
      status: { granted: true, capturing: false, supported: true },
      capture: { ok: false, error: '화면이 꺼져 있어서 화면을 찍을 수 없어요.' },
    });
    expect(await captureScreen({}, fn)).toEqual({ ok: false, error: '화면이 꺼져 있어서 화면을 찍을 수 없어요.' });
    const broken = vi.fn(async () => {
      throw new Error('plugin not found');
    });
    expect((await captureScreen({}, broken)).ok).toBe(false);
  });

  it('starts a background recapture and takes the result once', async () => {
    expect(await recaptureScreen(call({ recapture: { started: true } }))).toBe(true);
    expect(await recaptureScreen(call({}))).toBe(false);
    const got = await takeScreenLaunch(call({ take: { image: JPEG, width: 1080, height: 2400, solve: false } }));
    expect(got).toEqual({ image: JPEG, width: 1080, height: 2400, bytes: undefined, error: undefined, solve: false });
    expect(await takeScreenLaunch(call({ take: {} }))).toBeNull();
    expect(await takeScreenLaunch(call({ take: { solve: true } }))).toMatchObject({ solve: true });
    expect(await takeScreenLaunch(call({ take: { error: '화면 공유를 허용하지 않았어요.' } }))).toMatchObject({
      error: '화면 공유를 허용하지 않았어요.',
    });
    // v5 실시간 풀이: 오브 말풍선의 '앱에서 크게'가 넘긴 답(mode·question·answer·image)
    expect(await takeScreenLaunch(call({ take: { live: { mode: 'solve', question: '', answer: '최종 답: 42', image: JPEG } } }))).toMatchObject({
      live: { mode: 'solve', question: '', answer: '최종 답: 42', image: JPEG },
    });
    expect(await takeScreenLaunch(call({ take: { live: { mode: 'explain', answer: '계산기예요' } } }))).toEqual({
      image: undefined,
      width: undefined,
      height: undefined,
      bytes: undefined,
      error: undefined,
      solve: false,
      live: { mode: 'explain', question: '', answer: '계산기예요', image: undefined },
    });
    expect(await takeScreenLaunch(call({ take: { live: { mode: 'solve' } } }))).toBeNull();
  });
});
