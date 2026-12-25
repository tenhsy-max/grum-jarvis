/**
 * Instant Korean commands, answered on the phone itself: no AI call, no key, no wait.
 *
 * Time and date come from the phone's clock in Korea time (Asia/Seoul), so the model
 * never has to guess — and stops answering "오늘은 2024년 5월 29일입니다".
 * Opening apps, alarms, timers and the rest reuse CommandPlugin.kt through lib/commands.ts.
 * Each pattern must cover the whole sentence; anything longer goes to the AI or Pilot.
 */
import type { Command } from './commands';
import { electricalCalc } from './electricalCalc';

export const KST = 'Asia/Seoul';

export type QuickResult =
  | { kind: 'answer'; text: string; speech: string } // shown and spoken at once, zero server calls
  | { kind: 'command'; command: Command }; // handed to CommandPlugin.kt (runCommand)

export type KstParts = { year: number; month: number; day: number; weekday: string; hour: number; minute: number };

const WEEKDAY: Record<string, string> = { Sun: '일요일', Mon: '월요일', Tue: '화요일', Wed: '수요일', Thu: '목요일', Fri: '금요일', Sat: '토요일' };

/** The wall clock in Korea (Asia/Seoul), whatever zone this device is set to. */
export function kstParts(now: Date = new Date()): KstParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: KST,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  });
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(now)) if (part.type !== 'literal') p[part.type] = part.value;
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    weekday: WEEKDAY[p.weekday] ?? p.weekday,
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
  };
}

/** "지금은 오후 12시 34분이에요." */
export function timeAnswer(now: Date = new Date()): string {
  const t = kstParts(now);
  const h12 = t.hour % 12 || 12;
  return `지금은 ${t.hour < 12 ? '오전' : '오후'} ${h12}시 ${t.minute}분이에요.`;
}

/** "오늘은 2026년 12월 25일 금요일이에요." */
export function dateAnswer(now: Date = new Date()): string {
  const t = kstParts(now);
  return `오늘은 ${t.year}년 ${t.month}월 ${t.day}일 ${t.weekday}이에요.`;
}

/** One line with the real current time, added to the model's system prompt so it never invents a date. */
export function nowContext(now: Date = new Date()): string {
  const t = kstParts(now);
  const hh = String(t.hour).padStart(2, '0');
  const mm = String(t.minute).padStart(2, '0');
  return `\n[지금 시각] ${t.year}년 ${t.month}월 ${t.day}일 ${t.weekday} ${hh}:${mm} (한국 시간, Asia/Seoul). 날짜·시각·요일을 물으면 이 값을 기준으로 답한다.`;
}

// ------------------------------------------------------------------- matching
const norm = (s: string): string =>
  s
    .trim()
    .toLowerCase()
    .replace(/[?!.,~…]+$/g, '')
    .replace(/^(?:구름아|자비스|헤이|hey|혹시)[,\s]+/i, '')
    .replace(/\s+/g, ' ');

// "몇 시야", "지금 시간", "시간 알려줘" …
const TIME_RE = /^(?:(?:지금|현재)\s*)?(?:(?:몇\s*시)(?:\s*(?:야|지|인가요|예요|에요|죠|입니까|세요|됐어))?|(?:시간|시각)(?:이|은|좀)?\s*(?:알려\s*(?:줘|줘요|주세요)?|뭐야|뭐지|뭐예요|어때|몇\s*시(?:\s*(?:야|지))?)|(?:지금|현재)\s*(?:시간|시각)(?:은|이)?)$/u;

// "오늘 며칠", "몇 월 며칠", "무슨 요일", "오늘 날짜" …
const DATE_RE = /^(?:오늘\s*)?(?:(?:몇\s*월\s*)?며칠|몇\s*일|무슨\s*요일|날짜|요일)(?:이|은)?\s*(?:이야|이지|이에요|이죠|인가요|인지|까지|알려\s*(?:줘|줘요|주세요)?|뭐야|뭐지|뭐예요|뭐니|일까)?$/u;

// Names people say → the launcher label CommandPlugin.kt's open() looks for.
const APP_LABELS: Record<string, string> = {
  카톡: '카카오톡',
  카카오톡: '카카오톡',
  카카오: '카카오톡',
  유튜브: 'YouTube',
  유튜브뮤직: 'YouTube Music',
  구름: '구름 자비스',
  구름자비스: '구름 자비스',
  구름홈: '구름 홈',
  크롬: 'Chrome',
  크롬브라우저: 'Chrome',
  전화: '전화',
  메시지: '메시지',
  문자: '메시지',
  카메라: '카메라',
  계산기: '계산기',
  시계: '시계',
  알람시계: '시계',
  캘린더: '캘린더',
  갤러리: '갤러리',
  사진: '갤러리',
  지도: '지도',
  네이버: '네이버',
  네이버지도: '네이버 지도',
  티맵: 'T map',
  인스타: 'Instagram',
  인스타그램: 'Instagram',
  페이스북: 'Facebook',
  플레이스토어: 'Play 스토어',
};

// Android settings pages (the same keys as CommandPlugin.kt's PAGES).
const SETTINGS_PAGES: Record<string, string> = {
  설정: 'main',
  와이파이: 'wifi',
  와이파이설정: 'wifi',
  블루투스: 'bluetooth',
  화면: 'display',
  디스플레이: 'display',
  소리: 'sound',
  배터리: 'battery',
  저장공간: 'storage',
  앱: 'apps',
  위치: 'location',
  알림: 'notifications',
};

const compact = (s: string): string => s.replace(/\s+/g, '');

const OPEN_END = /(?:열어\s*(?:줘|줘요|주세요)?|켜\s*(?:줘|줘요|주세요)?|실행\s*(?:해\s*줘?|해|해요)?|틀어\s*(?:줘|줘요|주세요)?|보여\s*줘|시작\s*해\s*줘?)$/u;

function appKey(raw: string): string {
  let s = raw.trim();
  for (let i = 0; i < 3; i++) s = s.replace(/(?:을|를|이|가|은|는|좀|앱|어플)$/u, '').trim();
  return s;
}

// "7시", "오후 7시 30분", "19시 05분" → the day/hour/minute command fields.
const PERIOD = '(오전|오후|아침|저녁|밤)';
const ALARM_TAIL = /^(?:알람\s*(?:맞춰\s*줘?|맞춰|설정\s*해\s*줘?|설정|울려\s*줘?|울려|해\s*줘?|해)?|깨워\s*줘?|깨워|맞춰\s*줘?|맞춰|알려\s*줘?|알려|울려\s*줘?|울려)$/u;

// The next Korea wall-clock time for a clock hour, whatever zone the device (or CI) is set to.
// 18:00 stays today, a bare 7 means the next 7 (morning or evening, whichever comes first).
function nextClockKst(hour: number, minute: number, now: Date, vague: boolean): { hour: number; minute: number } | null {
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const t = kstParts(now);
  const nowMin = t.hour * 60 + t.minute;
  // Korea has no daylight saving time, so minute arithmetic is exact.
  const step = vague ? 720 : 1440;
  let at = hour * 60 + minute;
  while (at <= nowMin) at += step;
  return { hour: Math.floor((at % 1440) / 60), minute: at % 60 };
}

function parseAlarm(t: string, now: Date): Command | null {
  const m = t.match(new RegExp(`^(?:알람\\s*)?(?:${PERIOD}\\s*)?(\\d{1,2})\\s*시(?:\\s*(\\d{1,2})\\s*분|\\s*(반))?\\s*(?:에|다|쯤)?\\s*(.*)$`, 'u'));
  if (!m) return null;
  const period = m[1] ?? '';
  let hour = Number(m[2]);
  const minute = m[4] ? 30 : Number(m[3] ?? 0);
  const rest = (m[5] ?? '').trim();
  if (rest && !ALARM_TAIL.test(rest)) return null;
  if (!rest && !/^알람/u.test(t)) return null; // a bare "7시" is not an alarm
  if (hour > 23 || minute > 59) return null;
  const pm = /오후|저녁|밤/u.test(period);
  const am = /오전|아침/u.test(period);
  if (pm && hour < 12) hour += 12;
  if (am && hour === 12) hour = 0;
  // "7시" has no 오전/오후, so it may mean 7 or 19 — whichever comes first. 오전/오후/아침 settle it.
  const vague = !pm && !am && hour >= 1 && hour <= 12;
  // The alarm rings on the phone's own clock; in Korea that is Korea time.
  const at = nextClockKst(hour, minute, now, vague);
  if (!at) return null;
  return { action: 'alarm', hour: at.hour, minute: at.minute, text: '' };
}

const TIMER_TAIL = /^(?:타이머\s*(?:맞춰\s*줘?|맞춰|돌려\s*줘?|돌려|시작\s*해\s*줘?|시작|켜\s*줘?)?|맞춰\s*줘?|맞춰|돌려\s*줘?|돌려|시작\s*해\s*줘?|시작|켜\s*줘?|(?:후|뒤)에\s*알려\s*줘?|알려\s*줘?|알려)$/u;

function parseTimer(t: string): Command | null {
  const m = t.match(/^(?:타이머\s*)?(?:(\d{1,3})\s*분(?:\s*(\d{1,2})\s*초)?|(\d{1,4})\s*초)\s*(.*)$/u);
  if (!m) return null;
  const seconds = m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2] ?? 0);
  const rest = (m[4] ?? '').trim();
  if (rest && !TIMER_TAIL.test(rest)) return null;
  // "10분" alone goes to the AI; a timer needs a timer word or "맞춰줘/돌려줘/후에 알려줘".
  if (!rest && !/^타이머/u.test(t)) return null;
  if (seconds < 1 || seconds > 86400) return null;
  return { action: 'timer', number: seconds };
}

const TORCH_RE = /^(?:손전등|플래시|후레쉬|랜턴)(?:\s*좀)?\s*(?:켜\s*줘?|켜|on|꺼\s*줘?|꺼|끄\s*줘?|끄|off)$/u;
const BATTERY_RE = /^(?:내\s*)?배터리(?:\s*(?:몇|얼마|어때|상태|잔량|알려\s*줘?|확인)(?:\s*(?:남았어|남았니|남았어요|이야|이지|이에요|인가요|야|지|예요))?)?$/u;
const VOL_UP_RE = /^(?:소리|볼륨|음량)\s*(?:좀\s*)?(?:올려\s*줘?|올려|높여\s*줘?|높여|키워\s*줘?|키워|up)$/u;
const VOL_DOWN_RE = /^(?:소리|볼륨|음량)\s*(?:좀\s*)?(?:내려\s*줘?|내려|줄여\s*줘?|줄여|낮춰\s*줘?|낮춰|down)$/u;
const VOL_SET_RE = /^(?:소리|볼륨|음량)\s*(?:을|를)?\s*(\d{1,3})\s*(?:%|프로|퍼센트)?(?:\s*(?:로|으로))?$/u;
const MUTE_RE = /^(?:음소거|무음|조용히\s*해\s*줘?|조용히\s*해)$/u;
const PLAY_RE = /^(?:음악|노래|뮤직)\s*(?:좀\s*)?(?:틀어\s*줘?|틀어|재생\s*해\s*줘?|재생|켜\s*줘?|켜|play)$/u;
const PAUSE_RE = /^(?:음악|노래|뮤직)\s*(?:좀\s*)?(?:멈춰\s*줘?|멈춰|꺼\s*줘?|꺼|정지|일시정지|스톱|stop|pause)$/u;
const NEXT_RE = /^(?:다음\s*(?:곡|노래)|다음\s*곡으로|다음\s*노래로|next)$/u;
const PREV_RE = /^(?:이전\s*(?:곡|노래)|전\s*곡|이전\s*곡으로|previous)$/u;

/** What one spoken or typed Korean sentence means, or null when it should go to the AI. */
export function quickCommand(said: string, now: Date = new Date()): QuickResult | null {
  const t = norm(said);
  if (!t) return null;

  const wantsTime = TIME_RE.test(t);
  const wantsDate = DATE_RE.test(t);
  if (wantsTime && wantsDate) {
    return { kind: 'answer', text: `${dateAnswer(now)} ${timeAnswer(now)}`, speech: `${dateAnswer(now)} ${timeAnswer(now)}` };
  }
  if (wantsTime) return { kind: 'answer', text: timeAnswer(now), speech: timeAnswer(now) };
  if (wantsDate) return { kind: 'answer', text: dateAnswer(now), speech: dateAnswer(now) };

  // 화이트박스 전기 공식: 값과 묻는 것이 분명하면 AI 없이 즉시·정확하게 답한다.
  const calc = electricalCalc(t);
  if (calc) return { kind: 'answer', text: calc.text, speech: calc.speech };

  const alarm = parseAlarm(t, now);
  if (alarm) return { kind: 'command', command: alarm };
  const timer = parseTimer(t);
  if (timer) return { kind: 'command', command: timer };

  if (BATTERY_RE.test(t) && t.length >= 3) return { kind: 'command', command: { action: 'battery' } };
  if (TORCH_RE.test(t)) return { kind: 'command', command: { action: 'torch', number: /꺼|끄|off$/u.test(t) ? 0 : 1 } };
  if (MUTE_RE.test(t)) return { kind: 'command', command: { action: 'volume', number: 0 } };
  if (VOL_UP_RE.test(t)) return { kind: 'command', command: { action: 'louder' } };
  if (VOL_DOWN_RE.test(t)) return { kind: 'command', command: { action: 'quieter' } };
  const vol = t.match(VOL_SET_RE);
  if (vol && Number(vol[1]) <= 100) return { kind: 'command', command: { action: 'volume', number: Number(vol[1]) } };
  if (PLAY_RE.test(t)) return { kind: 'command', command: { action: 'play' } };
  if (PAUSE_RE.test(t)) return { kind: 'command', command: { action: 'pause' } };
  if (NEXT_RE.test(t)) return { kind: 'command', command: { action: 'next' } };
  if (PREV_RE.test(t)) return { kind: 'command', command: { action: 'previous' } };

  // "카톡 열어", "유튜브 틀어줘", "설정 열어줘" …
  const end = t.match(OPEN_END);
  if (end) {
    const key = compact(appKey(t.slice(0, end.index)));
    const page = SETTINGS_PAGES[key];
    if (page) return { kind: 'command', command: { action: 'settings', text: page } };
    const label = APP_LABELS[key];
    if (label) return { kind: 'command', command: { action: 'open', text: label } };
  }
  return null;
}
