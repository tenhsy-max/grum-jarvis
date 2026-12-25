/**
 * The Android app's link to the desktop Ultron.
 *
 * Synced: the PC answered at the saved Tailscale address with the pairing key,
 * so the phone uses the PC's brain, tools, voice and shared history.
 * Standalone: no PC in reach, so the phone talks to a cloud model with the
 * user's own key, speaks with Android's voice, and queues chat lines to upload
 * to the PC's history on the next sync.
 *
 * On the PC (browser HUD or desktop app) none of this applies: hub() is '' and
 * every call stays same-origin, exactly as before.
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import { authHeaders, isTauri } from './api';
import { copyPcKeys, type Paid, type Provider } from './brain';
import { parseTailnetAddress } from './qr';
import { getLinkSecrets, LINK_SECRET_KEYS, saveLinkSecrets, useVault, type LinkSecrets } from './vault';

export type PhoneLink = {
  address: string; // https://my-pc.tail1234.ts.net (from Settings on the PC)
  key: string; // pairing key shown on the PC
  cloudBase: string; // OpenAI-compatible endpoint for standalone mode
  cloudKey: string;
  cloudModel: string;
  standalone: boolean; // chosen in Settings: never use the PC
  nvidia: string; // free keys, added in the setup screen (lib/brain.ts)
  openrouter: string;
  google: string;
  claude: string;
  openai: string;
  paid: Paid | ''; // the one paid AI you switched on, if any
  off: Provider[]; // free ones you switched off
  gemmaFirst: boolean;
};

const LINK = 'ultron.phone';
const QUEUE = 'ultron.phone.queue';
const DEFAULTS: PhoneLink = {
  address: '',
  key: '',
  cloudBase: 'https://openrouter.ai/api/v1',
  cloudKey: '',
  cloudModel: 'google/gemini-2.5-flash',
  standalone: false,
  nvidia: '',
  openrouter: '',
  google: '',
  claude: '',
  openai: '',
  paid: '',
  off: [],
  gemmaFirst: false,
};

export const onPhone = (): boolean => isTauri() && /Android/i.test(navigator.userAgent);

export function loadLink(): PhoneLink {
  try {
    const raw = JSON.parse(localStorage.getItem(LINK) || '{}') as Partial<PhoneLink>;
    return useVault() ? { ...DEFAULTS, ...raw, ...getLinkSecrets() } : { ...DEFAULTS, ...raw };
  } catch {
    return DEFAULTS;
  }
}

export function saveLink(l: PhoneLink): void {
  const cleanAddress = l.address.trim().replace(/\/+$/, '');
  const full = { ...l, address: cleanAddress };
  if (useVault()) {
    const publicPart: Record<string, unknown> = { ...full };
    const secrets: LinkSecrets = {};
    for (const k of LINK_SECRET_KEYS) {
      if (l[k]) secrets[k] = l[k];
      delete publicPart[k];
    }
    void saveLinkSecrets(secrets, publicPart, full);
    return;
  }
  localStorage.setItem(LINK, JSON.stringify(full));
}

let synced = false;
export const isSynced = (): boolean => !onPhone() || synced;

/** Prefix for Ultron API calls: '' on the PC, the PC's address on a synced phone. */
export const hub = (): string => (onPhone() && synced ? loadLink().address : '');

/** Is the PC reachable right now? Updates hub(). On sync, uploads queued chat. */
export async function checkLink(): Promise<boolean> {
  if (!onPhone()) return true;
  const { address, key, standalone, paid } = loadLink();
  const safeAddress = parseTailnetAddress(address);
  let ok = false;
  if (safeAddress && key && !standalone) {
    try {
      const r = await fetch(`${safeAddress}/v1/ultron/phone`, {
        headers: { 'X-Ultron-Phone': key },
        signal: AbortSignal.timeout(3000),
      });
      ok = r.ok;
    } catch {
      ok = false;
    }
  }
  const was = synced;
  synced = ok;
  if (ok && !was && safeAddress) await Promise.all([flushQueue(), copyPcKeys(safeAddress, key, !!paid)]);
  return ok;
}

// ------------------------------------------------------------- shared history
export type HistoryEntry = { id: string; ts: number; role: 'user' | 'ultron'; text: string; from?: string };

function readQueue(): HistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) || '[]');
  } catch {
    return [];
  }
}

async function postHistory(entries: HistoryEntry[], headers: Record<string, string>): Promise<boolean> {
  try {
    const r = await fetch(`${hub()}/v1/ultron/history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ entries }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function flushQueue(): Promise<void> {
  const q = readQueue();
  if (q.length && (await postHistory(q, authHeaders()))) localStorage.removeItem(QUEUE);
}

/** Store one exchange in the shared history (or queue it until the PC is back). */
export async function logTurn(user: string, reply: string): Promise<void> {
  const ts = Date.now() / 1000;
  const from = onPhone() ? 'phone' : 'pc';
  const id = () => `${from}-${crypto.randomUUID()}`;
  const entries: HistoryEntry[] = [
    { id: id(), ts, role: 'user', text: user, from },
    { id: id(), ts: ts + 0.001, role: 'ultron', text: reply, from },
  ];
  if (isSynced() && (await postHistory(entries, authHeaders()))) return;
  if (onPhone()) localStorage.setItem(QUEUE, JSON.stringify([...readQueue(), ...entries].slice(-400)));
}

export async function fetchHistory(limit = 30): Promise<HistoryEntry[]> {
  if (!isSynced()) return readQueue().slice(-limit);
  try {
    const r = await fetch(`${hub()}/v1/ultron/history?limit=${limit}`, { headers: authHeaders() });
    return r.ok ? ((await r.json()).entries as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

// ------------------------------------------------- Android speech in and out
// Android's WebView has no Web Speech API, so the app's VoicePlugin (Kotlin)
// uses the phone's own recognizer and text-to-speech.

/** Listen for one sentence. Resolves '' on silence or no match.
 * With `onPartial` (full-duplex mode) Android sends the words while the user is still
 * talking, so a barge-in can stop the voice before the sentence has finished. */
export async function listenOnce(lang: string, onPartial?: (text: string) => void): Promise<string> {
  if (!onPartial) {
    const r = await invoke<{ text?: string }>('plugin:ultronvoice|listen', { lang });
    return r?.text ?? '';
  }
  const channel = new Channel<{ text?: string }>();
  channel.onmessage = (m) => {
    if (m?.text) onPartial(m.text);
  };
  const r = await invoke<{ text?: string }>('plugin:ultronvoice|listen', { lang, onPartial: channel });
  return r?.text ?? '';
}

/** Android TTS with the voice attributes chosen in Settings (rate 0.7–1.5, pitch 0.6–1.4). */
export async function speakNative(text: string, lang: string, opts: { rate?: number; pitch?: number } = {}): Promise<void> {
  await invoke('plugin:ultronvoice|speak', { text, lang, rate: opts.rate ?? 1, pitch: opts.pitch ?? 1 });
}

/** A short Korean hint for a phone TTS failure (VoicePlugin already sends Korean; Tauri errors are English). */
export function ttsErrorMessage(err: unknown): string {
  const raw = (typeof err === 'string' ? err : ((err as { message?: string } | null)?.message ?? String(err ?? ''))).trim();
  if (/not ready/i.test(raw)) return '음성(TTS)이 아직 준비되지 않았어요. 잠시 후 다시 말해 보세요.';
  if (/LANG_MISSING_DATA|LANG_NOT_SUPPORTED|missing data|not supported/i.test(raw))
    return '이 휴대폰에 이 언어의 음성이 설치돼 있지 않아요. Android 설정 → 텍스트 음성 변환에서 음성 데이터를 설치해 주세요.';
  if (/plugin|ultronvoice|not found/i.test(raw)) return '음성 플러그인을 찾을 수 없어요. 앱을 완전히 껐다가 다시 열어 주세요.';
  return raw || '음성을 재생하지 못했어요.';
}

/** Stop the voice only (barge-in / interrupting a reply): the ear keeps listening. */
export function hushNative(): void {
  void invoke('plugin:ultronvoice|hush').catch(() => undefined);
}

/** Stop both the voice and the ear (mic off, shutdown). */
export function stopNative(): void {
  void invoke('plugin:ultronvoice|stop').catch(() => undefined);
}

/** 퀵타일·바탕화면 오브로 앱이 열렸을 때: "바로 듣기 시작" 신호를 한 번만 받는다. */
export async function takeLaunchListen(): Promise<boolean> {
  try {
    const r = await invoke<{ listen?: boolean }>('plugin:ultronvoice|launch');
    return r?.listen === true;
  } catch {
    return false;
  }
}

/** 바탕화면 구름펫형 오브(OrbOverlayService.kt) 상태와 켜기/끄기·배회 설정. 키는 필요 없다. */
export type OrbOverlay = { on: boolean; permission: boolean; roaming: boolean };

export async function orbCommand(
  action: 'status' | 'on' | 'off' | 'permission' | 'roaming',
  roaming?: boolean,
): Promise<OrbOverlay> {
  try {
    const args: Record<string, unknown> = roaming === undefined ? { action } : { action, roaming };
    const r = await invoke<Partial<OrbOverlay>>('plugin:ultroncommand|orb', args);
    return { on: r?.on === true, permission: r?.permission === true, roaming: r?.roaming !== false };
  } catch {
    return { on: false, permission: false, roaming: true };
  }
}

/** The text of a QR code in the camera's picture, or ''. Only the middle square is read. */
export async function readQr(v: HTMLVideoElement): Promise<string> {
  const side = Math.min(v.videoWidth, v.videoHeight);
  if (!side) return '';
  const n = Math.min(side, 720);
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data;
  let gray = '';
  for (let i = 0; i < px.length; i += 4) gray += String.fromCharCode((px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8);
  const r = await invoke<{ text?: string }>('plugin:ultronvoice|qr', { gray: btoa(gray), width: n });
  return r?.text ?? '';
}

// ------------------------------------------------------------------- cameras
export type Cam = 'back' | 'front' | 'both';

/** "open the front camera", "use both cameras", "flip the camera", "exit vision": which one, or null. */
export function cameraCommand(said: string, now: Cam): Cam | 'on' | 'off' | null {
  const s = said
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(ultron|please|the|my|to|mode|now)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(exit|close|stop|end|turn off) (vision|cameras?)$/.test(s)) return 'off';
  if (/^(flip|switch|change) cameras?$/.test(s)) return now === 'back' ? 'front' : 'back';
  const m = s.match(/^(?:(?:open|start|turn on|switch|use|show) )?(back|rear|front|selfie|both|dual) cameras?$/);
  if (m) return /front|selfie/.test(m[1]) ? 'front' : /both|dual/.test(m[1]) ? 'both' : 'back';
  return /^((open|start|turn on) (vision|camera)|vision)$/.test(s) ? 'on' : null;
}

type Msg = { role: string; content: string };
/** How a picture is explained to the model when it is what the phone camera sees. */
export const CAMERA_IMAGE_NOTE =
  '(This picture is what my phone camera sees right now. Answer from it. Name things exactly, ' +
  'read any text, and say so if you cannot tell. If two pictures are side by side, they are my back and front cameras.)';
/** Standalone phone: put the picture into the last question (OpenAI image format).
 * `note` is the sentence after the question; the camera's wording by default (화면 분석은 screenVision.ts 의 문장). */
export function withImage(messages: Msg[], image: string | null, note: string = CAMERA_IMAGE_NOTE): object[] {
  if (!image || !messages.length) return messages;
  const last = messages[messages.length - 1];
  const text = `${last.content}\n\n${note}`;
  return [...messages.slice(0, -1), { role: last.role, content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] }];
}

/** A camera that has just opened sends black pictures first. */
export function isBlack(px: Uint8ClampedArray): boolean {
  for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 36) return false;
  return true;
}

/** What the phone draws: the humanoid only once it can be seen, and never over the camera's buttons. */
export const shownLook = (look: 'orb' | 'humanoid', ready: boolean, camera: boolean): 'orb' | 'humanoid' =>
  look === 'humanoid' && ready && !camera ? 'humanoid' : 'orb';
