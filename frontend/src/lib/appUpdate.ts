/**
 * 구름 자비스 업데이트 확인 — 공개 저장소 tenhsy-max/grum-jarvis 를 실제로 확인한다.
 *
 * 1) releases/latest 에 릴리스가 있으면 그 태그를 앱 버전(VITE_APP_VERSION)과 비교.
 * 2) 릴리스가 없으면 android-apk.yml 워크플로의 최근 성공 빌드(head_sha·날짜·html_url)를 읽어
 *    이 앱을 빌드한 커밋(VITE_APP_COMMIT)과 비교한다.
 * 3) API 실패·오프라인·레이트리밋은 앱을 죽이지 않고 한글 안내만 돌려준다 (자동 팝업 없음).
 *
 * 공개 GitHub API만 읽는다: 키·토큰 없음, 유료 API 없음.
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import { isTauri } from './api';

export const GRUM_REPO = 'tenhsy-max/grum-jarvis';
export const GRUM_APK_WORKFLOW = 'android-apk.yml';
/** 다운로드 페이지: 최신 APK는 이 워크플로의 최근 성공 실행(Artifacts)에서 받는다. */
export const DOWNLOAD_PAGE = `https://github.com/${GRUM_REPO}/actions/workflows/${GRUM_APK_WORKFLOW}`;
export const RELEASES_PAGE = `https://github.com/${GRUM_REPO}/releases`;

/**
 * 원탭 인앱 업데이트(v5): 공개 릴리스에 첨부된 .apk 자산 주소만 허용한다.
 * https://github.com/tenhsy-max/grum-jarvis/releases/download/<태그>/<파일>.apk
 * 이 형식이 아니면 앱 안에서 내려받지 않고 다운로드 페이지로 넘어간다.
 */
export const APK_URL_RE = /^https:\/\/github\.com\/tenhsy-max\/grum-jarvis\/releases\/download\/[^/?#]+\/[^/?#]+\.[Aa][Pp][Kk]$/;

export function isAllowedApkUrl(url: unknown): url is string {
  return typeof url === 'string' && APK_URL_RE.test(url.trim());
}

export type BuildInfo = { version: string; commit: string };
export type LatestBuild = {
  source: 'release' | 'workflow';
  version: string; // 릴리스 태그 또는 "빌드 #번호"
  commit: string; // 커밋 SHA (모르면 '')
  date: string; // ISO 시각
  url: string; // 사람이 열 페이지
  apkUrl?: string; // 릴리스에 첨부된 .apk 자산 주소 — 있으면 [지금 업데이트]로 인앱 설치
};

export type UpdateResult =
  | { ok: true; available: boolean; unknown?: boolean; current: BuildInfo; latest: LatestBuild }
  | { ok: false; current: BuildInfo; message: string };

type EnvLike = { VITE_APP_VERSION?: string; VITE_APP_COMMIT?: string };

/** 이 앱의 빌드 정보. VITE_ 값이 없으면 기본값으로 안전하게 동작한다. */
export function currentBuild(env: EnvLike = (import.meta.env ?? {}) as EnvLike): BuildInfo {
  const version = String(env.VITE_APP_VERSION ?? '').trim() || '1.0.4';
  const commit = String(env.VITE_APP_COMMIT ?? '').trim();
  return { version, commit };
}

/** '1.0.10' > '1.0.9'. 숫자 부분만 비교하고 그 밖의 글자는 무시한다. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 같은 커밋인가 (짧은 SHA 7자리와 전체 SHA를 서로 맞춰 본다). */
export function sameCommit(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length < 7 || y.length < 7) return false;
  return x.startsWith(y.slice(0, 7)) || y.startsWith(x.slice(0, 7));
}

/** ISO 시각 → 한국 시간 "2026-12-25 16:30" (실행 환경의 시간대와 상관없이 같은 글자). */
export function kstDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + 9 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function rateMessage(r: Response): string {
  const left = r.headers?.get?.('x-ratelimit-remaining');
  if (left === '0') return 'GitHub 확인 한도를 다 썼어요. 보통 1시간 안에 다시 풀려요. 잠시 뒤에 다시 확인해 주세요.';
  return 'GitHub가 지금 확인을 받지 않았어요. 잠시 뒤에 다시 해 보세요.';
}

/** releases/latest 응답의 assets 에서 허용된 .apk 주소를 찾는다. 없으면 undefined. */
export function findApkAsset(rel: Record<string, unknown> | null | undefined): string | undefined {
  const assets = Array.isArray(rel?.assets) ? (rel!.assets as Array<Record<string, unknown>>) : [];
  for (const a of assets) {
    const u = typeof a?.browser_download_url === 'string' ? a.browser_download_url.trim() : '';
    if (isAllowedApkUrl(u)) return u;
  }
  return undefined;
}

/** 안드로이드 앱(Tauri WebView) 안에서 돌고 있는가 — 인앱 업데이트·네이티브 오브 기능의 조건. */
export function onAndroidApp(): boolean {
  return isTauri() && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

export type CheckOptions = {
  fetch?: typeof fetch;
  env?: EnvLike;
};

/** 공개 저장소에서 최신 릴리스 또는 최근 성공 APK 빌드를 확인한다. 던지지 않고 결과로 말한다. */
export async function checkForUpdate(opts: CheckOptions = {}): Promise<UpdateResult> {
  const f = opts.fetch ?? fetch;
  const current = currentBuild(opts.env);
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  const get = (url: string) => f(url, { headers, signal: AbortSignal.timeout(8000) });
  try {
    // 1) 릴리스
    const r1 = await get(`https://api.github.com/repos/${GRUM_REPO}/releases/latest`);
    if (r1.status === 403 || r1.status === 429) return { ok: false, current, message: rateMessage(r1) };
    if (r1.ok) {
      const rel = (await r1.json()) as Record<string, unknown>;
      const tag = typeof rel.tag_name === 'string' ? rel.tag_name : '';
      if (tag) {
        const target = typeof rel.target_commitish === 'string' ? rel.target_commitish : '';
        const latest: LatestBuild = {
          source: 'release',
          version: tag.replace(/^v/i, ''),
          commit: /^[0-9a-f]{7,40}$/i.test(target) ? target : '',
          date: String(rel.published_at ?? rel.created_at ?? ''),
          url: typeof rel.html_url === 'string' && rel.html_url ? rel.html_url : RELEASES_PAGE,
        };
        const apkUrl = findApkAsset(rel);
        if (apkUrl) latest.apkUrl = apkUrl;
        return { ok: true, available: compareVersions(latest.version, current.version) > 0, current, latest };
      }
    }

    // 2) 릴리스가 없으면: 최근 성공한 APK 빌드
    const r2 = await get(
      `https://api.github.com/repos/${GRUM_REPO}/actions/workflows/${GRUM_APK_WORKFLOW}/runs?status=success&per_page=1`,
    );
    if (r2.status === 403 || r2.status === 429) return { ok: false, current, message: rateMessage(r2) };
    if (!r2.ok) return { ok: false, current, message: `업데이트 정보를 가져오지 못했어요 (HTTP ${r2.status}). 잠시 뒤에 다시 해 보세요.` };
    const data = (await r2.json()) as { workflow_runs?: Array<Record<string, unknown>> };
    const run = Array.isArray(data?.workflow_runs) ? data.workflow_runs[0] : undefined;
    if (!run) {
      return { ok: false, current, message: '아직 성공한 APK 빌드가 없어요. 첫 빌드가 끝나면 여기서 확인할 수 있어요.' };
    }
    const sha = typeof run.head_sha === 'string' ? run.head_sha : '';
    const num = Number(run.run_number);
    const latest: LatestBuild = {
      source: 'workflow',
      version: Number.isFinite(num) && num > 0 ? `빌드 #${num}` : '최신 빌드',
      commit: sha,
      date: String(run.updated_at ?? run.created_at ?? ''),
      url: typeof run.html_url === 'string' && run.html_url ? run.html_url : DOWNLOAD_PAGE,
    };
    if (!current.commit) {
      // 이 앱은 빌드 커밋을 모른다(1회성): 새 것인지 단정하지 않고 최신 빌드 정보만 보여 준다.
      return { ok: true, available: false, unknown: true, current, latest };
    }
    return { ok: true, available: !!sha && !sameCommit(sha, current.commit), current, latest };
  } catch {
    return { ok: false, current, message: '인터넷에 연결할 수 없어 업데이트를 확인하지 못했어요. 연결을 확인하고 다시 해 보세요.' };
  }
}

/** 설정 화면·버튼에 한 줄로 보여 줄 안내 문구. */
export function updateStatusText(r: UpdateResult): string {
  if (!r.ok) return r.message;
  const when = kstDate(r.latest.date);
  const tail = when ? ` · ${when}` : '';
  if (r.available) return `새 버전이 있어요: ${r.latest.version}${tail}`;
  if (r.unknown) {
    return `최신 빌드는 ${r.latest.version}${tail}이에요. 지금 설치된 앱은 빌드 정보가 없어 새 것인지 비교할 수 없어요. 다운로드 페이지에서 확인해 주세요.`;
  }
  return `지금 최신이에요 (${r.latest.version}${tail}).`;
}

/** 새 버전에 인앱 업데이트(릴리스 .apk 자산)를 쓸 수 있는가. */
export function canInAppUpdate(r: UpdateResult | null | undefined): boolean {
  return !!r && r.ok && r.available && isAllowedApkUrl(r.latest.apkUrl);
}

/** 다운로드 진행률 (percent: 0..100, 전체 크기를 모르면 -1). */
export type InstallProgress = { downloaded: number; total: number; percent: number };
export type InstallOutcome = { ok: true; bytes?: number } | { ok: false; needPermission?: boolean; message: string };

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
type ChannelLike = { onmessage: ((m: unknown) => void) | null };

export type InstallOptions = {
  fileName?: string;
  onProgress?: (p: InstallProgress) => void;
  /** 시험용: Tauri invoke 대신 부를 함수 */
  call?: InvokeFn;
  /** 시험용: Tauri Channel 대신 쓸 채널 */
  makeChannel?: () => ChannelLike;
  /** 시험용: 안드로이드 앱인지 강제 */
  android?: boolean;
};

/**
 * 원탭 인앱 업데이트: Kotlin 플러그인(plugin:ultronupdate|downloadAndInstall)이
 * 공개 릴리스 APK 를 cacheDir 로 내려받아 시스템 설치 창을 연다.
 * 권한(알 수 없는 앱 설치 허용)이 없으면 needPermission=true 로 돌아오고, 설정 화면을 열어 준다.
 */
export async function installApkUpdate(apkUrl: string, opts: InstallOptions = {}): Promise<InstallOutcome> {
  const url = typeof apkUrl === 'string' ? apkUrl.trim() : '';
  if (!isAllowedApkUrl(url)) {
    return { ok: false, message: '새 버전 APK 주소를 찾지 못했어요. 다운로드 페이지에서 받아 주세요.' };
  }
  const android = opts.android ?? onAndroidApp();
  if (!android) {
    return { ok: false, message: '앱 안 업데이트는 안드로이드 앱에서만 돼요. 다운로드 페이지를 열어 주세요.' };
  }
  const call = opts.call ?? (invoke as unknown as InvokeFn);
  const fileName = opts.fileName?.trim() || url.split('/').pop()!.replace(/[?#].*$/, '');
  try {
    let ch: ChannelLike | null = null;
    if (opts.onProgress) {
      ch = opts.makeChannel ? opts.makeChannel() : (new Channel() as unknown as ChannelLike);
      const report = opts.onProgress;
      ch.onmessage = (m) => {
        const p = m as Partial<InstallProgress> | null | undefined;
        if (p && typeof p.percent === 'number') {
          report({ downloaded: Number(p.downloaded) || 0, total: Number(p.total) || 0, percent: p.percent });
        }
      };
    }
    const args: Record<string, unknown> = { url, fileName };
    if (ch) args.onProgress = ch;
    const r = (await call('plugin:ultronupdate|downloadAndInstall', args)) as Record<string, unknown> | null | undefined;
    if (r?.ok === true) return { ok: true, bytes: Number(r.bytes) || undefined };
    return {
      ok: false,
      needPermission: r?.needPermission === true,
      message: typeof r?.error === 'string' ? r.error : '업데이트를 설치하지 못했어요. 다시 해 보세요.',
    };
  } catch {
    return { ok: false, message: '앱 안에서 업데이트를 시작하지 못했어요. 다운로드 페이지에서 받아 주세요.' };
  }
}

/** 현재 버전 표시: "v1.0.4 · a1b2c3d" */
export function currentVersionLabel(b: BuildInfo = currentBuild()): string {
  return b.commit ? `v${b.version} · ${b.commit.slice(0, 7)}` : `v${b.version}`;
}

/** 다운로드 페이지(구름 자비스 공개 저장소)를 브라우저로 연다. 다른 주소는 무시한다. */
export async function openDownloadPage(url: string = DOWNLOAD_PAGE): Promise<boolean> {
  const safe = /^https:\/\/github\.com\/tenhsy-max\/grum-jarvis(\/|$)/.test(url) ? url : DOWNLOAD_PAGE;
  if (isTauri() && /Android/i.test(navigator.userAgent)) {
    try {
      await invoke('plugin:ultronscreen|open', { url: safe });
      return true;
    } catch {
      /* 플러그인이 없으면 아래 브라우저 열기로 넘어간다 */
    }
  }
  try {
    window.open(safe, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}
