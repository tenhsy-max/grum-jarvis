import { describe, expect, it, vi } from 'vitest';
import { cameraCommand, isBlack, orbCommand, shownLook, ttsErrorMessage, withImage } from './phone';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

describe('cameraCommand', () => {
  it.each([
    ['Ultron, open the front camera.', 'front'],
    ['switch to the rear camera', 'back'],
    ['use both cameras', 'both'],
    ['vision mode', 'on'],
    ['Open the camera please', 'on'],
    ['exit vision mode', 'off'],
    ['turn off the camera', 'off'],
  ])('%s -> %s', (said, want) => expect(cameraCommand(said, 'back')).toBe(want));

  it('flips from the camera in use', () => {
    expect(cameraCommand('flip the camera', 'back')).toBe('front');
    expect(cameraCommand('switch camera', 'front')).toBe('back');
  });

  it.each(['what is in front of the camera', 'which camera should I buy', 'close the door', 'is my vision bad'])(
    'leaves a real question alone: %s',
    (said) => expect(cameraCommand(said, 'back')).toBeNull(),
  );
});

describe('withImage', () => {
  const msgs = [
    { role: 'system', content: 's' },
    { role: 'user', content: 'What is this?' },
  ];
  it('adds the picture to the last question only, without changing the history', () => {
    const out = withImage(msgs, 'data:image/jpeg;base64,x') as { content: unknown }[];
    expect(out[0]).toBe(msgs[0]);
    expect(out[1].content).toMatchObject([{ type: 'text' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,x' } }]);
    expect(msgs[1].content).toBe('What is this?');
  });
  it('sends plain text without a picture', () => expect(withImage(msgs, null)).toBe(msgs));
  it('puts the caller\'s own sentence after the question (화면 분석)', () => {
    const out = withImage(msgs, 'data:image/jpeg;base64,x', '이 사진은 화면 스크린샷이야.') as { content: { text?: string }[] }[];
    expect(out[1].content[0].text).toBe('What is this?\n\n이 사진은 화면 스크린샷이야.');
    expect(out[1].content[0].text).not.toMatch(/phone camera sees/i);
  });
});

describe('orbCommand (구름펫 오브 · 배회 토글)', () => {
  it('passes the roaming choice and reads the full state back', async () => {
    invokeMock.mockResolvedValueOnce({ on: true, permission: true, roaming: false });
    expect(await orbCommand('roaming', false)).toEqual({ on: true, permission: true, roaming: false });
    expect(invokeMock).toHaveBeenLastCalledWith('plugin:ultroncommand|orb', { action: 'roaming', roaming: false });
  });
  it('asks for plain status without a roaming value', async () => {
    invokeMock.mockResolvedValueOnce({ on: true, permission: true, roaming: true });
    expect(await orbCommand('status')).toEqual({ on: true, permission: true, roaming: true });
    expect(invokeMock).toHaveBeenLastCalledWith('plugin:ultroncommand|orb', { action: 'status' });
  });
  it('falls back to roaming ON when the plugin cannot be reached', async () => {
    invokeMock.mockRejectedValueOnce(new Error('no plugin'));
    expect(await orbCommand('status')).toEqual({ on: false, permission: false, roaming: true });
  });
});

const px = (...rgb: number[]) => new Uint8ClampedArray([5, 4, 6, 255, ...rgb, 255]);

it('knows a camera that is still black from a dark scene', () => {
  expect(isBlack(px(0, 0, 0))).toBe(true);
  expect(isBlack(px(40, 22, 12))).toBe(false); // dark wood
});

it('draws the orb until the humanoid can be seen, and in the camera view', () => {
  expect(shownLook('humanoid', false, false)).toBe('orb');
  expect(shownLook('humanoid', true, false)).toBe('humanoid');
  expect(shownLook('humanoid', true, true)).toBe('orb');
  expect(shownLook('orb', true, false)).toBe('orb');
});

describe('ttsErrorMessage', () => {
  it('turns VoicePlugin/Tauri TTS failures into short Korean hints', () => {
    expect(ttsErrorMessage('Text-to-speech is not ready')).toContain('아직 준비되지 않았어요');
    expect(ttsErrorMessage(new Error('LANG_MISSING_DATA'))).toContain('음성이 설치돼 있지 않아요');
    expect(ttsErrorMessage('plugin ultronvoice not found')).toContain('음성 플러그인');
    expect(ttsErrorMessage('이 휴대폰에 한국어 음성이 설치돼 있지 않아요.')).toBe('이 휴대폰에 한국어 음성이 설치돼 있지 않아요.');
    expect(ttsErrorMessage('')).toContain('재생하지 못했어요');
  });
});
