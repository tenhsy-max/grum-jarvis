import { describe, expect, it, vi } from 'vitest';
import {
  DOWNLOAD_PAGE,
  GRUM_APK_WORKFLOW,
  GRUM_REPO,
  checkForUpdate,
  compareVersions,
  currentBuild,
  currentVersionLabel,
  kstDate,
  sameCommit,
  updateStatusText,
} from './appUpdate';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const WORKFLOW_URL = `https://api.github.com/repos/${GRUM_REPO}/actions/workflows/${GRUM_APK_WORKFLOW}/runs?status=success&per_page=1`;
const RELEASE_URL = `https://api.github.com/repos/${GRUM_REPO}/releases/latest`;

describe('build info & helpers', () => {
  it('reads VITE_APP_VERSION / VITE_APP_COMMIT with safe defaults', () => {
    expect(currentBuild({ VITE_APP_VERSION: '1.2.3', VITE_APP_COMMIT: 'abc1234' })).toEqual({ version: '1.2.3', commit: 'abc1234' });
    expect(currentBuild({})).toEqual({ version: '1.0.4', commit: '' });
    expect(currentVersionLabel({ version: '1.0.4', commit: 'abcdef123456' })).toBe('v1.0.4 · abcdef1');
    expect(currentVersionLabel({ version: '1.0.4', commit: '' })).toBe('v1.0.4');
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
    if (r.ok) expect(updateStatusText(r)).toContain('새 버전이 있어요: 1.0.6');
  });

  it('says up to date when the release is not newer', async () => {
    const f = vi.fn(async (_url: string) => json({ tag_name: 'v1.0.4', html_url: 'u', published_at: '2026-12-20T03:00:00Z' }));
    const r = await checkForUpdate({ fetch: f as unknown as typeof fetch, env: { VITE_APP_VERSION: '1.0.4' } });
    expect(r).toMatchObject({ ok: true, available: false });
    if (r.ok) expect(updateStatusText(r)).toContain('지금 최신이에요');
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
