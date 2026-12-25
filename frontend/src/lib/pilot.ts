/** Pilot on the phone: PilotService.kt reads the screen and taps; this hands it the request and the AIs to ask. */
import { invoke } from '@tauri-apps/api/core';
import { errorText, isCloverBase, pcKeys, routes } from './brain';
import type { PhoneLink } from './phone';

/** old: Android 10 or earlier. off: not allowed yet in Android's Accessibility settings. */
export const pilotState = (): Promise<'old' | 'off' | 'ready'> =>
  invoke<{ state: 'old' | 'off' | 'ready' }>('plugin:ultronpilot|state').then((r) => r.state, () => 'old');
export const allowPilot = () => invoke('plugin:ultronpilot|allow').catch(() => undefined);

/** Hosts PilotService may talk to — the same list as PilotPlugin.kt's CLOUDS. */
const DRIVING_HOSTS = new Set([
  'integrate.api.nvidia.com',
  'openrouter.ai',
  'generativelanguage.googleapis.com',
  'api.anthropic.com',
  'api.openai.com',
  'api.z.ai',
]);

/** The clouds that may drive, in your order. Gemma is too slow for it, so it never does.
 *  구름(clover) answers as a chat friend and ignores Pilot's command rules, so it is left out:
 *  PilotPlugin would drop it anyway, and the user gets a clear Korean note instead of "no AI". */
export const pilotRoutes = (link: PhoneLink, pc = pcKeys()) =>
  routes(link, pc, [], null, false, { temperature: 0, max_tokens: 400 }, true).flatMap((r) =>
    'url' in r && DRIVING_HOSTS.has(new URL(r.url).host) ? [{ url: r.url, key: r.key, body: JSON.stringify(r.body) }] : [],
  );

const CLOVER_ONLY =
  '파일럿은 구름(clover) 대화 연결로는 화면을 조작할 수 없어요. 설정 → 내 AI 키에서 무료 키(NVIDIA·OpenRouter·Google)를 하나 추가하면 파일럿을 쓸 수 있어요.';
const NEED_KEY =
  '파일럿을 쓰려면 화면 조작을 따라 할 수 있는 AI 키가 필요해요. 설정 → 내 AI 키에서 무료 키(NVIDIA·OpenRouter·Google)를 추가해 주세요.';

/** Can this phone drive Pilot now? If the only connection is 구름(clover), `why` says so in Korean. */
export function pilotReady(link: PhoneLink, pc = pcKeys()): { ok: boolean; why: string } {
  if (pilotRoutes(link, pc).length) return { ok: true, why: '' };
  return { ok: false, why: isCloverBase(link.cloudBase || '') && !!link.cloudKey?.trim() ? CLOVER_ONLY : NEED_KEY };
}

/** Does the request; resolves to what Ultron says at the end. */
export async function fly(request: string, link: PhoneLink, signal: AbortSignal): Promise<string> {
  const ready = pilotReady(link);
  if (!ready.ok) return ready.why;
  const ways = pilotRoutes(link);
  const halt = () => void invoke('plugin:ultronpilot|halt').catch(() => undefined);
  signal.addEventListener('abort', halt);
  try {
    return (await invoke<{ said: string }>('plugin:ultronpilot|fly', { request, routes: ways })).said;
  } catch (e) {
    const m = errorText(e);
    if (m === 'off') return 'Android의 접근성 설정에서 파일럿이 꺼져 있어요. 설정에서 “구름 자비스 파일럿”을 켜 주세요.';
    if (m === 'no AI') return NEED_KEY;
    return `파일럿을 시작하지 못했어요 (${m}).`;
  } finally {
    signal.removeEventListener('abort', halt);
  }
}
