/**
 * 💬 NND 슬랙 다리 — 승룡님(NND 대표) 이름으로 슬랙 채널에 보고하고, 방금 올린 글에 댓글(스레드 답글)을 달아요.
 *
 * NND 워커의 슬랙 API 를 그대로 써요(worker/slack.js):
 *   GET  {base}/api/slack/channels                  → { ok, channels: [{ id, name, slug, type, … }] }
 *   GET  {base}/api/slack/messages?channel_id=…      → { ok, messages: [{ id, channel_id, thread_root_id, body, … }] }
 *   POST {base}/api/slack/messages { channel_id, body, thread_root_id?, client_key? }
 *                                                   → { ok, message: { id, channel_id, … }, repeated? }
 * Authorization: Bearer <전용 토큰>. 대표(CEO) 토큰이면 대표 이름으로, 직원 토큰이면 그 직원 이름으로 올라가요.
 *
 * 안전 규칙
 *  - 설정(주소·전용 토큰·기본 채널)은 이 기기의 localStorage 에만 저장해요. 토큰은 화면·로그·오류 문구에 쓰지 않아요
 *    (maskToken 은 글자를 하나도 보여 주지 않고 •만 찍어요. redactNnd 는 오류에서 토큰·Bearer 를 지워요).
 *  - 올리기 전에는 언제나 "이렇게 올릴까요?" 확인을 받아요(needsNndConfirm). 확인 없이 조용히 올리지 않아요.
 *  - 같은 내용을 2분 안에 또 올리려 하면 막아요(중복 방지). client_key 로 서버에서도 한 번만 저장돼요.
 *  - 구형 Android WebView(A42)를 위해 `anySignal()` 로만 신호를 합쳐요(최신 AbortSignal 조합 함수는 쓰지 않아요).
 */
import { anySignal } from './abort';

export const NND_STORAGE_KEY = 'grumjarvis.nnd';
export const NND_LAST_KEY = 'grumjarvis.nnd.last';
export const NND_TIMEOUT_MS = 10_000;
export const NND_DUPLICATE_WINDOW_MS = 120_000;

export type NndConfig = { baseUrl: string; token: string; defaultChannel: string };
export const NND_EMPTY_CONFIG: NndConfig = { baseUrl: '', token: '', defaultChannel: '' };

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** NND 주소 정리. https 만(개발용 localhost/127.0.0.1 http 만 예외). 틀리면 null. */
export function normalizeNndBase(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 300) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
  if (u.username || u.password) return null;
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.protocol}//${u.host}${path}`;
}

export function loadNndConfig(storage: StorageLike | null = defaultStorage()): NndConfig {
  if (!storage) return { ...NND_EMPTY_CONFIG };
  try {
    const raw = JSON.parse(storage.getItem(NND_STORAGE_KEY) || '{}') as Partial<NndConfig>;
    return {
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : '',
      token: typeof raw.token === 'string' ? raw.token : '',
      defaultChannel: typeof raw.defaultChannel === 'string' ? raw.defaultChannel : '',
    };
  } catch {
    return { ...NND_EMPTY_CONFIG };
  }
}

export type NndSaveResult = { ok: true; config: NndConfig } | { ok: false; error: 'bad_base' | 'no_storage'; message: string };

/** 설정을 이 기기에만 저장해요. 주소가 비면 설정을 지워요. 오류 문구에 토큰은 넣지 않아요. */
export function saveNndConfig(input: Partial<NndConfig>, storage: StorageLike | null = defaultStorage()): NndSaveResult {
  if (!storage) return { ok: false, error: 'no_storage', message: '이 기기에는 저장 공간이 없어요.' };
  const baseRaw = (input.baseUrl ?? '').trim();
  const token = (input.token ?? '').trim();
  const defaultChannel = (input.defaultChannel ?? '').trim().replace(/^[#「『"']+|[」』"']+$/g, '').slice(0, 60);
  if (!baseRaw && !token) {
    try {
      storage.removeItem(NND_STORAGE_KEY);
    } catch {
      /* 무시 */
    }
    return { ok: true, config: { ...NND_EMPTY_CONFIG } };
  }
  const baseUrl = normalizeNndBase(baseRaw);
  if (!baseUrl) return { ok: false, error: 'bad_base', message: 'NND 주소는 https:// 로 시작하는 주소여야 해요(예: https://nnd.example.workers.dev).' };
  const config: NndConfig = { baseUrl, token, defaultChannel };
  try {
    storage.setItem(NND_STORAGE_KEY, JSON.stringify(config));
  } catch {
    return { ok: false, error: 'no_storage', message: 'NND 설정을 저장하지 못했어요.' };
  }
  return { ok: true, config };
}

/** 토큰을 화면에 보여 줄 때: 글자는 하나도 드러내지 않고 점만 찍어요. */
export function maskToken(token: unknown): string {
  const t = typeof token === 'string' ? token.trim() : '';
  return t ? '••••••••' : '';
}

/** 오류·로그 문구에서 토큰과 Bearer 머리표를 지워요. */
export function redactNnd(text: unknown, token?: unknown): string {
  let s = String(text ?? '');
  const t = typeof token === 'string' ? token.trim() : '';
  if (t) s = s.split(t).join('•••');
  return s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer •••').replace(/nnd_[A-Za-z0-9._~+/=-]{8,}/gi, 'nnd_•••');
}

// ───────────────────────────────────────────── 말에서 NND 명령 읽기

export type NndIntent =
  | { kind: 'post'; channel?: string; body: string }
  | { kind: 'reply'; channel?: string; body: string };

const WAKE = /^(?:구름아|구름\s*자비스|자비스)[,!.]?\s*/;
const NND = '(?:nnd|엔엔디|엔\\s*엔\\s*디)';
const NND_HEAD = new RegExp(`^${NND}\\s*(?:에|로|한테)?\\s*`, 'i');
const REPORT_VERB = '(?:올려\\s*줘|올려줘|올려\\s*주세요|올려|보고해\\s*줘|보고해줘|보고해|보고|써\\s*줘|써줘|남겨\\s*줘|남겨줘|공유해\\s*줘|공유해줘|게시해\\s*줘|게시해줘|올리기|올려라)';
const REPLY_VERB = '(?:달아\\s*줘|달아줘|달아\\s*주세요|달아|남겨\\s*줘|남겨줘|남겨|써\\s*줘|써줘|써|작성해\\s*줘|작성해줘|작성해|올려\\s*줘|올려줘|올려)';

function unquote(s: string): string {
  return s.trim().replace(/^[「『"'“”]+|[」』"'“”]+$/g, '').trim();
}

function splitChannelHead(body: string): { channel?: string; body: string } {
  // "잔여세상 채널에 1화 끝났다고" → channel "잔여세상", body "1화 끝났다고"
  const m = body.match(/^(.{1,24}?)\s*(?:채널|폴더|방)(?:에|에다|로)\s+(.+)$/);
  if (m) {
    const ch = unquote(m[1]);
    const rest = m[2].trim();
    if (ch && rest) return { channel: ch, body: rest };
  }
  return { body };
}

function tidyBody(body: string): string {
  return unquote(body.replace(/^[:：]\s*/, ''))
    .replace(/\s*(?:라고|이라고)$/, '')
    .trim()
    .slice(0, 1500);
}

/**
 * 말 한 줄에서 NND 명령을 읽어요.
 *  - "NND에 ○○ 올려 줘", "NND에 ○○ 보고해"
 *  - "잔여세상 채널에 ○○ 보고해"
 *  - "NND에 방금 글에 댓글 달아 줘", "방금 댓글 달아 줘" (내용이 없으면 직전 답 lastReply 를 댓글로)
 * 없으면 null.
 */
export function parseNndCommand(said: string, lastReply = ''): NndIntent | null {
  const s = (said ?? '').replace(/\s+/g, ' ').trim().replace(WAKE, '').trim();
  if (!s) return null;
  const head = s.match(NND_HEAD);
  const hadNnd = !!head;
  const rest = hadNnd ? s.slice(head![0].length).trim() : s;
  if (!rest) return null;

  // 1) 댓글(스레드 답글) — "잔여세상 채널에 방금 댓글 달아 줘" · "방금 댓글 달아 줘: 내용"
  const replyRe = new RegExp(
    `^(?:([^\\s]{1,24})\\s*(?:채널|폴더|방)\\s*(?:에|의|에다)\\s+)?(?:방금\\s*(?:올린\\s*)?(?:글|거|메시지)?\\s*(?:에|의)?\\s*|그\\s*글\\s*(?:에|의)?\\s*|위\\s*글\\s*(?:에|의)?\\s*|이\\s*글\\s*(?:에|의)?\\s*)?(?:댓글|답글|리플|댓)\\s*(?:을|로)?\\s*${REPLY_VERB}\\s*(?:[:：—–-]\\s*(.+))?[.!?~]*$`,
  );
  const rm = rest.match(replyRe);
  if (rm) {
    const channel = rm[1] ? unquote(rm[1]) : undefined;
    const explicitBody = tidyBody(rm[2] ?? '');
    const body = explicitBody || unquote(String(lastReply ?? '').replace(/\s+/g, ' ').trim()).slice(0, 800);
    return channel ? { kind: 'reply', channel, body } : { kind: 'reply', body };
  }

  // 2) 채널 이름으로 시작: "잔여세상 채널에 ○○ 보고해" (NND 가 없어도 '채널에'가 있으면)
  const chFirst = new RegExp(`^(.{1,24}?)\\s*(?:채널|폴더|방)\\s*(?:에|에다)\\s+(.+?)\\s*${REPORT_VERB}[.!?~]*$`);
  const cm = rest.match(chFirst);
  if (cm) {
    const channel = unquote(cm[1]);
    const body = tidyBody(cm[2]);
    if (channel && body) return { kind: 'post', channel, body };
  }
  if (!hadNnd) return null;

  // 3) NND 로 시작: "NND에 ○○ 올려 줘" / "NND에 잔여세상 채널에 ○○ 보고해"
  const nndFirst = new RegExp(`^(.+?)\\s*${REPORT_VERB}[.!?~]*$`);
  const nm = rest.match(nndFirst);
  if (nm) {
    const split = splitChannelHead(tidyBody(nm[1]));
    const body = tidyBody(split.body);
    if (!body) return null;
    return split.channel ? { kind: 'post', channel: split.channel, body } : { kind: 'post', body };
  }
  // 4) "NND에: ○○"
  const cc = rest.match(/^[:：]\s*(.+)$/);
  if (cc) {
    const split = splitChannelHead(tidyBody(cc[1]));
    const body = tidyBody(split.body);
    if (!body) return null;
    return split.channel ? { kind: 'post', channel: split.channel, body } : { kind: 'post', body };
  }
  return null;
}

// ───────────────────────────────────────────── 확인 문구 · 위험 표시

export type NndRisk = 'external_post' | 'sensitive' | 'long' | 'short' | 'channel_guessed' | 'thread_target_guess';

const SENSITIVE =
  /비밀번호|비번|토큰|비밀\s*키|시크릿|api\s*key|주민\s*(?:등록)?번호|계좌|카드\s*번호|송금|결제|전화번호|휴대폰\s*번호|생년월일|\b\d{6}\s*-\s*\d{7}\b|\bpassword\b|\bsecret\b|\btoken\b/i;

export function nndRiskReasons(body: string, meta: { channelGuessed?: boolean; targetGuessed?: boolean } = {}): NndRisk[] {
  const b = (body ?? '').trim();
  const out: NndRisk[] = ['external_post'];
  if (SENSITIVE.test(b)) out.push('sensitive');
  if (b.length > 300) out.push('long');
  if (b.length < 2) out.push('short');
  if (meta.channelGuessed) out.push('channel_guessed');
  if (meta.targetGuessed) out.push('thread_target_guess');
  return out;
}

/** 확인 없이 조용히 올리지 않아요 — confirmed:true 로 이미 확인받은 계획만 통과. */
export function needsNndConfirm(plan: { confirmed?: boolean } | null | undefined): boolean {
  return plan?.confirmed !== true;
}

export function nndConfirmPrompt(plan: Pick<NndPlan, 'kind' | 'channelName' | 'body' | 'risks'>): string {
  const where = plan.kind === 'reply' ? `#${plan.channelName} 스레드에 댓글로` : `#${plan.channelName} 채널에`;
  const risk = plan.risks ?? [];
  const warn =
    risk.includes('sensitive')
      ? '⚠️ 개인정보·돈이 들어가 보여요. 꼭 맞는지 한 번 더 봐 주세요.\n'
      : risk.includes('channel_guessed')
        ? '⚠️ 채널 이름을 비슷한 것으로 찾았어요. 맞는지 봐 주세요.\n'
        : risk.includes('thread_target_guess')
          ? '⚠️ 방금 올린 글이 아닌 최근 글에 답글로 달아요. 맞는지 봐 주세요.\n'
          : '';
  return `${warn}이렇게 올릴까요?\n${where}\n${plan.body}\n"네"라고 하면 NND에 올릴게요.`;
}

const YES = /^(?:네|예|응|어|ㅇㅇ|좋아|좋아요|올려|올려\s*줘|올려줘|보내|보내\s*줘|보내줘|달아|달아\s*줘|달아줘|확인|맞아|맞아요|그래|그래요|ok|okay|yes|y|ㅇ)[\s.!?~]*$/i;
const NO = /^(?:아니|아니요|아뇨|취소|취소해|하지\s*마|하지마|하지\s*말아|돼지|그만|놔|안\s*올려|보내지\s*마|달지\s*마|no|n|ㄴㄴ)[\s.!?~]*$/i;

export function isNndConfirmYes(text: string): boolean {
  return YES.test((text ?? '').trim());
}
export function isNndConfirmNo(text: string): boolean {
  return NO.test((text ?? '').trim());
}

// ───────────────────────────────────────────── NND API 호출

export type NndOk<T> = ({ ok: true } & T) | { ok: false; error: string; message: string };

export type NndChannel = { id: string; name: string; slug: string; type: string };

type RequestOpts = { fetchImpl?: FetchLike; signal?: AbortSignal; timeoutMs?: number };

function fetchOf(opts: RequestOpts): FetchLike {
  return opts.fetchImpl ?? (globalThis.fetch.bind(globalThis) as FetchLike);
}

function combineSignals(signal: AbortSignal | undefined, ms: number): AbortSignal | undefined {
  const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined;
  if (signal && timeout) return anySignal([signal, timeout]);
  return signal ?? timeout;
}

async function nndJson(
  cfg: NndConfig,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  opts: RequestOpts = {},
): Promise<NndOk<{ data: Record<string, unknown>; status: number }>> {
  const base = normalizeNndBase(cfg?.baseUrl);
  const token = (cfg?.token ?? '').trim();
  if (!base || !token) {
    return { ok: false, error: 'not_configured', message: 'NND 설정이 없어요. 설정 → 💬 NND 슬랙 보고에서 주소와 전용 토큰을 넣어 주세요.' };
  }
  const f = fetchOf(opts);
  let res: Response;
  try {
    res = await f(`${base}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: combineSignals(opts.signal, opts.timeoutMs ?? NND_TIMEOUT_MS),
    });
  } catch (e) {
    if (opts.signal?.aborted) return { ok: false, error: 'cancelled', message: 'NND 요청을 취소했어요.' };
    const raw = redactNnd((e as Error)?.message ?? e, token);
    return { ok: false, error: 'offline', message: `NND에 연결할 수 없어요. 인터넷 연결과 NND 주소를 확인해 주세요.${raw ? ` (${raw.slice(0, 80)})` : ''}` };
  }
  let data: Record<string, unknown> = {};
  try {
    const parsed = (await res.json()) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
  } catch {
    data = {};
  }
  const serverText = redactNnd(typeof data.message === 'string' ? data.message : typeof data.error === 'string' ? data.error : '', token);
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: 'unauthorized', message: `NND 전용 토큰이 맞지 않거나 권한이 없어요(${res.status}). 설정에서 토큰을 확인해 주세요.` };
  }
  if (res.status === 404) return { ok: false, error: 'not_found', message: 'NND 주소나 API 를 찾을 수 없어요(404). 설정의 NND 주소를 확인해 주세요.' };
  if (res.status === 429) return { ok: false, error: 'rate_limited', message: 'NND 사용 한도를 잠시 다 썼어요(429). 조금 뒤에 다시 해 보세요.' };
  if (res.status >= 500) return { ok: false, error: 'server_error', message: `NND 서버가 잠시 바빠요(${res.status}). 조금 뒤에 다시 해 보세요.` };
  if (!res.ok || data.ok === false) {
    return {
      ok: false,
      error: typeof data.error === 'string' ? data.error : `http_${res.status}`,
      message: `NND가 요청을 받지 않았어요${res.status !== 200 && res.status !== 201 ? `(${res.status})` : ''}${serverText ? ` · ${serverText}` : ''}.`,
    };
  }
  return { ok: true, data, status: res.status };
}

export async function nndChannels(cfg: NndConfig, opts: RequestOpts = {}): Promise<NndOk<{ channels: NndChannel[] }>> {
  const r = await nndJson(cfg, 'GET', '/api/slack/channels', undefined, opts);
  if (!r.ok) return r;
  const list = Array.isArray(r.data.channels) ? r.data.channels : [];
  const channels: NndChannel[] = [];
  for (const c of list) {
    if (!c || typeof c !== 'object') continue;
    const o = c as Record<string, unknown>;
    const id = typeof o.id === 'string' ? o.id : '';
    if (!id) continue;
    channels.push({
      id,
      name: typeof o.name === 'string' && o.name ? o.name : id,
      slug: typeof o.slug === 'string' ? o.slug : '',
      type: typeof o.type === 'string' ? o.type : '',
    });
  }
  return { ok: true, channels };
}

const normChannel = (s: string): string => s.trim().replace(/^[#「『"'“”]+|[」』"'“”]+$/g, '').replace(/\s+/g, '').toLowerCase();

export async function resolveNndChannel(
  cfg: NndConfig,
  name: string,
  opts: RequestOpts = {},
): Promise<NndOk<{ channel: NndChannel; guessed: boolean }>> {
  const q = normChannel(name);
  if (!q) return { ok: false, error: 'no_channel', message: '어느 채널에 올릴지 채널 이름을 말해 주세요(또는 설정에 기본 채널을 넣어 주세요).' };
  const all = await nndChannels(cfg, opts);
  if (!all.ok) return all;
  const exact = all.channels.filter((c) => normChannel(c.id) === q || normChannel(c.name) === q || (c.slug && normChannel(c.slug) === q));
  if (exact.length === 1) return { ok: true, channel: exact[0], guessed: false };
  if (exact.length > 1) {
    return { ok: false, error: 'ambiguous_channel', message: `'${name}' 채널이 여러 개라 어느 곳인지 모르겠어요: ${exact.map((c) => c.name).slice(0, 5).join(', ')}.` };
  }
  const fuzzy = all.channels.filter((c) => {
    const n = normChannel(c.name);
    const sl = normChannel(c.slug);
    return (n && (n.includes(q) || q.includes(n))) || (sl && (sl.includes(q) || q.includes(sl)));
  });
  if (fuzzy.length === 1) return { ok: true, channel: fuzzy[0], guessed: true };
  if (fuzzy.length > 1) {
    return { ok: false, error: 'ambiguous_channel', message: `'${name}' 와 비슷한 채널이 여러 개예요: ${fuzzy.map((c) => c.name).slice(0, 5).join(', ')}.` };
  }
  return { ok: false, error: 'channel_not_found', message: `'${name}' 채널을 NND 에서 찾지 못했어요. 채널 이름을 확인해 주세요.` };
}

export type NndLastPost = { channelId: string; channelName: string; messageId: string };

export function getLastNndPost(storage: StorageLike | null = defaultStorage()): NndLastPost | null {
  if (!storage) return null;
  try {
    const p = JSON.parse(storage.getItem(NND_LAST_KEY) || 'null') as Partial<NndLastPost> | null;
    if (p && typeof p.channelId === 'string' && typeof p.messageId === 'string' && p.messageId) {
      return { channelId: p.channelId, channelName: typeof p.channelName === 'string' ? p.channelName : p.channelId, messageId: p.messageId };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearNndLastPost(storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(NND_LAST_KEY);
  } catch {
    /* 무시 */
  }
}

function rememberNndPost(store: StorageLike | null, p: NndLastPost): void {
  try {
    store?.setItem(NND_LAST_KEY, JSON.stringify(p));
  } catch {
    /* 저장 못 해도 이번 대화는 계속 */
  }
}

/** 채널의 가장 최근 최상위 글(스레드 루트) 하나. "방금 댓글"의 대상. */
export async function nndLatestRoot(
  cfg: NndConfig,
  channelId: string,
  opts: RequestOpts = {},
): Promise<NndOk<{ messageId: string }>> {
  const r = await nndJson(cfg, 'GET', `/api/slack/messages?channel_id=${encodeURIComponent(channelId)}&limit=20`, undefined, opts);
  if (!r.ok) return r;
  const list = Array.isArray(r.data.messages) ? r.data.messages : [];
  let last = '';
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const o = m as Record<string, unknown>;
    if (o.thread_root_id) continue; // 루트 글만
    if (typeof o.id === 'string' && o.id) last = o.id;
  }
  if (!last) return { ok: false, error: 'no_target', message: '그 채널에는 아직 댓글을 달 글이 없어요.' };
  return { ok: true, messageId: last };
}

// ───────────────────────────────────────────── 계획 · 올리기

export type NndPlan = {
  kind: 'post' | 'reply';
  channelId: string;
  channelName: string;
  body: string;
  threadRootId?: string;
  channelGuessed: boolean;
  threadTargetGuessed?: boolean;
  risks: NndRisk[];
  clientKey: string;
  confirmed?: boolean;
};

type PlanOpts = RequestOpts & { storage?: StorageLike | null; now?: () => number };

let keySeq = 0;
function newClientKey(now: () => number): string {
  keySeq += 1;
  return `jarvis-${now().toString(36)}-${keySeq.toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/** 명령 → 실제로 올릴 계획(채널 id·스레드 대상까지 확인). 실패하면 한글 안내. */
export async function prepareNndPlan(cfg: NndConfig, intent: NndIntent, opts: PlanOpts = {}): Promise<NndOk<{ plan: NndPlan }>> {
  const now = opts.now ?? (() => Date.now());
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const body0 = (intent.body ?? '').trim();
  if (!body0) {
    return { ok: false, error: 'empty_body', message: intent.kind === 'reply' ? '댓글로 달 내용이 없어요. 내용을 말하거나, 방금 답한 글을 댓글로 달게 해 주세요.' : 'NND에 올릴 내용이 없어요.' };
  }
  if (intent.kind === 'post') {
    const name = (intent.channel ?? cfg.defaultChannel ?? '').trim();
    if (!name) return { ok: false, error: 'no_channel', message: '어느 채널에 올릴지 말해 주세요. 설정 → 💬 NND 슬랙 보고에 기본 채널을 넣어 두면 바로 돼요.' };
    const ch = await resolveNndChannel(cfg, name, opts);
    if (!ch.ok) return ch;
    const risks = nndRiskReasons(body0, { channelGuessed: ch.guessed });
    return {
      ok: true,
      plan: {
        kind: 'post',
        channelId: ch.channel.id,
        channelName: ch.channel.name,
        body: body0,
        channelGuessed: ch.guessed,
        risks,
        clientKey: newClientKey(now),
      },
    };
  }
  // reply
  const last = getLastNndPost(storage);
  let channel: NndChannel;
  let channelGuessed = false;
  if (intent.channel) {
    const ch = await resolveNndChannel(cfg, intent.channel, opts);
    if (!ch.ok) return ch;
    channel = ch.channel;
    channelGuessed = ch.guessed;
  } else if (last) {
    channel = { id: last.channelId, name: last.channelName, slug: '', type: '' };
  } else {
    const name = (cfg.defaultChannel ?? '').trim();
    if (!name) return { ok: false, error: 'no_channel', message: '어느 채널 글에 댓글을 달지 말해 주세요. 먼저 그 채널에 글을 올리면 "방금 댓글 달아 줘"로 바로 돼요.' };
    const ch = await resolveNndChannel(cfg, name, opts);
    if (!ch.ok) return ch;
    channel = ch.channel;
    channelGuessed = ch.guessed;
  }
  let rootId = '';
  let targetGuessed = false;
  if (last && last.channelId === channel.id) {
    rootId = last.messageId;
  } else {
    const latest = await nndLatestRoot(cfg, channel.id, opts);
    if (!latest.ok) return latest;
    rootId = latest.messageId;
    targetGuessed = true;
  }
  const risks = nndRiskReasons(body0, { channelGuessed, targetGuessed });
  return {
    ok: true,
    plan: {
      kind: 'reply',
      channelId: channel.id,
      channelName: channel.name,
      body: body0,
      threadRootId: rootId,
      channelGuessed,
      threadTargetGuessed: targetGuessed,
      risks,
      clientKey: newClientKey(now),
    },
  };
}

const recentPosts = new Map<string, { at: number; key: string }>();

/** 시험 사이에 중복 기억을 비워요. */
export function resetNndDuplicates(): void {
  recentPosts.clear();
}

export type NndPostResult =
  | { ok: true; messageId: string; channelName: string; kind: 'post' | 'reply'; repeated: boolean }
  | { ok: false; error: string; message: string };

/** 확인받은 계획을 실제로 NND 에 올려요. 절대 던지지 않아요. */
export async function postNndPlan(
  cfg: NndConfig,
  plan: NndPlan,
  opts: RequestOpts & { now?: () => number; storage?: StorageLike | null } = {},
): Promise<NndPostResult> {
  const now = opts.now ?? (() => Date.now());
  const dedupKey = `${plan.channelId}|${plan.body}`;
  const seen = recentPosts.get(dedupKey);
  if (seen && seen.key !== plan.clientKey && now() - seen.at < NND_DUPLICATE_WINDOW_MS) {
    return { ok: false, error: 'duplicate', message: '방금 같은 내용을 NND에 올렸어요. 또 올리지 않았어요.' };
  }
  const payload: Record<string, unknown> = {
    channel_id: plan.channelId,
    body: plan.body,
    client_key: plan.clientKey,
  };
  if (plan.kind === 'reply' && plan.threadRootId) payload.thread_root_id = plan.threadRootId;
  const r = await nndJson(cfg, 'POST', '/api/slack/messages', payload, opts);
  if (!r.ok) return r;
  const msg = (r.data.message && typeof r.data.message === 'object' ? r.data.message : {}) as Record<string, unknown>;
  const messageId = typeof msg.id === 'string' ? msg.id : '';
  const repeated = r.data.repeated === true;
  recentPosts.set(dedupKey, { at: now(), key: plan.clientKey });
  if (plan.kind === 'post' && messageId) {
    const store = opts.storage === undefined ? defaultStorage() : opts.storage;
    rememberNndPost(store, { channelId: plan.channelId, channelName: plan.channelName, messageId });
  }
  return { ok: true, messageId, channelName: plan.channelName, kind: plan.kind, repeated };
}

/** 올린 결과를 말로. */
export function nndPostedReply(res: Extract<NndPostResult, { ok: true }>): string {
  return res.kind === 'reply'
    ? `💬 NND #${res.channelName} 스레드에 댓글을 달았어요.`
    : `💬 NND #${res.channelName} 채널에 올렸어요.`;
}
