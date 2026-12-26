/**
 * 📷 자율 스캔 모드 — 카메라가 필요한 말을 알아채고, 스스로 켜서 → 한 장 찍고 → 끄고 → 구름(clover) 비전으로 답해요.
 *
 * - "이거 봐 줘", "내 손에 든 거 뭐야", "내 표정 봐", "문서 읽어 줘", "앞 카메라 / 뒤 카메라" 처럼
 *   말만으로는 답할 수 없고 지금 카메라에 보이는 것이 필요한 질문을 찾아요(detectAutoScan).
 * - 앞/뒤 카메라는 말 안에서 고르고(얼굴·표정·셀카 → 앞, 그 밖에는 뒤), 말이 없으면 뒤쪽.
 * - 한 장을 찍자마자 카메라를 곧바로 꺼요. 분석 중에도 카메라는 꺼져 있어요 — 배터리·발열·개인정보 0.
 * - "카메라 꺼" 하면 진행 중인 스캔을 즉시 취소하고 카메라를 꺼요. 항상 켜 두는 백그라운드 녹화는 없어요.
 * - 이 파일은 React·Tauri 에 기대지 않아요(시험: autoScan.test.ts). 카메라를 실제로 여닫는 일은
 *   UltronPage 가 PhoneVision(visionFrame.grab)에 넘겨줘요.
 */

export type AutoScanFacing = 'front' | 'back';

export type AutoScanPlan = {
  kind: 'scan';
  facing: AutoScanFacing;
  /** 모델에 그대로 물을 말(호출어만 뗀 원래 말). */
  query: string;
  /** 왜 카메라가 필요하다고 봤나 — 'camera' | 'deictic' | 'hand' | 'self' | 'document' | 'translate' | 'problem' | 'english' */
  reason: string;
};

export type AutoScanDirective =
  | AutoScanPlan
  | { kind: 'off' } // "카메라 꺼" — 지금 진행 중인 스캔을 끊고 카메라를 꺼요
  | { kind: 'on'; facing: AutoScanFacing }; // "카메라 켜" — 직접 켜 두기(수동)

export const AUTO_SCAN_TIMEOUT_MS = 9500;
export const AUTO_SCAN_POLL_MS = 150;

export const AUTO_SCAN_NOTICE: Record<AutoScanFacing, string> = {
  front: '앞쪽 카메라로 한 장 볼게요…',
  back: '뒤쪽 카메라로 한 장 볼게요…',
};
export const AUTO_SCAN_NO_FRAME = '카메라 화면을 받지 못했어요. 카메라 권한을 확인하거나 밝은 곳에서 다시 해 보세요.';
export const AUTO_SCAN_FAILED = '카메라로 보려다 문제가 생겼어요. 다시 해 보세요.';
export const CAMERA_OFF_REPLY = '카메라를 껐어요.';
export const CAMERA_ON_REPLY = '카메라를 켰어요. 다 쓰면 "카메라 꺼"라고 말해 주세요.';

const WAKE = /^(?:구름아|구름\s*자비스|자비스)[,!.]?\s*/;

function clean(said: string): string {
  return (said ?? '').replace(/\s+/g, ' ').trim().replace(WAKE, '').trim();
}

const SIDE = '(?:앞\\s*쪽?|뒤\\s*쪽?|뒷|전면|후면|front|back|rear)\\s*';
const CAM_OFF =
  new RegExp(
    `^(?:${SIDE})?(?:카메라|캠|비전|시각\\s*모드|카메라\\s*모드)(?:를|좀)?\\s*(?:꺼|꺼\\s*줘|꺼\\s*주세요|꺼줘|꺼라|끄기|끄세요|끄어|닫아|닫아\\s*줘|닫아줘|닫기|종료|종료해|종료해\\s*줘|그만|오프|off|stop|스톱)(?:\\s*(?:줘|주세요|해|해요))?\\s*[.!?~]*$`,
    'i',
  );
const CAM_OFF_EN = /^(?:please\s+)?(?:turn\s+off|close|stop|exit|end|disable)\s+(?:the\s+)?(?:(?:front|back|rear)\s+)?(?:camera|vision|cam)(?:\s+mode)?\s*[.!?~]*$/i;
const CAM_ON =
  new RegExp(
    `^(?:${SIDE})?(?:카메라|캠|비전|시각\\s*모드|카메라\\s*모드)(?:를|좀)?\\s*(?:켜|켜\\s*줘|켜줘|켜\\s*주세요|켜세요|켜라|열어|열어\\s*줘|열어줘|열기|온|on|시작|시작해)(?:\\s*(?:줘|주세요|해|해요))?\\s*[.!?~]*$`,
    'i',
  );

const FRONT =
  /(?:앞\s*쪽?|전면|프론트|front)\s*카메라|셀카|셀피|selfie|front\s*cam|(?:내|제)\s*(?:얼굴|표정|모습|머리|화장|옷|차림|복장)|\bmy\s+(?:face|expression|look|outfit|hair)\b|(?:얼굴|표정)\s*(?:좀\s*)?(?:봐|봐\s*줘|봐줘|보여|찍어|어때|어떄|확인|괜찮)|(?:어때|어떻게)\s*보여|how\s+do\s+i\s+look|fit\s*check/i;
const BACK = /(?:뒤\s*쪽?|뒷|후면|back|rear)\s*카메라|back\s*cam|rear\s*cam/i;

const VISION_VERB = /봐|보여|찍어|어때|어떄|확인|괜찮|상태|뭐|어떻|보이나|read|look|check|photo|picture/i;
const CAMERA_USE =
  /(?:카메라|캠)(?:로|으로)?\s*(?:한\s*장\s*)?(?:봐|봐\s*줘|봐줘|보여|보여\s*줘|보여줘|찍어|찍어\s*줘|찍어줘|읽어|읽어\s*줘|읽어줘|확인해|확인해\s*줘|비춰|비춰\s*줘)|(?:카메라|캠)\s*(?:를\s*)?(?:켜고|열고)\s*(?:봐|보여|찍어|읽어|확인)|(?:back|front|rear)?\s*camera\s+(?:look|see|check|read|shoot|take)/i;
const DEICTIC =
  /(?:이거|이것|이게|요거|요것|이\s*물건|이\s*걸)\s*(?:는|가|좀|도|을|를)?\s*(?:봐|봐\s*줘|봐줘|보여|보여\s*줘|보여줘|뭐야|뭐예요|뭐임|뭐지|뭔지|뭔가요|설명해|설명해\s*줘|설명|알려\s*줘|알려줘|읽어|읽어\s*줘|읽어줘|번역해\s*줘|해석해\s*줘|어때|확인해\s*줘|찍어)|^(?:이거|이것|이게|요거)\s*(?:뭐야|뭐예요|뭐지|뭔가요)/;
const HAND =
  /(?:내\s*)?손(?:에|이)\s*(?:든|들린|있는|쥔|쥐고\s*있는)|들고\s*있는\s*(?:거|것)|(?:내\s*)?손\s*(?:좀\s*)?(?:봐|봐\s*줘|뭐야|뭔지)|in\s+my\s+hand|what'?s?\s+in\s+my\s+hand/i;
const DOCUMENT =
  /(?:문서|종이|책|영수증|라벨|메뉴판|메뉴|간판|안내문|문제|쪽지|메모|글자)\s*(?:좀\s*)?(?:읽어|읽어\s*줘|읽어줘|봐|봐\s*줘|봐줘|정리해|정리해\s*줘|요약해|요약해\s*줘|설명해|설명해\s*줘|알려|알려\s*줘|번역해)|(?:read|scan|translate)\s+(?:this|the)\s+(?:document|text|receipt|menu|label|sign|page|book)/i;
const TRANSLATE = /(?:이거|이것|이게|사진|보이는|라벨|메뉴|간판|글자).{0,12}번역|^(?:좀\s*)?번역해\s*(?:줘|주세요)?\s*[.!?~]*$|translate\s+this/i;
const PROBLEM = /이\s*문제\s*(?:좀\s*)?(?:풀어|봐|봐\s*줘|읽어|찍어)/;
const ENGLISH =
  /^(?:what\s+is\s+this|what'?s\s+this|look\s+at\s+this|look\s+at\s+my\s+face|read\s+this|translate\s+this|take\s+a\s+(?:photo|picture)|check\s+my\s+face|how\s+do\s+i\s+look)\b/i;

function facingOf(s: string): AutoScanFacing {
  if (FRONT.test(s)) return 'front';
  if (BACK.test(s)) return 'back';
  return 'back';
}

/**
 * 말 한 줄에서 카메라 명령(끄기·켜기·자율 스캔)을 읽어요. 카메라와 상관없으면 null.
 * 순서: 끄기 → 켜기 → 스캔이 필요한 질문.
 */
export function detectAutoScan(said: string): AutoScanDirective | null {
  const s = clean(said);
  if (!s) return null;
  // 다른 도구의 말(다이브·NND·구름집 지식)은 가로채지 않아요
  if (/^(?:다이브|nnd|구름집|구름\s*집)\b/i.test(s)) return null;

  if (CAM_OFF.test(s) || CAM_OFF_EN.test(s)) return { kind: 'off' };
  if (CAM_ON.test(s)) return { kind: 'on', facing: facingOf(s) };

  // 카메라를 직접 언급("카메라로 봐 줘", "앞 카메라로 찍어 줘")
  if (CAMERA_USE.test(s)) return { kind: 'scan', facing: facingOf(s), query: s, reason: 'camera' };
  if (FRONT.test(s) && VISION_VERB.test(s)) return { kind: 'scan', facing: 'front', query: s, reason: 'self' };
  if (HAND.test(s)) return { kind: 'scan', facing: facingOf(s), query: s, reason: 'hand' };
  if (PROBLEM.test(s)) return { kind: 'scan', facing: 'back', query: s, reason: 'problem' };
  if (DOCUMENT.test(s)) return { kind: 'scan', facing: facingOf(s), query: s, reason: 'document' };
  if (DEICTIC.test(s)) return { kind: 'scan', facing: facingOf(s), query: s, reason: 'deictic' };
  if (TRANSLATE.test(s)) return { kind: 'scan', facing: facingOf(s), query: s, reason: 'translate' };
  if (ENGLISH.test(s)) return { kind: 'scan', facing: facingOf(s), query: s, reason: 'english' };
  return null;
}

/** 한 장 찍으려고 기다려 줄 안내 문구. */
export function autoScanNotice(facing: AutoScanFacing): string {
  return AUTO_SCAN_NOTICE[facing];
}

const FRAME = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export function isCameraFrame(s: unknown): s is string {
  return typeof s === 'string' && FRAME.test(s);
}

export type FrameWaitOptions = {
  timeoutMs?: number;
  pollMs?: number;
  isCancelled?: () => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * 카메라가 첫 프레임을 내놓을 때까지 조금 기다려요(검은 첫 화면은 grab 이 null 로 거른다).
 * 한 프레임(data URL)을 받으면 돌려주고, 시간 초과·취소면 null. 던지지 않아요.
 */
export async function waitForAutoScanFrame(
  grab: () => string | null | Promise<string | null>,
  opts: FrameWaitOptions = {},
): Promise<string | null> {
  const timeoutMs = opts.timeoutMs ?? AUTO_SCAN_TIMEOUT_MS;
  const pollMs = opts.pollMs ?? AUTO_SCAN_POLL_MS;
  const now = opts.now ?? (() => Date.now());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const cancelled = opts.isCancelled ?? (() => false);
  const deadline = now() + timeoutMs;
  for (;;) {
    if (cancelled()) return null;
    let frame: string | null = null;
    try {
      frame = await grab();
    } catch {
      frame = null;
    }
    if (cancelled()) return null;
    if (isCameraFrame(frame)) return frame;
    if (now() >= deadline) return null;
    await sleep(pollMs);
  }
}

export type AutoScanEnv = {
  /** 카메라를 켜요(그 방향으로). PhoneVision 이 뜨는 동안. */
  open: (facing: AutoScanFacing) => void | Promise<void>;
  /** 지금 카메라의 한 프레임(data URL) 또는 아직이면 null. */
  grab: () => string | null | Promise<string | null>;
  /** 카메라를 꺼요 — 언제나 불려요. */
  close: () => void | Promise<void>;
  /** 찍은 한 장으로 물어 답을 받아요(기존 구름 비전 경로). */
  analyze: (query: string, image: string) => Promise<string>;
};

export type AutoScanResult =
  | { ok: true; answer: string; facing: AutoScanFacing; image: string }
  | { ok: false; error: 'cancelled' | 'no_frame' | 'failed'; message: string };

/**
 * 자율 스캔 한 번: 카메라 켜기 → 첫 프레임 → (곧바로 카메라 끄기) → 분석 → 답.
 * 카메라는 프레임을 찍은 직후에 끄고, 오류·취소·시간 초과에도 finally 에서 반드시 꺼요.
 * signal 이 aborted 되면 그 순간 취소하고 결과를 버려요(카메라도 끔).
 */
export async function runAutoScan(
  plan: AutoScanPlan,
  env: AutoScanEnv,
  opts: { signal?: AbortSignal; timeoutMs?: number; pollMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<AutoScanResult> {
  const isCancelled = () => !!opts.signal?.aborted;
  let closed = false;
  const closeOnce = async () => {
    if (closed) return;
    closed = true;
    try {
      await env.close();
    } catch {
      /* 카메라를 못 닫아도 앱은 살아 있음 */
    }
  };
  const cancelled = (): AutoScanResult => ({ ok: false, error: 'cancelled', message: '' });
  if (isCancelled()) return cancelled();
  try {
    await env.open(plan.facing);
    if (isCancelled()) return cancelled();
    const image = await waitForAutoScanFrame(env.grab, {
      timeoutMs: opts.timeoutMs,
      pollMs: opts.pollMs,
      now: opts.now,
      sleep: opts.sleep,
      isCancelled,
    });
    // 🎯 한 프레임을 얻거나 못 얻거나, 카메라는 여기서 바로 꺼요 — 분석 중에도 카메라 OFF(배터리·발열·개인정보 0).
    await closeOnce();
    if (isCancelled()) return cancelled();
    if (!image) return { ok: false, error: 'no_frame', message: AUTO_SCAN_NO_FRAME };
    const answer = await env.analyze(plan.query, image);
    if (isCancelled()) return cancelled();
    return { ok: true, answer, facing: plan.facing, image };
  } catch (e) {
    const msg = String((e as Error)?.message ?? e ?? '');
    return { ok: false, error: 'failed', message: msg ? `${AUTO_SCAN_FAILED} (${msg.slice(0, 80)})` : AUTO_SCAN_FAILED };
  } finally {
    await closeOnce();
  }
}
