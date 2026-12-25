import { describe, expect, it } from 'vitest';
import { decideHeard, earsActive, hasSpeech, shouldBargeOnPartial, STOP_WORDS, stripWake, WAKE_RE } from './voiceFlow';

describe('STOP_WORDS (Korean + English)', () => {
  it.each(['그만', '그만.', '멈춰줘!', '잠깐만', '됐어', '구름 그만', '스톱', 'stop', 'Ultron wait'])('stops on %s', (s) => {
    expect(STOP_WORDS.test(s)).toBe(true);
  });
  it.each(['그만두고 뭐하지', '잠깐 다른 거 물어볼게', '오늘 날씨 알려줘', 'stop the music and tell me a joke'])('does not stop on %s', (s) => {
    expect(STOP_WORDS.test(s)).toBe(false);
  });
});

describe('hasSpeech', () => {
  it('speaks Korean, Hindi and Latin sentences, and skips punctuation-only fragments', () => {
    expect(hasSpeech('일어나시는 시간을 확인하고, 그 시간을 기준으로 하루 일과를 구성해 드리겠습니다.')).toBe(true);
    expect(hasSpeech('नमस्ते, मैं आपकी मदद कर सकता हूँ।')).toBe(true);
    expect(hasSpeech('OK.')).toBe(true);
    expect(hasSpeech('···')).toBe(false);
    expect(hasSpeech('…')).toBe(false);
    expect(hasSpeech('😊')).toBe(false);
  });
});

describe('wake word', () => {
  it('finds Korean and English wake words and cuts them off', () => {
    expect(WAKE_RE.test('구름아 오늘 날씨 어때')).toBe(true);
    expect(WAKE_RE.test('자비스 일정 알려줘')).toBe(true);
    expect(WAKE_RE.test('ultron what time is it')).toBe(true);
    expect(WAKE_RE.test('구름이가 뭐야')).toBe(false); // "구름이" not a wake word
    expect(stripWake('구름아 오늘 날씨 어때')).toBe('오늘 날씨 어때');
    expect(stripWake('ultron what time is it')).toBe('what time is it');
  });
});

describe('full duplex (PersonaPlex principle 1)', () => {
  it('keeps the mic on while thinking/speaking only when fullDuplex is on', () => {
    expect(earsActive('listening', false, true)).toBe(true);
    expect(earsActive('speaking', false, true)).toBe(false);
    expect(earsActive('speaking', true, true)).toBe(true);
    expect(earsActive('thinking', true, true)).toBe(true);
    expect(earsActive('idle', true, true)).toBe(false);
    expect(earsActive('listening', true, false)).toBe(false); // mic off always stops the ears
  });
});

describe('barge-in (PersonaPlex principle 2)', () => {
  const base = { bargeIn: true, stopWord: false, barge: false };
  it('answers normally while listening', () => {
    expect(decideHeard({ ...base, phase: 'listening' })).toBe('answer');
  });
  it('stops at once on a stop word or a real barge during speaking/thinking', () => {
    expect(decideHeard({ ...base, phase: 'speaking', stopWord: true })).toBe('interrupt-stop');
    expect(decideHeard({ ...base, phase: 'thinking', barge: true })).toBe('interrupt-answer');
  });
  it('ignores echo or noise, and everything when barge-in is off', () => {
    expect(decideHeard({ ...base, phase: 'speaking' })).toBe('ignore-echo');
    expect(decideHeard({ ...base, bargeIn: false, phase: 'speaking', barge: true })).toBe('ignore-echo');
  });
  it('fires on partial results only while the voice is busy and both switches are on', () => {
    const p = { phase: 'speaking' as const, fullDuplex: true, bargeIn: true, stopWord: false, barge: true };
    expect(shouldBargeOnPartial(p)).toBe(true);
    expect(shouldBargeOnPartial({ ...p, barge: false })).toBe(false);
    expect(shouldBargeOnPartial({ ...p, fullDuplex: false })).toBe(false);
    expect(shouldBargeOnPartial({ ...p, bargeIn: false })).toBe(false);
    expect(shouldBargeOnPartial({ ...p, phase: 'listening' })).toBe(false);
    expect(shouldBargeOnPartial({ ...p, phase: 'thinking' })).toBe(true);
  });
});
