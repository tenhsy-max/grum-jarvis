/**
 * 바탕화면 오브의 "실시간 풀이·설명"(LiveScreenOverlay, Kotlin 네이티브)이 쓰는 구름(clover) 연결을
 * 앱 설정에서 읽어 네이티브로 넘겨 준다 (plugin:ultronscreen|cloverSync → LiveCloverStore).
 *
 * - 구름(clover) 연결일 때만 주소·열쇠·모델을 넘긴다. 다른 AI(OpenRouter 등) 연결이면 넘기지 않고
 *   네이티브에 저장된 구름 연결을 비운다(오브 말풍선이 "앱 설정에서 구름 열쇠를 먼저 넣어 주세요" 안내).
 * - 열쇠(gk_...)는 이 모듈에서 화면·로그·오류 메시지에 절대 쓰지 않는다. 넘기는 값은 invoke 인자뿐이다.
 * - 앱이 켜질 때와 설정을 저장할 때(phoneLink 가 바뀔 때) 부른다.
 */
import { invoke } from '@tauri-apps/api/core';
import { CLOVER_BASE, CLOVER_MODEL, isCloverBase } from './brain';
import { loadLink, onPhone, type PhoneLink } from './phone';

export type LiveCloverTalk = { url: string; key: string; model: string };

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
type LinkLike = Pick<PhoneLink, 'cloudBase' | 'cloudKey' | 'cloudModel'> | null | undefined;

/** 이 연결이 구름(clover) 연결일 때만 주소·열쇠·모델을 꺼낸다. 아니면 null. */
export function liveCloverFromLink(link: LinkLike): LiveCloverTalk | null {
  const base = (link?.cloudBase ?? '').trim();
  const key = (link?.cloudKey ?? '').trim();
  if (!key) return null;
  const isHttps = /^https:\/\/\S+$/i.test(base);
  if (!isCloverBase(base) && !(key.startsWith('gk_') && isHttps)) return null;
  return {
    url: isCloverBase(base) ? CLOVER_BASE : base,
    key,
    model: (link?.cloudModel ?? '').trim() || CLOVER_MODEL,
  };
}

/**
 * 앱 설정의 구름 연결을 Kotlin(LiveCloverStore)으로 동기화한다.
 * 구름 연결이 없으면 빈 값으로 보내 네이티브 저장을 비운다. 돌려주는 값: 네이티브에 열쇠가 준비됐는가.
 */
export async function syncLiveClover(link: LinkLike = loadLink(), call: InvokeFn = invoke as unknown as InvokeFn): Promise<boolean> {
  if (!onPhone()) return false;
  const talk = liveCloverFromLink(link);
  try {
    const r = (await call('plugin:ultronscreen|cloverSync', {
      url: talk?.url ?? '',
      key: talk?.key ?? '',
      model: talk?.model ?? '',
    })) as Record<string, unknown> | null | undefined;
    return r?.hasKey === true;
  } catch {
    return false;
  }
}
