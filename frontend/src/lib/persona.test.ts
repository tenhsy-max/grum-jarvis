import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, PERSONAS, PERSONA_IDS, TONES, TONE_IDS, voiceDefaults } from './persona';

const NOW = new Date('2026-12-25T09:00:00+09:00');

describe('Grum Jarvis persona prompt (PersonaPlex principle 3)', () => {
  it('has the three role presets and three tones', () => {
    expect(PERSONA_IDS).toEqual(['jarvis', 'friend', 'coach']);
    expect(TONE_IDS).toEqual(['calm', 'warm', 'lively']);
    expect(PERSONAS.jarvis.label).toBe('구름 자비스 비서');
    expect(PERSONAS.friend.label).toBe('친한 친구');
    expect(PERSONAS.coach.label).toBe('코칭 파트너');
    expect(TONES.warm.label).toBe('따뜻하게');
  });

  it('writes a Korean identity prompt in ko-KR, with role, tone, length and call name', () => {
    const p = buildSystemPrompt({ lang: 'ko-KR', replyStyle: 'short', callMe: '승룡', persona: 'coach', tone: 'warm', now: NOW });
    expect(p).toContain('구름 자비스(Grum Jarvis)');
    expect(p).toContain('코칭 파트너');
    expect(p).toContain('따뜻하고');
    expect(p).toContain('"승룡"');
    expect(p).toContain('1~3문장');
    expect(p).toContain('마크다운');
    expect(p).toContain('모델 이름');
    expect(p).toContain('지금 시각');
  });

  it('defaults to the Jarvis secretary persona, calm tone, and no time in brief mode', () => {
    const p = buildSystemPrompt({ lang: 'ko-KR', replyStyle: 'detailed' }, true);
    expect(p).toContain(PERSONAS.jarvis.ko);
    expect(p).toContain(TONES.calm.ko);
    expect(p).toContain('내용은 충분히');
    expect(p).not.toContain('지금 시각');
    expect(p).not.toContain('라고 가끔 부르세요');
  });

  it('keeps English rules for other languages and adds the persona in English', () => {
    const p = buildSystemPrompt({ lang: 'en-US', replyStyle: 'short', persona: 'friend', tone: 'lively', now: NOW });
    expect(p).toContain('Grum Jarvis');
    expect(p).toContain('close friend');
    expect(p).toContain('bright and upbeat');
    expect(p).toContain('Reply in English');
    expect(p).toContain('The current time is');
    const pt = buildSystemPrompt({ lang: 'pt-BR', replyStyle: 'short', now: NOW });
    expect(pt).toContain('Brazilian Portuguese');
    const hi = buildSystemPrompt({ lang: 'hi-IN', replyStyle: 'short', now: NOW });
    expect(hi).toContain('Devanagari');
  });

  it('maps persona + tone to TTS rate/pitch defaults', () => {
    expect(voiceDefaults('jarvis', 'calm')).toEqual({ rate: 1.05, pitch: 1 });
    expect(voiceDefaults('friend', 'lively')).toEqual({ rate: 1.21, pitch: 1.11 });
    expect(voiceDefaults('coach', 'warm')).toEqual({ rate: 0.96, pitch: 1.01 });
    for (const id of PERSONA_IDS) {
      for (const t of TONE_IDS) {
        const v = voiceDefaults(id, t);
        expect(v.rate).toBeGreaterThanOrEqual(0.7);
        expect(v.rate).toBeLessThanOrEqual(1.5);
        expect(v.pitch).toBeGreaterThanOrEqual(0.6);
        expect(v.pitch).toBeLessThanOrEqual(1.4);
      }
    }
  });
});
