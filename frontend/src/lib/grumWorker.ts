/**
 * 노트북의 grum-worker(구름 일꾼) 연결 칸 — 1차 스위치.
 * The address is typed by the user and kept on this phone only (never hardcoded, no key here);
 * "상태 확인" asks the laptop once with a 3 second limit and shows when it was last checked.
 */

export const WORKER_KEY = 'ultron.grum.worker';

export type WorkerInfo = { url: string; lastCheck: number; ok: boolean; detail: string };

export const EMPTY_WORKER: WorkerInfo = { url: '', lastCheck: 0, ok: false, detail: '' };

export function loadWorker(): WorkerInfo {
  try {
    const raw = JSON.parse(localStorage.getItem(WORKER_KEY) || '{}') as Partial<WorkerInfo>;
    return { ...EMPTY_WORKER, url: typeof raw.url === 'string' ? raw.url : '', lastCheck: Number(raw.lastCheck) || 0, ok: raw.ok === true, detail: typeof raw.detail === 'string' ? raw.detail : '' };
  } catch {
    return EMPTY_WORKER;
  }
}

export function saveWorker(info: WorkerInfo): void {
  try {
    localStorage.setItem(WORKER_KEY, JSON.stringify(info));
  } catch {
    /* private mode: the switch just does not persist */
  }
}

/** Only http(s) addresses: a "javascript:" or file link must never be asked. */
export function workerBase(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(trimmed)) return '';
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:' ? trimmed : '';
  } catch {
    return '';
  }
}

export type CheckResult = { ok: boolean; detail: string };

/** Ask the laptop: /health first, then the bare address. Any answer within 3 s counts as 연결. */
export async function checkWorker(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 3000,
): Promise<CheckResult> {
  const base = workerBase(url);
  if (!base) return { ok: false, detail: 'http:// 또는 https:// 로 시작하는 주소를 넣어 주세요.' };
  let last = '';
  for (const path of ['/health', '']) {
    try {
      const r = await fetchImpl(`${base}${path}`, {
        method: 'GET',
        headers: { Accept: 'application/json, text/plain, */*' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (r.status < 500) return { ok: true, detail: `연결됨 (HTTP ${r.status})` };
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = (e as Error)?.name === 'TimeoutError' ? `${Math.round(timeoutMs / 1000)}초 안에 응답이 없어요.` : '주소에 연결하지 못했어요.';
    }
  }
  return { ok: false, detail: last || '연결하지 못했어요.' };
}

/** "12:34:05" for the last check time. */
export const clockLabel = (ms: number): string =>
  ms ? new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '';
