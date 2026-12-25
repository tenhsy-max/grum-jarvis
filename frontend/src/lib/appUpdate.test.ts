import { describe, expect, it, vi } from 'vitest';
import {
  DOWNLOAD_PAGE,
  GRUM_APK_WORKFLOW,
  GRUM_REPO,
  canInAppUpdate,
  checkForUpdate,
  compareReleaseVersion,
  compareVersions,
  currentBuild,
  currentVersionLabel,
  findApkAsset,
  installApkUpdate,
  isAllowedApkUrl,
  kstDate,
  parseVersionTag,
  sameCommit,
  updateStatusText,
  versionLabel,
} from './appUpdate';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const WORKFLOW_URL = `https://api.github.com/repos/${GRUM_REPO}/actions/workflows/${GRUM_APK_WORKFLOW}/runs?status=success&per_page=1`;
const RELEASE_URL = `https://api.github.com/repos/${GRUM_REPO}/releases/latest`;

describe('build info & helpers', () => {
  it('reads VITE_APP_VERSION / VITE_APP_COMMIT / VITE_APP_BUILD with safe defaults', () => {
    expect(currentBuild({ VITE_APP_VERSION: '1.2.3', VITE_APP_COMMIT: 'abc1234', VITE_APP_BUILD: '12' })).toEqual({ version: '1.2.3', commit: 'abc1234', build: '12' });
    expect(currentBuild({ VITE_APP_VERSION: '1.2.3', VITE_APP_COMMIT: 'abc1234' })).toEqual({ version: '1.2.3', commit: 'abc1234', build: '' });
    expect(currentBuild({})).toEqual({ version: '1.0.4', commit: '', build: '' });
    expect(currentVersionLabel({ version: '1.0.4', commit: 'abcdef123456', build: '' })).toBe('v1.0.4 · abcdef1');
    expect(currentVersionLabel({ version: '1.0.4', commit: '', build: '' })).toBe('v1.0.4');
    expect(currentVersionLabel({ version: '1.0.4', commit: 'abcdef123456', build: '12' })).toBe('v1.0.4 (빌드 12) · abcdef1');
    expect(currentVersionLabel({ version: '1.0.4', commit: '', build: '12' })).toBe('v1.0.4 (빌드 12)');
  });

  it('parses release tags with a build number and labels them nicely', () => {
    expect(parseVersionTag('v1.0.4-b12')).toEqual({ base: '1.0.4', build: 12 });
    expect(parseVersionTag('1.0.4-b12')).toEqual({ base: '1.0.4', build: 12 });
    expect(parseVersionTag('v1.0.5')).toEqual({ base: '1.0.5', build: null });
    expect(versionLabel('1.0.4-b12')).toBe('v1.0.4 · 빌드 12');
    expect(versionLabel('v1.0.6')).toBe('v1.0.6');
    expect(versionLabel('빌드 #12')).toBe('빌드 #12');
    const cur = (version: string, build: string) => ({ version, commit: '', build });
    expect(compareReleaseVersion('1.0.4-b12', cur('1.0.4', '12'))).toBe(0);
    expect(compareReleaseVersion('1.0.4-b13', cur('1.0.4', '12'))).toBe(1);
    expect(compareReleaseVersion('1.0.4-b12', cur('1.0.4', ''))).toBe(1);
    expect(compareReleaseVersion('1.0.5-b1', cur('1.0.4', '99'))).toBe(1);
    expect(compareReleaseVersion('1.0.4', cur('1.0.4', '12'))).toBe(-1);
  });

  it('compares versions and commits', () => {
    expect(compareVersions('1.0.10', '1.0.9')).toBe(1);
    expect(compareVersions('1.0.4', '1.0.4')).toBe(0);
    expect(compareVersions('1.0.3', '1.0.4')).toBe(-1);
    expect(compareVersions('v2', '1.9.9')).toBe(1);
    expect(sameCommit('abcdef1234567890', 'abcdef1')).toBe(true);
    expect(sameCommit('abcdef1234567890', '1234567')).toBe(false);
    expect(sameCommit('', 'abcdef1')).toBe(false);
  });

  it('formats GitHub dates in Korean time whatever the machine timezone is', () => {
    expect(kstDate('2026-12-25T07:30:00Z')).toBe('2026-12-25 16:30');
    expect(kstDate('2026-12-25T16:00:00Z')).toBe('2026-12-26 01:00');
    expect(kstDate('not a date')).toBe('');
  });
});

describe('checkForUpdate', () => {
  it('uses releases/latest first and compares the tag with this build version', async () => {
    const f = vi.fn(async (_url: string) =>
      json({
        tag_name: 'v1.0.6',
        html_url: 'https://github.com/tenhsy-max/grum-jarvis/releases/tag/v1.0.6',
        published_at: '2026-12-25T03:00:00Z',
        target_commitish: 'main',
      }),
    );
    const r = await checkForUpdate({ fetch: f as unknown as typeof fetch, env: { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: '' } });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe(RELEASE_URL);
    expect(r).toMatchObject({
      ok: true,
      available: true,
      current: { version: '1.0.4' },
      latest: { source: 'release', version: '1.0.6', commit: '', date: '2026-12-25T03:00:00Z' },
    });
    if (r.ok) expect(updateStatusText(r)).toContain('새 버전이 있어요: v1.0.6');
  });

  it('says up to date when the release is not newer', async () => {
    const f = vi.fn(async (_url: string) => json({ tag_name: 'v1.0.4', html_url: 'u', published_at: '2026-12-20T03:00:00Z' }));
    const r = await checkForUpdate({ fetch: f as unknown as typeof fetch, env: { VITE_APP_VERSION: '1.0.4' } });
    expect(r).toMatchObject({ ok: true, available: false });
    if (r.ok) expect(updateStatusText(r)).toContain('최신 버전이에요');
  });

  it('treats the installed build as up to date when the release tag has the same build number (v1.0.4-b12 vs 1.0.4 + build 12)', async () => {
    const f = vi.fn(async () =>
      json({
        tag_name: 'v1.0.4-b12',
        html_url: 'https://github.com/tenhsy-max/grum-jarvis/releases/tag/v1.0.4-b12',
        published_at: '2026-12-25T08:51:55Z',
        target_commitish: 'main',
        assets: [{ name: 'x.apk', browser_download_url: 'https://github.com/tenhsy-max/grum-jarvis/releases/download/v1.0.4-b12/x.apk' }],
      }),
    );
    const r = await checkForUpdate({
      fetch: f as unknown as typeof fetch,
      env: { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: 'abcdef1234567', VITE_APP_BUILD: '12' },
    });
    expect(r).toMatchObject({ ok: true, available: false, current: { version: '1.0.4', build: '12' }, latest: { source: 'release', version: '1.0.4-b12' } });
    if (r.ok) expect(updateStatusText(r)).toContain('지금 최신 버전이에요 (v1.0.4 · 빌드 12');
    expect(canInAppUpdate(r)).toBe(false);
  });

  it('offers the update when the release has a newer build number (v1.0.4-b13 vs 1.0.4 + build 12)', async () => {
    const f = vi.fn(async () => json({ tag_name: 'v1.0.4-b13', html_url: 'u', published_at: '2026-12-25T09:00:00Z', target_commitish: 'main' }));
    const r = await checkForUpdate({
      fetch: f as unknown as typeof fetch,
      env: { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: 'abcdef1234567', VITE_APP_BUILD: '12' },
    });
    expect(r).toMatchObject({ ok: true, available: true, latest: { source: 'release', version: '1.0.4-b13' } });
    if (r.ok) expect(updateStatusText(r)).toContain('새 버전이 있어요: v1.0.4 · 빌드 13');
  });

  it('offers the update for an old APK without build info (v1.0.4-b12 vs 1.0.4 + build empty)', async () => {
    const f = vi.fn(async () => json({ tag_name: 'v1.0.4-b12', html_url: 'u', published_at: '2026-12-25T08:51:55Z', target_commitish: 'main' }));
    const r = await checkForUpdate({
      fetch: f as unknown as typeof fetch,
      env: { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: '937688d1234567', VITE_APP_BUILD: '' },
    });
    expect(r).toMatchObject({ ok: true, available: true });
  });

  it('offers the update when the base version is newer even with an older build number (v1.0.5-b1 vs 1.0.4 + build 99)', async () => {
    const f = vi.fn(async () => json({ tag_name: 'v1.0.5-b1', html_url: 'u', published_at: '2026-12-25T09:00:00Z', target_commitish: 'main' }));
    const r = await checkForUpdate({
      fetch: f as unknown as typeof fetch,
      env: { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: 'abcdef1234567', VITE_APP_BUILD: '99' },
    });
    expect(r).toMatchObject({ ok: true, available: true });
  });

  it('uses target_commitish safely: the same commit is up to date, another commit with a newer build is an update', async () => {
    const sha = 'abcdef1234567890abcdef1234567890abcdef12';
    const rel = (tag: string, target: string) =>
      vi.fn(async () => json({ tag_name: tag, html_url: 'u', published_at: '2026-12-25T09:00:00Z', target_commitish: target }));
    const env = { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: sha.slice(0, 7), VITE_APP_BUILD: '12' };
    // 같은 커밋이면 최신 버전으로 판정
    expect(await checkForUpdate({ fetch: rel('v1.0.4-b13', sha) as unknown as typeof fetch, env })).toMatchObject({ ok: true, available: false });
    // 다른 커밋에서 만든 새 빌드면 업데이트
    expect(await checkForUpdate({ fetch: rel('v1.0.4-b13', 'fedcba9876543210fedcba9876543210fedcba98') as unknown as typeof fetch, env })).toMatchObject({ ok: true, available: true });
    // 빌드 번호 비교가 최우선: 빌드 번호가 같으면 커밋이 달라도 최신
    expect(await checkForUpdate({ fetch: rel('v1.0.4-b12', 'fedcba9876543210fedcba9876543210fedcba98') as unknown as typeof fetch, env })).toMatchObject({ ok: true, available: false });
    // target_commitish 가 브랜치 이름(main)이면 커밋 비교에 쓰지 않고 빌드 번호로만 판정
    expect(await checkForUpdate({ fetch: rel('v1.0.4-b12', 'main') as unknown as typeof fetch, env })).toMatchObject({ ok: true, available: false });
  });

  it('falls back to the latest successful android-apk.yml run when there is no release', async () => {
    const f = vi.fn(async (url: string) => {
      if (url === RELEASE_URL) return json({ message: 'Not Found' }, 404);
      expect(url).toBe(WORKFLOW_URL);
      return json({
        workflow_runs: [
          {
            run_number: 12,
            head_sha: 'fedcba9876543210fedcba9876543210fedcba98',
            updated_at: '2026-12-25T06:00:00Z',
            html_url: 'https://github.com/tenhsy-max/grum-jarvis/actions/runs/99',
          },
        ],
      });
    });
    const r = await checkForUpdate({
      fetch: f as unknown as typeof fetch,
      env: { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: 'abcdef1234567' },
    });
    expect(f).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({
      ok: true,
      available: true,
      latest: {
        source: 'workflow',
        version: '빌드 #12',
        commit: 'fedcba9876543210fedcba9876543210fedcba98',
        url: 'https://github.com/tenhsy-max/grum-jarvis/actions/runs/99',
      },
    });
  });

  it('does not call a build new when the latest run is this very commit', async () => {
    const sha = 'abcdef1234567890abcdef1234567890abcdef12';
    const f = vi.fn(async (url: string) =>
      url === RELEASE_URL
        ? json({}, 404)
        : json({ workflow_runs: [{ run_number: 7, head_sha: sha, updated_at: '2026-12-25T06:00:00Z', html_url: 'h' }] }),
    );
    const r = await checkForUpdate({ fetch: f as unknown as typeof fetch, env: { VITE_APP_COMMIT: sha.slice(0, 7) } });
    expect(r).toMatchObject({ ok: true, available: false });
  });

  it('only reports the latest build (unknown) when this app has no commit info', async () => {
    const f = vi.fn(async (url: string) =>
      url === RELEASE_URL
        ? json({}, 404)
        : json({ workflow_runs: [{ run_number: 7, head_sha: 'abcdef1234567', updated_at: '2026-12-25T06:00:00Z', html_url: 'h' }] }),
    );
    const r = await checkForUpdate({ fetch: f as unknown as typeof fetch, env: {} });
    expect(r).toMatchObject({ ok: true, available: false, unknown: true });
    if (r.ok) expect(updateStatusText(r)).toContain('빌드 정보가 없어');
  });

  it('explains rate limits, missing runs and network failures in Korean instead of throwing', async () => {
    const limited = vi.fn(async () => json({ message: 'rate limit' }, 403, { 'x-ratelimit-remaining': '0' }));
    expect(await checkForUpdate({ fetch: limited as unknown as typeof fetch })).toMatchObject({
      ok: false,
      message: expect.stringContaining('한도'),
    });

    const noRuns = vi.fn(async (url: string) => (url === RELEASE_URL ? json({}, 404) : json({ workflow_runs: [] })));
    expect(await checkForUpdate({ fetch: noRuns as unknown as typeof fetch })).toMatchObject({
      ok: false,
      message: expect.stringContaining('성공한 APK 빌드가 없어요'),
    });

    const server = vi.fn(async () => json({}, 502));
    expect(await checkForUpdate({ fetch: server as unknown as typeof fetch })).toMatchObject({
      ok: false,
      message: expect.stringContaining('HTTP 502'),
    });

    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await checkForUpdate({ fetch: offline as unknown as typeof fetch })).toMatchObject({
      ok: false,
      message: expect.stringContaining('인터넷에 연결할 수 없어'),
    });
  });

  it('points the download page at the public APK workflow', () => {
    expect(DOWNLOAD_PAGE).toBe('https://github.com/tenhsy-max/grum-jarvis/actions/workflows/android-apk.yml');
  });
});

describe('in-app update (v5 원탭 업데이트)', () => {
  const APK = 'https://github.com/tenhsy-max/grum-jarvis/releases/download/v1.0.6/grum-jarvis-1.0.6.apk';

  it('only allows public release .apk asset urls', () => {
    expect(isAllowedApkUrl(APK)).toBe(true);
    expect(isAllowedApkUrl(`  ${APK}  `)).toBe(true);
    expect(isAllowedApkUrl('https://github.com/tenhsy-max/grum-jarvis/releases/download/v1.0.6/Grum.Jarvis.APK')).toBe(true);
    // 다른 저장소·http·액션 페이지·다른 파일·경로 이동·쿼리
    expect(isAllowedApkUrl('https://github.com/someone-else/grum-jarvis/releases/download/v1/x.apk')).toBe(false);
    expect(isAllowedApkUrl(APK.replace('https://', 'http://'))).toBe(false);
    expect(isAllowedApkUrl('https://github.com/tenhsy-max/grum-jarvis/actions/runs/1')).toBe(false);
    expect(isAllowedApkUrl(APK.replace('.apk', '.zip'))).toBe(false);
    expect(isAllowedApkUrl('https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/../x.apk')).toBe(false);
    expect(isAllowedApkUrl('https://github.com/tenhsy-max/grum-jarvis/releases/download/v1/sub/x.apk')).toBe(false);
    expect(isAllowedApkUrl(`${APK}?token=1`)).toBe(false);
    expect(isAllowedApkUrl(undefined)).toBe(false);
    expect(isAllowedApkUrl('')).toBe(false);
  });

  it('finds the .apk asset in a release and marks it available for one-tap update', async () => {
    const f = vi.fn(async () =>
      json({
        tag_name: 'v1.0.6',
        html_url: 'https://github.com/tenhsy-max/grum-jarvis/releases/tag/v1.0.6',
        published_at: '2026-12-25T03:00:00Z',
        assets: [
          { name: 'notes.txt', browser_download_url: 'https://github.com/tenhsy-max/grum-jarvis/releases/download/v1.0.6/notes.txt' },
          { name: 'grum-jarvis-1.0.6.apk', browser_download_url: APK },
        ],
      }),
    );
    const r = await checkForUpdate({ fetch: f as unknown as typeof fetch, env: { VITE_APP_VERSION: '1.0.4', VITE_APP_COMMIT: '' } });
    expect(r).toMatchObject({ ok: true, available: true, latest: { source: 'release', version: '1.0.6', apkUrl: APK } });
    expect(canInAppUpdate(r)).toBe(true);
  });

  it('ignores disallowed or missing apk assets so the UI falls back to the download page', async () => {
    expect(findApkAsset({ assets: [{ browser_download_url: 'https://evil.example.com/x.apk' }] })).toBeUndefined();
    expect(findApkAsset({ assets: [] })).toBeUndefined();
    expect(findApkAsset(null)).toBeUndefined();
    const f = vi.fn(async () =>
      json({ tag_name: 'v1.0.6', html_url: 'u', published_at: '2026-12-25T03:00:00Z', assets: [{ name: 'x.zip', browser_download_url: 'https://github.com/tenhsy-max/grum-jarvis/releases/download/v1.0.6/x.zip' }] }),
    );
    const r = await checkForUpdate({ fetch: f as unknown as typeof fetch, env: { VITE_APP_VERSION: '1.0.4' } });
    expect(r.ok && r.latest.apkUrl).toBeUndefined();
    expect(canInAppUpdate(r)).toBe(false);
    // 워크플로(액션 페이지) 폴백에는 apkUrl 이 없다 → 브라우저 다운로드 안내
    expect(canInAppUpdate({ ok: true, available: true, current: { version: '1', commit: '', build: '' }, latest: { source: 'workflow', version: '빌드 #1', commit: 'a', date: '', url: DOWNLOAD_PAGE } })).toBe(false);
  });

  it('calls the native plugin with the url, file name and progress channel', async () => {
    const call = vi.fn(async () => ({ ok: true, bytes: 123456 }));
    let channel: { onmessage: ((m: unknown) => void) | null } | null = null;
    const progress: number[] = [];
    const r = await installApkUpdate(APK, {
      android: true,
      call,
      onProgress: (p) => progress.push(p.percent),
      makeChannel: () => (channel = { onmessage: null }),
    });
    expect(r).toEqual({ ok: true, bytes: 123456 });
    expect(call).toHaveBeenCalledTimes(1);
    const [cmd, args] = call.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(cmd).toBe('plugin:ultronupdate|downloadAndInstall');
    expect(args.url).toBe(APK);
    expect(args.fileName).toBe('grum-jarvis-1.0.6.apk');
    expect(args.onProgress).toBe(channel);
    channel!.onmessage?.({ downloaded: 50, total: 100, percent: 50 });
    channel!.onmessage?.({ downloaded: 100, total: 100, percent: 100 });
    channel!.onmessage?.({ nonsense: true });
    expect(progress).toEqual([50, 100]);
  });

  it('passes back the permission and error guidance in Korean without throwing', async () => {
    const needPerm = vi.fn(async () => ({ ok: false, needPermission: true, error: '알 수 없는 앱 설치 허용을 켜 주세요.' }));
    await expect(installApkUpdate(APK, { android: true, call: needPerm })).resolves.toEqual({
      ok: false,
      needPermission: true,
      message: '알 수 없는 앱 설치 허용을 켜 주세요.',
    });
    const failed = vi.fn(async () => ({ ok: false, error: '다운로드가 잠시 막혔어요(429).' }));
    await expect(installApkUpdate(APK, { android: true, call: failed })).resolves.toMatchObject({ ok: false, needPermission: false });
    const broken = vi.fn(async () => {
      throw new Error('no plugin');
    });
    await expect(installApkUpdate(APK, { android: true, call: broken })).resolves.toMatchObject({ ok: false, message: expect.stringContaining('다운로드 페이지') });
    // 허용되지 않은 주소·안드로이드 앱이 아니면 플러그인을 부르지 않는다
    const never = vi.fn(async () => ({ ok: true }));
    await expect(installApkUpdate('https://evil.example.com/x.apk', { android: true, call: never })).resolves.toMatchObject({ ok: false });
    await expect(installApkUpdate(APK, { android: false, call: never })).resolves.toMatchObject({ ok: false, message: expect.stringContaining('안드로이드') });
    expect(never).not.toHaveBeenCalled();
  });
});
