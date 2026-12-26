/**
 * 💾 구름집(A42) 지식 다운로드 — 안전한 https 파일 하나를 구름집의 `~/grum-house/knowledge/` 로 가져오게 해요.
 *
 * 폰(또는 PC)은 파일을 직접 받지 않아요. 주소를 검사해 구름(clover) 서버의 구름집 원격 대기열
 * `POST {base}/v1/house/remote` 에 `{ action: 'download_knowledge', args: { url, fileName, maxBytes } }` 로 넣고,
 * 24시간 켜 둔 A42 구름집 일꾼이 그 일을 가져가 안전 검사를 한 번 더 한 뒤 내려받아요.
 *
 * 엄격한 검사(서버가 아직 `download_knowledge`를 모르더라도 여기서 먼저 막아요):
 *  - `https://` 만. `http://`, `file://`, `javascript:`, `data:` 등 거절
 *  - localhost · 사설 IP(10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 0.0.0.0) · IPv6 로컬(fc00::/7, fe80::, ::1) · `.local` 거절
 *  - 주소에 아이디·비밀번호(user@host)가 붙은 것 거절
 *  - 문서·미디어 확장자만: .pdf .md .txt .json .png .jpg .jpeg .webp
 *  - 크기 상한 100MB(메타데이터로 알려 주고, 알려진 크기가 넘으면 거절)
 *  - 서버가 404/400(action_not_allowed)/401/오프라인이어도 던지지 않고 한글 안내를 돌려줘요.
 *  - 이 파일은 최신 AbortSignal 조합 함수를 쓰지 않고 `anySignal()` 로만 신호를 합쳐요 — 구형 Android WebView(A42) 호환.
 */
import { anySignal } from './abort';

export const HOUSE_MAX_BYTES = 100 * 1024 * 1024; // 100MB
export const HOUSE_ALLOWED_EXTENSIONS = ['pdf', 'md', 'txt', 'json', 'png', 'jpg', 'jpeg', 'webp'] as const;
export const HOUSE_REMOTE_PATH = '/v1/house/remote';
export const HOUSE_DOWNLOAD_ACTION = 'download_knowledge';

export type HouseUrlError =
  | 'empty'
  | 'not_https'
  | 'bad_url'
  | 'userinfo_blocked'
  | 'private_host'
  | 'bad_extension'
  | 'too_large';

export type HouseUrlCheck =
  | { ok: true; url: string; ext: string; fileName: string; host: string }
  | { ok: false; error: HouseUrlError; message: string };

export type HouseJobRequest = {
  action: typeof HOUSE_DOWNLOAD_ACTION;
  args: { url: string; fileName: string; maxBytes: number };
  waitMs: number;
  wait: true;
};

const MESSAGES: Record<HouseUrlError, string> = {
  empty: '내려받을 주소가 없어요. https:// 로 시작하는 파일 주소를 말해 주세요.',
  not_https: 'https:// 주소만 구름집으로 내려받을 수 있어요.',
  bad_url: '주소를 읽지 못했어요. 주소를 다시 확인해 주세요.',
  userinfo_blocked: '주소에 아이디·비밀번호가 들어간 형태는 받지 않아요.',
  private_host: '집 안(로컬·사설 IP) 주소는 구름집에 넣지 않아요. 공개된 https 주소만 돼요.',
  bad_extension: '문서·사진 파일만 넣을 수 있어요: pdf, md, txt, json, png, jpg, jpeg, webp.',
  too_large: '파일이 너무 커요. 100MB 이하만 구름집 지식으로 넣을 수 있어요.',
};

export function houseUrlError(error: HouseUrlError): string {
  return MESSAGES[error];
}

function isPrivateHost(hostRaw: string): boolean {
  let h = hostRaw.trim().toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa')) return true;
  if (h === '::1' || h === '0:0:0:0:0:0:0:1' || h === '::') return true;
  // IPv6: fc00::/7 (unique local), fe80::/10 (link local), IPv4-mapped ::ffff:a.b.c.d
  if (h.includes(':')) {
    const mapped = h.match(/^::ffff:([0-9a-f:.]+)$/i);
    if (mapped) {
      const rest = mapped[1];
      if (rest.includes('.')) return isPrivateHost(rest);
      const g = rest.split(':');
      if (g.length === 2) {
        const hi = parseInt(g[0], 16);
        const lo = parseInt(g[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          return isPrivateHost(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
        }
      }
    }
    const first = parseInt(h.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
    return false;
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
    return false;
  }
  // host without a dot can never be a public name
  if (!h.includes('.')) return true;
  return false;
}

/** 주소 하나를 엄격히 검사해요. 통과하면 정규화된 url·확장자·파일 이름을 돌려줘요. */
export function checkHouseUrl(raw: unknown, sizeBytes?: number): HouseUrlCheck {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return { ok: false, error: 'empty', message: MESSAGES.empty };
  if (s.length > 2048) return { ok: false, error: 'bad_url', message: MESSAGES.bad_url };
  if (!/^https:\/\//i.test(s)) return { ok: false, error: 'not_https', message: MESSAGES.not_https };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: 'bad_url', message: MESSAGES.bad_url };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'not_https', message: MESSAGES.not_https };
  if (u.username || u.password) return { ok: false, error: 'userinfo_blocked', message: MESSAGES.userinfo_blocked };
  if (isPrivateHost(u.hostname)) return { ok: false, error: 'private_host', message: MESSAGES.private_host };
  const path = decodeURIComponent(u.pathname || '');
  const base = path.split('/').filter(Boolean).pop() || '';
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  if (!ext || !(HOUSE_ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    return { ok: false, error: 'bad_extension', message: MESSAGES.bad_extension };
  }
  if (typeof sizeBytes === 'number' && Number.isFinite(sizeBytes)) {
    if (sizeBytes <= 0) return { ok: false, error: 'bad_url', message: MESSAGES.bad_url };
    if (sizeBytes > HOUSE_MAX_BYTES) return { ok: false, error: 'too_large', message: MESSAGES.too_large };
  }
  const fileName = (base || `file.${ext}`).slice(0, 120);
  return { ok: true, url: u.toString(), ext, fileName, host: u.hostname.toLowerCase() };
}

/** 구름집 원격 대기열에 넣을 요청 몸통. 검사에 걸리면 { ok:false }. */
export function buildHouseDownloadRequest(
  raw: unknown,
  opts: { sizeBytes?: number; waitMs?: number } = {},
): { ok: true; request: HouseJobRequest; check: Extract<HouseUrlCheck, { ok: true }> } | { ok: false; error: HouseUrlError; message: string } {
  const c = checkHouseUrl(raw, opts.sizeBytes);
  if (!c.ok) return c;
  const waitMs = Math.max(0, Math.min(10000, Math.trunc(opts.waitMs ?? 1500)));
  return {
    ok: true,
    check: c,
    request: {
      action: HOUSE_DOWNLOAD_ACTION,
      args: { url: c.url, fileName: c.fileName, maxBytes: HOUSE_MAX_BYTES },
      waitMs,
      wait: true,
    },
  };
}

/** 구름 API 주소(…/v1)에서 서버 뿌리를 만들어 `/v1/house/remote` 를 붙여요. */
export function houseRemoteUrl(base: string): string {
  const root = (base || '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
  return root ? `${root}${HOUSE_REMOTE_PATH}` : '';
}

export type HouseConfig = { base: string; key: string };

export type HouseDownloadResult =
  | { ok: true; jobId: number | null; pending: boolean; state: string; message: string; data?: unknown }
  | { ok: false; error: string; message: string };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function sanitize(text: string, key: string): string {
  let s = String(text ?? '');
  const k = (key || '').trim();
  if (k) s = s.split(k).join('•••');
  return s.replace(/Bearer\s+\S+/gi, 'Bearer •••');
}

/**
 * 구름 `/v1/house/remote` 로 안전한 다운로드 일을 넣어요. 절대 던지지 않아요.
 *  - 404 · 400(action_not_allowed) · 401/403 · 5xx · 오프라인 모두 한글 안내로 돌아와요.
 */
export async function requestHouseDownload(
  cfg: HouseConfig,
  rawUrl: unknown,
  opts: { sizeBytes?: number; waitMs?: number; signal?: AbortSignal; timeoutMs?: number; fetchImpl?: FetchLike } = {},
): Promise<HouseDownloadResult> {
  const built = buildHouseDownloadRequest(rawUrl, opts);
  if (!built.ok) return { ok: false, error: built.error, message: built.message };
  const base = (cfg?.base || '').trim();
  const key = (cfg?.key || '').trim();
  const url = houseRemoteUrl(base);
  if (!url || !key) {
    return { ok: false, error: 'not_configured', message: '구름 서버 연결(주소·열쇠)이 없어서 구름집에 넣지 못했어요. 설정에서 구름 연결을 먼저 해 주세요.' };
  }
  const f = opts.fetchImpl ?? (globalThis.fetch.bind(globalThis) as FetchLike);
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  const signal = opts.signal && timeout ? anySignal([opts.signal, timeout]) : (opts.signal ?? timeout);
  let res: Response;
  try {
    res = await f(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(built.request),
      signal,
    });
  } catch (e) {
    const aborted = !!opts.signal?.aborted;
    const raw = sanitize(String((e as Error)?.message ?? e ?? ''), key);
    if (aborted) return { ok: false, error: 'cancelled', message: '구름집 요청을 취소했어요.' };
    return { ok: false, error: 'offline', message: `구름 서버에 연결할 수 없어요. 인터넷 연결을 확인하고 다시 해 보세요.${raw ? ` (${raw.slice(0, 80)})` : ''}` };
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  const serverMsg = sanitize(String((body as { message?: unknown })?.message ?? (body as { error?: unknown })?.error ?? ''), key);
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: 'unauthorized', message: `구름 서버가 열쇠를 받아들이지 않았어요(${res.status}). 설정에서 구름 열쇠를 확인해 주세요.` };
  }
  if (res.status === 404) {
    return { ok: false, error: 'not_found', message: '구름 서버에 구름집 원격 창구(/v1/house/remote)가 아직 없어요(404). 서버를 업데이트한 뒤 다시 해 주세요.' };
  }
  if (res.status === 400 && /action_not_allowed/.test(serverMsg)) {
    return { ok: false, error: 'action_not_allowed', message: '구름 서버가 아직 지식 다운로드(download_knowledge)를 지원하지 않아요. 서버가 업데이트되면 바로 쓸 수 있어요.' };
  }
  if (res.status === 400) {
    return { ok: false, error: 'bad_request', message: `구름집 요청이 거절됐어요(400${serverMsg ? ` · ${serverMsg}` : ''}).` };
  }
  if (res.status === 429) return { ok: false, error: 'rate_limited', message: '구름집 대기열이 바빠요(429). 잠시 뒤에 다시 해 보세요.' };
  if (res.status >= 500) return { ok: false, error: 'server_error', message: `구름 서버가 잠시 바빠요(${res.status}). 잠시 뒤에 다시 해 보세요.` };
  if (!res.ok) return { ok: false, error: `http_${res.status}`, message: `구름집 요청을 넣지 못했어요(${res.status}).` };
  const ok = (body as { ok?: unknown })?.ok;
  if (ok === false) {
    const err = serverMsg || 'rejected';
    if (err === 'action_not_allowed') {
      return { ok: false, error: 'action_not_allowed', message: '구름 서버가 아직 지식 다운로드(download_knowledge)를 지원하지 않아요. 서버가 업데이트되면 바로 쓸 수 있어요.' };
    }
    return { ok: false, error: err, message: `구름집이 요청을 받지 않았어요 (${err}).` };
  }
  const jobId = typeof (body as { jobId?: unknown })?.jobId === 'number' ? ((body as { jobId: number }).jobId) : null;
  const pending = (body as { pending?: unknown })?.pending === true;
  const state = String((body as { state?: unknown })?.state ?? 'queued');
  const msg = pending
    ? `구름집(A42)에 지식 다운로드 일을 넣었어요. 일꾼이 깨어나면 ~/grum-house/knowledge/ 로 내려받아요.${jobId !== null ? ` (일 #${jobId})` : ''}`
    : `구름집(A42) 지식 다운로드를 시작했어요.${jobId !== null ? ` (일 #${jobId})` : ''}`;
  return { ok: true, jobId, pending, state, message: msg, data: (body as { data?: unknown })?.data };
}

/** 말에서 "구름집에 넣어 줘 <주소>" 같은 요청을 읽어요. 없으면 null. */
export function parseHouseDownloadIntent(said: string): { url: string } | null {
  const s = (said ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const m = s.match(/https?:\/\/[^\s<>"']+/i);
  if (!m) return null;
  const url = m[0].replace(/[).,;!?]+$/, '');
  const isHouse = /(?:구름\s*집|구름집|a42|지식|knowledge|하우스)/i.test(s);
  const isDownload = /(?:넣어|넣어\s*줘|저장|저장해|추가|추가해|내려받|다운로드|받아\s*줘|받아줘|learn|download|add)/i.test(s);
  return isHouse && isDownload ? { url } : null;
}
