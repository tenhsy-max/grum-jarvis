/**
 * 🪂 구름 다이브 — 말로 폰의 모든 앱을 조종한다.
 *
 * Kotlin 쪽 DiveService(접근성 서비스)가 화면을 읽어 번호표(1..N)를 띄우고 누르기·스크롤·뒤로·홈·입력·앱 열기를
 * 실행해요. 이 모듈은 자비스 HUD(PhoneHud·UltronPage)가 DivePlugin(plugin:ultrondive)으로 다이브를 켜고 끄고
 * 상태를 읽는 다리예요.
 *
 * - 접근성 서비스는 주인이 Android 설정에서 한 번 켜야 해요 → allowDive() 가 설정 화면을 열어요.
 * - 다이브의 AI 판단은 Kotlin(DiveService)이 앱 설정의 구름 연결(LiveCloverStore → clover /v1/dive/step)으로 해요.
 *   그래서 이 파일에는 fetch·AbortSignal 이 없어요 (구형 Android WebView(A42)에는 AbortSignal 조합 함수가 없어요 — PR #8 anySignal 참고).
 */
import { invoke } from '@tauri-apps/api/core';
import { onPhone } from './phone';

export type DivePhase = 'off' | 'running' | 'listening';

/** DivePlugin.state() 그대로: 열쇠·화면 글자는 들어 있지 않아요. */
export type DiveState = {
  ready: boolean; // 접근성 서비스 '구름 자비스 다이브'가 켜져 있나
  active: boolean; // 다이브가 켜져 있나
  phase: DivePhase | string;
  goal: string; // 지금 목표(빈 값이면 듣기만)
  last: string; // 마지막 한 줄 소식
  numbers: boolean; // 번호표가 떠 있나
  sessionLeftMs: number; // 10분 세션에 남은 ms
};

export const DIVE_OFF: DiveState = { ready: false, active: false, phase: 'off', goal: '', last: '', numbers: false, sessionLeftMs: 0 };

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
const call = invoke as unknown as InvokeFn;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** plugin 이 돌려준 값(어떤 모양이든)을 안전한 DiveState 로. */
export function toDiveState(raw: unknown): DiveState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    ready: r.ready === true,
    active: r.active === true,
    phase: text(r.phase) || 'off',
    goal: text(r.goal),
    last: text(r.last),
    numbers: r.numbers === true,
    sessionLeftMs: typeof r.sessionLeftMs === 'number' ? r.sessionLeftMs : 0,
  };
}

export const DIVE_NEED_ACCESSIBILITY = "다이브는 Android 접근성 설정에서 '구름 자비스 다이브'를 한 번 켜야 움직여요.";
export const DIVE_ABOUT =
  "다이브는 말로 다른 앱을 조종해요. 화면의 누를 곳에 번호표를 띄우고, 누르기·스크롤·뒤로·홈·입력·앱 열기를 대신해요. 결제·송금·비밀번호는 건드리지 않고, 되돌리기 어려운 버튼(보내기·삭제 등)은 먼저 물어봐요. 멈춤은 배지 '탭 멈춤'·\"멈춰\"·퀵타일.";
export const DIVE_RUNNING_HINT = "🪂 다이브가 켜져 있어요. 위쪽 '탭 멈춤' 배지를 누르거나 \"멈춰\"라고 말하면 멈춰요. 다른 앱으로 가서 말해 보세요.";

/** 지금 다이브 상태. Android 가 아니거나 플러그인이 없으면 꺼진 상태. */
export async function diveState(fn: InvokeFn = call): Promise<DiveState> {
  if (!onPhone()) return DIVE_OFF;
  try {
    return toDiveState(await fn('plugin:ultrondive|state'));
  } catch {
    return DIVE_OFF;
  }
}

/** Android 접근성 설정을 연다 — '구름 자비스 다이브' 스위치는 주인이 직접 켠다. */
export async function allowDive(fn: InvokeFn = call): Promise<void> {
  if (!onPhone()) return;
  try {
    await fn('plugin:ultrondive|allow');
  } catch {
    /* 설정 화면을 못 열어도 앱은 살아 있음 */
  }
}

/** 다이브 켜기. goal 이 비면 '무엇을 해 줄까요?' 하고 듣기부터, 있으면 그 목표로 바로. 접근성이 꺼져 있으면 DIVE_OFF. */
export async function startDive(goal = '', fn: InvokeFn = call): Promise<DiveState> {
  if (!onPhone()) return DIVE_OFF;
  try {
    return toDiveState(await fn('plugin:ultrondive|start', { goal }));
  } catch {
    return DIVE_OFF;
  }
}

/** 다이브 멈춤 — 배지·번호표도 곧바로 내려간다. */
export async function stopDive(fn: InvokeFn = call): Promise<DiveState> {
  if (!onPhone()) return DIVE_OFF;
  try {
    return toDiveState(await fn('plugin:ultrondive|stop'));
  } catch {
    return DIVE_OFF;
  }
}

export type DiveTrigger = { kind: 'start'; goal: string } | { kind: 'stop' } | null;

/** DiveRules.kt · DiveVoice.isStop 과 같은 규칙 (A42 앱이 켜져 있을 때의 말 인식용). */
const STOP = /^\s*(?:(?:구름\s*)?다이브\s*(?:를\s*)?(?:그만(?:해|둬|하기)?|끝(?:내|내기)?|종료(?:해|하기)?|멈춰(?:\s*줘|\s*주세요)?|중지(?:해)?|정지(?:해)?)|(?:그만|그만해|그만둬|그만하기|멈춰|멈춰\s*줘|멈춰\s*주세요|중지|정지))\s*[.!?~]*\s*$/;
const START_ONLY = new Set(['켜줘', '켜', '시작', '시작해', '시작해줘', '시작할게', 'on', 'start']);
const LEAD_PUNCT = /^[\s:,\-!]+/;

/** 말에서 다이브 명령을 읽는다 — 시작(목표) · 종료 · 아니면 null. DiveRules.triggerGoal 과 같은 규칙. */
export function diveTrigger(said: string): DiveTrigger {
  const s = (said ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (STOP.test(s)) return { kind: 'stop' };
  for (const h of ['구름 다이브', '다이브 모드', '다이브']) {
    if (!s.startsWith(h)) continue;
    if (s.length === h.length) return { kind: 'start', goal: '' };
    const n = s[h.length];
    if (n === ' ' || n === ':' || n === ',' || n === '-' || n === '!' || n === '\t') {
      let rest = s.slice(h.length).replace(LEAD_PUNCT, '').trim();
      if (h === '다이브' && rest.startsWith('모드')) rest = rest.slice(2).replace(LEAD_PUNCT, '').trim();
      return { kind: 'start', goal: START_ONLY.has(rest.replace(/ /g, '')) ? '' : rest };
    }
    if (h === '다이브' && s.startsWith('다이브모드')) {
      const rest = s.slice('다이브모드'.length).replace(LEAD_PUNCT, '').trim();
      return { kind: 'start', goal: START_ONLY.has(rest.replace(/ /g, '')) ? '' : rest };
    }
    return null; // "다이브를", "다이브가" … 보통 명사
  }
  return null;
}

/** HUD 한 줄 상태 문구. */
export function diveStatusLine(s: DiveState): string {
  if (!s.active) return DIVE_NEED_ACCESSIBILITY;
  if (s.phase === 'listening') return '🎙️ 듣는 중 — 하고 싶은 일을 말해 주세요.';
  return s.goal ? `🪂 실행 중: ${s.goal}` : '🪂 실행 중…';
}
