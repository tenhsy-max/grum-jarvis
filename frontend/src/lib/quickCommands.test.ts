import { expect, it } from 'vitest';
import { dateAnswer, kstParts, nowContext, quickCommand, timeAnswer } from './quickCommands';

// 2026-12-25 12:34 Friday in Korea (03:34 UTC).
const NOW = new Date('2026-12-25T03:34:00Z');

it('reads the Korean wall clock from any device zone', () => {
  expect(kstParts(NOW)).toEqual({ year: 2026, month: 12, day: 25, weekday: '금요일', hour: 12, minute: 34 });
  expect(timeAnswer(NOW)).toBe('지금은 오후 12시 34분이에요.');
  expect(dateAnswer(NOW)).toBe('오늘은 2026년 12월 25일 금요일이에요.');
  expect(dateAnswer(new Date('2026-12-25T15:05:00Z'))).toContain('2026년 12월 26일 토요일');
  expect(timeAnswer(new Date('2026-12-25T00:05:00Z'))).toBe('지금은 오전 9시 5분이에요.');
  expect(nowContext(NOW)).toContain('2026년 12월 25일 금요일 12:34');
});

it.each(['몇 시', '몇 시야?', '지금 시간', '시간 알려줘', '구름아 지금 몇 시야', '현재 시각 알려주세요'])(
  'answers the time at once: %s',
  (said) => {
    const r = quickCommand(said, NOW);
    expect(r).toEqual({ kind: 'answer', text: '지금은 오후 12시 34분이에요.', speech: '지금은 오후 12시 34분이에요.' });
  },
);

it.each(['오늘 며칠', '오늘 며칠이야?', '몇 월 며칠이지', '무슨 요일이야', '오늘 무슨 요일', '오늘 날짜', '오늘 날짜 알려줘'])(
  'answers the date at once: %s',
  (said) => {
    const r = quickCommand(said, NOW);
    expect(r).toEqual({ kind: 'answer', text: '오늘은 2026년 12월 25일 금요일이에요.', speech: '오늘은 2026년 12월 25일 금요일이에요.' });
  },
);

it.each([
  ['카톡 열어', { action: 'open', text: '카카오톡' }],
  ['카카오톡 열어줘', { action: 'open', text: '카카오톡' }],
  ['유튜브 열어', { action: 'open', text: 'YouTube' }],
  ['유튜브 틀어줘', { action: 'open', text: 'YouTube' }],
  ['구름 열어', { action: 'open', text: '구름 자비스' }],
  ['설정 열어', { action: 'settings', text: 'main' }],
  ['와이파이 설정 열어줘', { action: 'settings', text: 'wifi' }],
])('opens apps as a CommandPlugin command: %s', (said, command) => {
  expect(quickCommand(said, NOW)).toEqual({ kind: 'command', command });
});

// NOW is 12:34, so a bare "7시" is the next one: 19:00.
it.each([
  ['7시에 알람', 19, 0],
  ['알람 7시 30분', 19, 30],
  ['오후 7시 알람 맞춰줘', 19, 0],
  ['아침 6시에 깨워줘', 6, 0],
  ['19시 알람', 19, 0],
  ['7시 반 알람', 19, 30],
  ['오전 9시 알람', 9, 0],
])('sets alarms from Korean: %s', (said, hour, minute) => {
  expect(quickCommand(said, NOW)).toEqual({ kind: 'command', command: { action: 'alarm', hour, minute, text: '' } });
});

// 00:05 KST (15:05 UTC the day before): a bare "7시" is 07:00 today, not 19:00.
it.each([
  ['7시 알람', 7, 0],
  ['오전 9시 알람', 9, 0],
  ['오후 3시 알람', 15, 0],
  ['알람 12시', 12, 0],
])(
  'sets alarms on Korea time around KST midnight: %s',
  (said, hour, minute) => {
    expect(quickCommand(said, new Date('2026-12-25T15:05:00Z'))).toEqual({
      kind: 'command',
      command: { action: 'alarm', hour, minute, text: '' },
    });
  },
);

// 전기기기·전기기사 공식: 확실하면 AI·서버 없이 바로 답한다.
it.each([
  ['전압 220V 저항 10옴 전류', '최종 답: 22 A', '전류는 22암페어예요.'],
  ['60Hz 4극 동기속도', '최종 답: 1800 rpm', '동기속도는 1800알피엠이에요.'],
  ['동기속도 1800 회전수 1710 슬립', '최종 답: 5 %', '슬립은 5퍼센트예요.'],
  ['3상 380V 10A 역률 0.8 전력', '최종 답: 5.265 kW', '유효전력은 5.265킬로와트예요.'],
])(
  'answers electric formulas at once: %s',
  (said, final, speech) => {
    const r = quickCommand(said, NOW);
    expect(r?.kind).toBe('answer');
    if (r?.kind === 'answer') {
      expect(r.text).toContain('공식: ');
      expect(r.text).toContain('대입: ');
      expect(r.text).toContain(final);
      expect(r.speech).toBe(speech);
    }
  },
);

it.each([
  '전압 220V 저항 10옴 전류와 전력을 구해줘',
  '3상 380V 10A 전력',
  '전압 220V',
  '동기속도와 슬립의 차이를 설명해 줘',
])('leaves ambiguous electric word problems to the AI: %s', (said) => {
  expect(quickCommand(said, NOW)).toBeNull();
});

it.each([
  ['10분 타이머', 600],
  ['타이머 1분 30초', 90],
  ['5분 후에 알려줘', 300],
  ['45초 타이머 맞춰줘', 45],
])('starts timers from Korean: %s', (said, number) => {
  expect(quickCommand(said, NOW)).toEqual({ kind: 'command', command: { action: 'timer', number } });
});

it.each([
  ['배터리 몇이야', { action: 'battery' }],
  ['손전등 켜줘', { action: 'torch', number: 1 }],
  ['손전등 꺼', { action: 'torch', number: 0 }],
  ['볼륨 올려줘', { action: 'louder' }],
  ['볼륨 40프로', { action: 'volume', number: 40 }],
  ['음소거', { action: 'volume', number: 0 }],
  ['노래 틀어줘', { action: 'play' }],
  ['음악 멈춰', { action: 'pause' }],
  ['다음 곡', { action: 'next' }],
])('maps the other quick controls: %s', (said, command) => {
  expect(quickCommand(said, NOW)).toEqual({ kind: 'command', command });
});

it.each([
  '오늘 하루 계획 짜 줘',
  '지금 시간에 대해 설명해 줘',
  '7시',
  '10분',
  '알람 맞춰줘',
  '문 열어',
  '전기기사 2026년 시험 일정 알려줘',
  '오늘 날씨 어때',
  '카톡으로 엄마한테 메시지 보내 줘',
  '배터리 작동 원리가 뭐야',
  '',
])('leaves to the AI: %s', (said) => {
  expect(quickCommand(said, NOW)).toBeNull();
});
