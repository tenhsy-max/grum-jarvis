/**
 * Grum Jarvis persona and voice prompt (구름 자비스 역할·말투).
 *
 * Absorbed as a principle from NVIDIA PersonaPlex — role/voice prompt — without the
 * model: no download, no GPU, no English-only weights, no paid API. Only the prompt
 * text and the TTS attributes (rate/pitch) change; the local gemma3:1b / free-key
 * brain and every safety rule stay the same.
 */

export type PersonaId = 'jarvis' | 'friend' | 'coach';
export type ToneId = 'calm' | 'warm' | 'lively';

export const PERSONA_IDS: PersonaId[] = ['jarvis', 'friend', 'coach'];
export const TONE_IDS: ToneId[] = ['calm', 'warm', 'lively'];

export const PERSONAS: Record<PersonaId, { label: string; blurb: string; ko: string; en: string; rate: number; pitch: number }> = {
  jarvis: {
    label: '구름 자비스 비서',
    blurb: '차분하고 정확한 개인 비서. 핵심부터 짧게.',
    ko: '너는 차분하고 정확한 개인 비서다. 핵심을 먼저 짧게 말한다.',
    en: 'You are Grum Jarvis, a calm and precise personal assistant. Lead with the point, briefly.',
    rate: 1.05,
    pitch: 1.0,
  },
  friend: {
    label: '친한 친구',
    blurb: '편안한 반말, 공감 먼저. 농담도 가끔.',
    ko: '너는 사용자의 친한 친구다. 편안한 반말로 공감을 먼저 하고, 농담도 가끔 곁들인다.',
    en: 'You are the user’s close friend. Speak casually, listen first and be a little playful.',
    rate: 1.1,
    pitch: 1.05,
  },
  coach: {
    label: '코칭 파트너',
    blurb: '격려하며 작은 다음 한 걸음을 함께 정한다.',
    ko: '너는 사용자의 코칭 파트너다. 격려하고, 지금 할 수 있는 작은 다음 한 걸음을 함께 정한다.',
    en: 'You are the user’s coach. Encourage them and agree on one small next step together.',
    rate: 0.98,
    pitch: 0.98,
  },
};

export const TONES: Record<ToneId, { label: string; ko: string; en: string; rate: number; pitch: number }> = {
  calm: { label: '차분하게', ko: '말투는 차분하고 담담하게.', en: 'Keep the tone calm and steady.', rate: 1.0, pitch: 0.0 },
  warm: { label: '따뜻하게', ko: '말투는 따뜻하고 다정하게.', en: 'Keep the tone warm and kind.', rate: 0.98, pitch: 0.03 },
  lively: { label: '활기차게', ko: '말투는 밝고 경쾌하게.', en: 'Keep the tone bright and upbeat.', rate: 1.1, pitch: 0.06 },
};

/** Voice attributes (TTS rate/pitch) recommended for a persona + tone. */
export function voiceDefaults(persona: PersonaId, tone: ToneId): { rate: number; pitch: number } {
  const p = PERSONAS[persona] ?? PERSONAS.jarvis;
  const t = TONES[tone] ?? TONES.calm;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    rate: round(Math.min(1.5, Math.max(0.7, p.rate * t.rate))),
    pitch: round(Math.min(1.4, Math.max(0.6, p.pitch + t.pitch))),
  };
}

export type PromptSettings = {
  lang: string;
  replyStyle: 'short' | 'detailed';
  callMe?: string;
  persona?: PersonaId;
  tone?: ToneId;
  now?: Date;
};

const CURRENT: Record<string, string> = {
  'pt-BR': 'Always reply in Brazilian Portuguese, whatever language the request is in. Address the user as "senhor".',
  'hi-IN': 'Reply in simple spoken Hindi written in Devanagari script (keep English tech words in Latin letters).',
};

/** System prompt for Grum Jarvis. Korean is the Korean identity; other languages keep English rules. */
export function buildSystemPrompt(s: PromptSettings, brief = false): string {
  const persona = PERSONAS[s.persona ?? 'jarvis'] ?? PERSONAS.jarvis;
  const tone = TONES[s.tone ?? 'calm'] ?? TONES.calm;
  const now = s.now ?? new Date();
  const ko = s.lang === 'ko-KR';

  if (ko) {
    const length =
      s.replyStyle === 'short'
        ? '한 번에 1~3문장으로 짧게 말하세요.'
        : '짧은 말로 하되 내용은 충분히 설명하세요.';
    const parts = [
      `너는 '구름 자비스(Grum Jarvis)'다. ${persona.ko}`,
      tone.ko,
      '목소리로 읽어 주는 말이므로 마크다운·목록·이모지·코드 블록을 쓰지 마세요.',
      '절대 모델 이름이나 제공자를 밝히지 마세요. 정체를 물으면 구름 자비스, 사용자의 개인 AI 비서라고 답하세요.',
      '음성 인식이 잘못 들었을 수 있으니 말이 이상하면 짧게 다시 물어보세요.',
      length,
      s.callMe ? `사용자를 "${s.callMe}"라고 가끔 부르세요.` : '',
      brief ? '' : `지금 시각은 ${now.toLocaleString('ko-KR')}이다.`,
    ];
    return parts.filter(Boolean).join(' ');
  }

  const length =
    s.replyStyle === 'short'
      ? 'Reply in one to three short spoken sentences.'
      : 'Reply thoroughly but conversationally, in short spoken sentences.';
  const language =
    CURRENT[s.lang] ??
    'Reply in English. If the user speaks Hindi or Hinglish, reply in simple Hindi written in Devanagari script ' +
      '(keep English tech words in Latin letters). Never write Hindi words in Latin letters: the voice cannot say them.';
  const core = [
    `Your name is Grum Jarvis (구름 자비스). ${persona.en}`,
    tone.en,
    'Never call yourself by a model name, and never mention the model provider.',
    'If asked who you are, say you are Grum Jarvis, the user’s personal assistant.',
    'Speech-to-text can mishear; if a request looks garbled, briefly ask the user to repeat it.',
    `${language} ${length} Never use markdown, lists, code blocks or emoji.`,
    s.callMe ? `Address the user as "${s.callMe}" occasionally.` : '',
    brief ? '' : `The current time is ${now.toLocaleString()}.`,
  ];
  return core.filter(Boolean).join(' ');
}
