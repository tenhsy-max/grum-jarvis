/**
 * 화면 분석(스크린샷): 안드로이드 MediaProjection(ScreenCapturePlugin.kt)으로 한 장 찍어
 * 구름(clover) /v1/chat/completions 등에 OpenAI 멀티모달 형식으로 보낸다.
 *
 *  content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,...' } }]
 *
 * - 구름 서버는 사진 원본을 저장하지 않으므로, 이어서 묻는 질문("그 다음은?", "저 버튼이 뭐야?")마다
 *   직전에 찍은 이미지 1장을 다시 실어 보낸다. 화면 문맥은 대화 세션에 잠시(10분) 유지되고
 *   "새 화면 찍기"로 교체하거나 "화면 지우기"로 해제한다.
 * - 구름 서버 한도: JPEG(base64 포함) 장당 1,800,000자 이하, 요청당 2장, 본문 6MB.
 *   넘치면 413 "사진이 너무 커요" — 보내기 전에 한 번 더 줄여 본다.
 * - 일반 화면 설명 문구에는 파일럿 안내 문구("Pilot mode", "click #5", "screen elements", "JSON action")를
 *   넣지 않는다(구름이 파일럿 지시로 오해한다). "문제/풀이/정답/계산해/구해"는 구름이 문제 풀이 모드로
 *   바꾸는 말이라 일반 설명에는 넣지 않는다(문제 풀이 모드일 때만 넣는다).
 */
import { invoke } from '@tauri-apps/api/core';

/** 구름(clover) 서버가 받는 화면 사진 한 장의 최대 길이 (data URL 문자열 전체, base64 포함). */
export const MAX_IMAGE_CHARS = 1_800_000;
/** 찍은 화면을 기억하는 시간 — 마지막으로 쓴 때부터 10분. */
export const SCREEN_TTL_MS = 10 * 60 * 1000;

export type ScreenShot = {
  image: string; // data:image/jpeg;base64,...
  width: number;
  height: number;
  at: number; // 찍은 시각 (ms)
  lastUsedAt: number; // 마지막으로 이 화면을 보낸 시각 (ms)
  uses: number; // 이 화면으로 물어본 횟수
};

export type ScreenStatus = { granted: boolean; capturing: boolean; supported: boolean };

export type ScreenCaptureOutcome =
  | { ok: true; image: string; width: number; height: number; bytes: number }
  | { ok: false; error: string; needPermission?: boolean };

export type ScreenLaunch = { image?: string; width?: number; height?: number; bytes?: number; error?: string; solve?: boolean; live?: ScreenLive };

/**
 * v5 실시간 풀이: 오브 말풍선의 '앱에서 크게'로 넘어온 답 — 지금 앱 대화에 그대로 이어 보여 준다.
 * (mode: 'solve' | 'explain', question: 이어 묻기 질문 또는 '', answer: 답 전문, image?: 그 화면 사진)
 */
export type ScreenLive = { mode: string; question: string; answer: string; image?: string };

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
type InvokeResult = Record<string, unknown> | null | undefined;

// ------------------------------------------------------------- plugin bridge

/** 화면 캡처 플러그인(plugin:ultronscreen)이 있는지와 지금 동의를 갖고 있는지. */
export async function screenStatus(call: InvokeFn = invoke as unknown as InvokeFn): Promise<ScreenStatus> {
  try {
    const r = (await call('plugin:ultronscreen|status')) as InvokeResult;
    return { granted: r?.granted === true, capturing: r?.capturing === true, supported: r?.supported !== false };
  } catch {
    return { granted: false, capturing: false, supported: false };
  }
}

/** 시스템 "화면 공유" 동의 창을 띄운다. 허용하면 granted=true. */
export async function requestScreenPermission(
  call: InvokeFn = invoke as unknown as InvokeFn,
): Promise<{ granted: boolean; error?: string }> {
  try {
    const r = (await call('plugin:ultronscreen|request')) as InvokeResult;
    return {
      granted: r?.granted === true,
      error: typeof r?.error === 'string' ? r.error : undefined,
    };
  } catch {
    return { granted: false, error: '화면 공유 창을 열지 못했어요. 잠시 뒤에 다시 해 보세요.' };
  }
}

/** 동의 창을 띄워 화면 한 장을 찍는다 (앱이 앞에 떠 있을 때). 동의가 없으면 한글 안내를 돌려준다. */
export async function captureScreen(
  opts: { maxSide?: number; quality?: number } = {},
  call: InvokeFn = invoke as unknown as InvokeFn,
): Promise<ScreenCaptureOutcome> {
  const st = await screenStatus(call);
  if (!st.supported) return { ok: false, error: '이 휴대폰에서는 화면 캡처를 쓸 수 없어요.' };
  if (!st.granted) {
    const p = await requestScreenPermission(call);
    if (!p.granted) {
      return {
        ok: false,
        needPermission: true,
        error: p.error || '화면 공유를 허용하지 않았어요. 화면을 설명하려면 동의 창에서 허용을 눌러 주세요.',
      };
    }
  }
  try {
    const r = (await call('plugin:ultronscreen|capture', { maxSide: opts.maxSide ?? 1280, quality: opts.quality ?? 78 })) as InvokeResult;
    if (r?.ok === true && typeof r.image === 'string') {
      return { ok: true, image: r.image, width: Number(r.width) || 0, height: Number(r.height) || 0, bytes: Number(r.bytes) || 0 };
    }
    return { ok: false, error: typeof r?.error === 'string' ? r.error : '화면을 찍지 못했어요. 다시 한 번 해 주세요.' };
  } catch (e) {
    return { ok: false, error: `화면을 찍지 못했어요: ${String((e as Error)?.message ?? e)}` };
  }
}

/** 앱을 뒤로 보낸 뒤 그 아래에 보이던 다른 앱 화면을 찍어 돌아온다 (앱 안 "새 화면 찍기"). 결과는 takeScreenLaunch()로. */
export async function recaptureScreen(call: InvokeFn = invoke as unknown as InvokeFn): Promise<boolean> {
  try {
    const r = (await call('plugin:ultronscreen|recapture', { maxSide: 1280, quality: 78 })) as InvokeResult;
    return r?.started === true;
  } catch {
    return false;
  }
}

/** 오브 메뉴·"새 화면 찍기"로 앱이 열리면 그 결과(화면 사진·오류·문제 풀이 신호)를 한 번 꺼내 온다. 없으면 null. */
export async function takeScreenLaunch(call: InvokeFn = invoke as unknown as InvokeFn): Promise<ScreenLaunch | null> {
  try {
    const r = (await call('plugin:ultronscreen|take')) as InvokeResult;
    if (!r) return null;
    let live: ScreenLive | undefined;
    const lr = r.live as Record<string, unknown> | undefined;
    if (lr && typeof lr.answer === 'string') {
      live = {
        mode: typeof lr.mode === 'string' && lr.mode ? lr.mode : 'explain',
        question: typeof lr.question === 'string' ? lr.question : '',
        answer: lr.answer,
        image: typeof lr.image === 'string' ? lr.image : undefined,
      };
    }
    const has = typeof r.image === 'string' || typeof r.error === 'string' || r.solve === true || !!live;
    if (!has) return null;
    const out: ScreenLaunch = {
      image: typeof r.image === 'string' ? r.image : undefined,
      width: Number(r.width) || undefined,
      height: Number(r.height) || undefined,
      bytes: Number(r.bytes) || undefined,
      error: typeof r.error === 'string' ? r.error : undefined,
      solve: r.solve === true,
    };
    if (live) out.live = live;
    return out;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------- screen context

let current: ScreenShot | null = null;

export function isImageDataUrl(s: string): boolean {
  return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
}

/** 찍은 화면을 대화 문맥에 올린다. 이미지 형식이 아니면 null. */
export function setScreenShot(input: { image: string; width?: number; height?: number }, now = Date.now()): ScreenShot | null {
  if (typeof input.image !== 'string' || !isImageDataUrl(input.image)) return null;
  current = {
    image: input.image,
    width: Number(input.width) || 0,
    height: Number(input.height) || 0,
    at: now,
    lastUsedAt: now,
    uses: 0,
  };
  return current;
}

/** 지금 문맥에 남아 있는 화면 (마지막으로 쓴 뒤 10분이 지났으면 지운다). */
export function peekScreenShot(now = Date.now()): ScreenShot | null {
  if (current && now - current.lastUsedAt > SCREEN_TTL_MS) current = null;
  return current;
}

/** 이 화면으로 한 번 물어봤다고 표시한다 (기억 시간이 여기서부터 다시 10분). */
export function markScreenUsed(now = Date.now()): void {
  if (current) {
    current.lastUsedAt = now;
    current.uses += 1;
  }
}

/** "화면 지우기": 찍어 둔 화면을 잊는다. */
export function clearScreenShot(): void {
  current = null;
}

// ------------------------------------------------------------- prompts

/** 구름(clover)이 "화면 사진"으로 알아듣는 문장. 파일럿·문제 풀이를 건드리는 말은 넣지 않는다. */
export const SCREEN_IMAGE_NOTE =
  '이 사진은 지금 내 휴대폰(또는 태블릿)에 보이는 화면을 찍은 스크린샷이야. 화면에 보이는 글자·숫자·버튼·목록을 정확히 읽어 줘. 화면에 없는 내용은 추측하지 마.';

/** 시스템 프롬프트에 덧붙이는 한 줄. */
export const SCREEN_SYSTEM_NOTE =
  '사용자가 화면 사진(스크린샷)을 함께 보냈다면 그것은 지금 휴대폰·태블릿에 보이는 화면이다. 화면의 글자·숫자·버튼·목록을 정확히 읽고, 보이지 않는 것은 추측하지 않는다.';

/** 화면 설명에 처음 던지는 기본 질문. 구름 서버가 문제 풀이 모드로 바꾸지 않는 말만 쓴다. */
export const SCREEN_DEFAULT_QUESTION = '이 화면 뭐야?';

/**
 * 화면과 함께 보낼 사용자 질문 문장.
 * - followUp: 같은 화면으로 두 번째 이후 질문 ("그 다음은?", "저 버튼이 뭐야?").
 * - solve: 문제 풀이 모드 (이때만 "문제/풀이" 같은 말을 넣어 구름이 문제 풀이 모드로 답하게 한다).
 */
export function screenAskText(question: string, opts: { followUp?: boolean; solve?: boolean } = {}): string {
  const q = question.trim() || SCREEN_DEFAULT_QUESTION;
  const lead = opts.followUp
    ? '아까 찍어 둔 같은 화면(스크린샷)을 다시 보면서 이어서 답해 줘.'
    : '지금 내 휴대폰(또는 태블릿)에 보이는 화면을 찍은 스크린샷이야. 이 화면을 보고 알려 줘.';
  const tail = opts.solve ? '\n\n문제 풀이: 공식 → 대입 → 최종 답 → 자주 틀리는 함정 순서로 풀어 줘.' : '';
  return `${lead}\n내가 묻는 것: ${q}${tail}`;
}

export type ScreenContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

/** OpenAI 멀티모달 형식의 content 배열: 말 + 화면 사진(data URL). */
export function buildScreenContent(text: string, image: string): ScreenContentPart[] {
  return [
    { type: 'text', text: `${text}\n\n${SCREEN_IMAGE_NOTE}` },
    { type: 'image_url', image_url: { url: image } },
  ];
}

/** 이전 대화 + 이번 질문(화면 사진 포함) → OpenAI chat messages. 화면 사진은 질문마다 다시 실린다. */
export function buildScreenMessages(
  history: Array<{ role: string; content: string }>,
  question: string,
  image: string,
  opts: { followUp?: boolean; solve?: boolean } = {},
): object[] {
  return [...history, { role: 'user', content: buildScreenContent(screenAskText(question, opts), image) }];
}

// ------------------------------------------------------------- size guard & errors

/** data URL이 구름 한도(1,800,000자)를 넘는지. */
export function tooLargeForClover(image: string): boolean {
  return image.length > MAX_IMAGE_CHARS;
}

/**
 * 화면 사진이 너무 크면(1,800,000자 초과) 브라우저 canvas로 조금 더 줄여 JPEG로 다시 만든다.
 * 기기에서 한 번 더 줄여 보내는 것이라, 실패하면 원래 사진을 그대로 돌려준다.
 */
export async function shrinkScreenImage(image: string, maxChars = MAX_IMAGE_CHARS): Promise<string> {
  if (image.length <= maxChars) return image;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image'));
      el.src = image;
    });
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return image;
    let scale = 0.85;
    let out = image;
    for (let i = 0; i < 4 && out.length > maxChars; i++) {
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      out = canvas.toDataURL('image/jpeg', 0.68);
      scale *= 0.8;
    }
    return out.length < image.length ? out : image;
  } catch {
    return image;
  }
}

/** 구름·무료 AI가 화면 사진을 거절했을 때의 한글 안내. (예: 413 크기 초과, 비전 미지원, 키·한도) */
export function screenWhy(name: string, err: unknown): string {
  const m = String((err as Error)?.message ?? err ?? '').trim();
  const who = name || 'AI';
  if (m === '413' || /\b413\b/.test(m) || /사진이 너무 커요|too large/i.test(m)) {
    return `${who}: 화면 사진이 너무 커서 받지 못했어요(413). 새 화면 찍기로 한 번 더 찍거나, 화면을 지우고 다시 해 보세요.`;
  }
  if (/^(400|415|422)$/.test(m) || /vision|image|unsupported/i.test(m)) {
    return `${who}: 이 AI는 화면 사진 읽기를 지원하지 않아요. 설정 → 두뇌에서 구름(clover) 서버나 화면을 읽을 수 있는 무료 AI(Gemini 등)를 연결해 주세요.`;
  }
  if (/^40[13]$/.test(m)) return `${who}: 키를 받아들이지 않았어요(${m}). 설정에서 키를 다시 붙여넣어 주세요.`;
  if (m === '402') return `${who}: 키의 크레딧을 다 썼어요.`;
  if (m === '429') return `${who}: 지금 사용 한도를 다 썼어요. 잠시 뒤에 다시 해 보세요.`;
  if (/^5\d\d$/.test(m)) return `${who}: 서버가 잠시 바빠요(${m}). 잠시 뒤에 다시 해 보세요.`;
  if (/fetch|network|UnknownHost|Connect|Socket|timeout|abort|slow/i.test(m)) {
    return `${who}: 인터넷에 연결할 수 없어요. 연결을 확인하고 다시 해 보세요.`;
  }
  return `${who}: 화면을 설명하지 못했어요 (${m || '알 수 없는 오류'}).`;
}
