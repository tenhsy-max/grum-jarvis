/** Pilot on the phone: PilotService.kt reads the screen and taps; this hands it the request and the AIs to ask. */
import { invoke } from '@tauri-apps/api/core';
import { CLOVER_BASE, errorText, pcKeys, routes } from './brain';
import type { PhoneLink } from './phone';

/** old: Android 10 or earlier. off: not allowed yet in Android's Accessibility settings. */
export const pilotState = (): Promise<'old' | 'off' | 'ready'> =>
  invoke<{ state: 'old' | 'off' | 'ready' }>('plugin:ultronpilot|state').then((r) => r.state, () => 'old');
export const allowPilot = () => invoke('plugin:ultronpilot|allow').catch(() => undefined);

/** The 구름(clover) worker: its /v1/chat/completions has a Pilot pass-through when asked with `mode: 'pilot'`. */
export const CLOVER_PILOT_HOST = new URL(CLOVER_BASE).host;

/** Hosts PilotService may talk to — the same list as PilotPlugin.kt's CLOUDS. */
const DRIVING_HOSTS = new Set([
  'integrate.api.nvidia.com',
  'openrouter.ai',
  'generativelanguage.googleapis.com',
  'api.anthropic.com',
  'api.openai.com',
  'api.z.ai',
  CLOVER_PILOT_HOST,
]);

export type PilotWay = { url: string; key: string; body: string; mode?: 'pilot' };

/** The clouds that may drive, in your order. Gemma is too slow for it, so it never does.
 *  구름(clover) is asked in Pilot mode (`mode: 'pilot'` → `x-grum-mode: pilot` in PilotService.kt),
 *  so the one 구름 key the phone already has can drive Pilot too. */
export const pilotRoutes = (link: PhoneLink, pc = pcKeys()): PilotWay[] =>
  routes(link, pc, [], null, false, { temperature: 0, max_tokens: 400 }, true).flatMap((r) => {
    if (!('url' in r)) return [];
    const host = new URL(r.url).host;
    if (!DRIVING_HOSTS.has(host)) return [];
    return [{ url: r.url, key: r.key, body: JSON.stringify(r.body), ...(host === CLOVER_PILOT_HOST ? { mode: 'pilot' as const } : {}) }];
  });

const NEED_KEY =
  '파일럿을 쓰려면 화면 조작을 따라 할 수 있는 AI 키가 필요해요. 설정 → 내 AI 키에서 무료 키(NVIDIA·OpenRouter·Google)를 추가하거나 구름(clover) 열쇠를 넣어 주세요.';
const CLOVER_NOT_READY =
  '구름이 지금은 파일럿 명령 형식으로 답하지 못했어요. 잠시 후 다시 해 보거나, 설정 → 내 AI 키에서 무료 키(NVIDIA·OpenRouter·Google)를 추가하면 파일럿이 더 안정적으로 동작해요.';

/** Can this phone drive Pilot now? Needs at least one key: a free AI key or the 구름(clover) one. */
export function pilotReady(link: PhoneLink, pc = pcKeys()): { ok: boolean; why: string } {
  if (pilotRoutes(link, pc).length) return { ok: true, why: '' };
  return { ok: false, why: NEED_KEY };
}

/** Does the request; resolves to what Ultron says at the end. */
export async function fly(request: string, link: PhoneLink, signal: AbortSignal): Promise<string> {
  const ready = pilotReady(link);
  if (!ready.ok) return ready.why;
  const ways = pilotRoutes(link);
  const cloverOnly = ways.length > 0 && ways.every((w) => w.mode === 'pilot');
  const halt = () => void invoke('plugin:ultronpilot|halt').catch(() => undefined);
  signal.addEventListener('abort', halt);
  try {
    const said = (await invoke<{ said: string }>('plugin:ultronpilot|fly', { request, routes: ways })).said;
    // The clover server's Pilot pass-through may not be deployed yet: it answered like a chat friend, not with Pilot steps.
    if (cloverOnly && /알아내지 못해서 멈췄어요|명령/.test(said)) return CLOVER_NOT_READY;
    return said;
  } catch (e) {
    const m = errorText(e);
    if (m === 'off') return 'Android의 접근성 설정에서 파일럿이 꺼져 있어요. 설정에서 “구름 자비스 파일럿”을 켜 주세요.';
    if (m === 'no AI') return NEED_KEY;
    return `파일럿을 시작하지 못했어요 (${m}).`;
  } finally {
    signal.removeEventListener('abort', halt);
  }
}
