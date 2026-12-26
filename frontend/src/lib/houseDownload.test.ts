import { describe, expect, it, vi } from 'vitest';
import houseSource from './houseDownload.ts?raw';
import ultronPageSource from '../pages/UltronPage.tsx?raw';
import {
  buildHouseDownloadRequest,
  checkHouseUrl,
  HOUSE_ALLOWED_EXTENSIONS,
  HOUSE_DOWNLOAD_ACTION,
  HOUSE_MAX_BYTES,
  houseRemoteUrl,
  parseHouseDownloadIntent,
  requestHouseDownload,
} from './houseDownload';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const CFG = { base: 'https://si-character-server.seacat.workers.dev/v1', key: 'gk_secret_clover_key_123' };

describe('checkHouseUrl — https · 공개 호스트 · 문서 확장자만', () => {
  it('accepts https document and image URLs (with query strings and uppercase extensions)', () => {
    for (const url of [
      'https://example.com/doc/guide.pdf',
      'https://cdn.example.org/a/b/notes.md?version=2',
      'https://example.com/readme.txt',
      'https://example.com/data.json#top',
      'https://example.com/pic.PNG',
      'https://example.com/photo.jpeg',
      'https://example.com/img.webp',
      'https://raw.githubusercontent.com/owner/repo/main/README.md',
    ]) {
      const r = checkHouseUrl(url);
      expect(r.ok, url).toBe(true);
      if (r.ok) expect((HOUSE_ALLOWED_EXTENSIONS as readonly string[]).includes(r.ext)).toBe(true);
    }
    const pdf = checkHouseUrl('https://example.com/files/Guide.PDF');
    expect(pdf).toMatchObject({ ok: true, ext: 'pdf', fileName: 'Guide.PDF', host: 'example.com' });
  });

  it('rejects anything that is not https (http, file, javascript, data, ftp)', () => {
    for (const url of [
      'http://example.com/a.pdf',
      'file:///sdcard/a.pdf',
      'javascript:alert(1)',
      'data:text/plain;base64,aGVsbG8=',
      'ftp://example.com/a.pdf',
      '//example.com/a.pdf',
      'example.com/a.pdf',
      '',
      '   ',
      null,
      undefined,
    ]) {
      const r = checkHouseUrl(url);
      expect(r.ok, String(url)).toBe(false);
      if (!r.ok) expect(['empty', 'not_https', 'bad_url']).toContain(r.error);
    }
  });

  it('rejects localhost, private IPs, link-local, IPv6 local and single-label hosts', () => {
    for (const url of [
      'https://localhost/a.pdf',
      'https://foo.localhost/a.pdf',
      'https://127.0.0.1/a.pdf',
      'https://127.1.2.3/a.pdf',
      'https://10.0.0.5/a.pdf',
      'https://172.16.0.1/a.pdf',
      'https://172.31.255.255/a.pdf',
      'https://192.168.0.10/a.pdf',
      'https://169.254.169.254/latest/meta-data/a.txt',
      'https://0.0.0.0/a.pdf',
      'https://[::1]/a.pdf',
      'https://[fc00::1]/a.pdf',
      'https://[fd12:3456::1]/a.pdf',
      'https://[fe80::1]/a.pdf',
      'https://[::ffff:192.168.1.1]/a.pdf',
      'https://printer.local/a.pdf',
      'https://nas.internal/a.pdf',
      'https://intranet/a.pdf',
      'https://user:pass@example.com/a.pdf',
      'https://example.com/' + 'a'.repeat(2100) + '.pdf',
    ]) {
      const r = checkHouseUrl(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(['private_host', 'userinfo_blocked', 'bad_url'], url).toContain(r.error);
    }
    // public IP literals and 172.32+ are fine
    expect(checkHouseUrl('https://8.8.8.8/a.pdf').ok).toBe(true);
    expect(checkHouseUrl('https://172.32.0.1/a.pdf').ok).toBe(true);
  });

  it('allows only the document/media allowlist', () => {
    for (const url of [
      'https://example.com/app.exe',
      'https://example.com/page.html',
      'https://example.com/script.js',
      'https://example.com/archive.zip',
      'https://example.com/anim.svg',
      'https://example.com/no-extension',
      'https://example.com/',
      'https://example.com/pdf',
    ]) {
      const r = checkHouseUrl(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.error, url).toBe('bad_extension');
    }
  });

  it('caps the size metadata at 100MB', () => {
    expect(HOUSE_MAX_BYTES).toBe(100 * 1024 * 1024);
    expect(checkHouseUrl('https://example.com/a.pdf', HOUSE_MAX_BYTES).ok).toBe(true);
    const big = checkHouseUrl('https://example.com/a.pdf', HOUSE_MAX_BYTES + 1);
    expect(big).toMatchObject({ ok: false, error: 'too_large' });
    expect(checkHouseUrl('https://example.com/a.pdf', -1)).toMatchObject({ ok: false, error: 'bad_url' });
    expect(checkHouseUrl('https://example.com/a.pdf', Number.NaN).ok).toBe(true);
  });

  it('builds the safe download_knowledge job for clover /v1/house/remote', () => {
    const built = buildHouseDownloadRequest('https://example.com/doc/guide.pdf?x=1');
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.request).toEqual({
      action: HOUSE_DOWNLOAD_ACTION,
      args: { url: 'https://example.com/doc/guide.pdf?x=1', fileName: 'guide.pdf', maxBytes: 100 * 1024 * 1024 },
      waitMs: 1500,
      wait: true,
    });
    expect(HOUSE_DOWNLOAD_ACTION).toBe('download_knowledge');
    expect(buildHouseDownloadRequest('http://example.com/a.pdf')).toMatchObject({ ok: false, error: 'not_https' });
  });

  it('derives the clover house endpoint from the /v1 base', () => {
    expect(houseRemoteUrl('https://si-character-server.seacat.workers.dev/v1')).toBe('https://si-character-server.seacat.workers.dev/v1/house/remote');
    expect(houseRemoteUrl('https://si-character-server.seacat.workers.dev/v1/')).toBe('https://si-character-server.seacat.workers.dev/v1/house/remote');
    expect(houseRemoteUrl('https://si-character-server.seacat.workers.dev')).toBe('https://si-character-server.seacat.workers.dev/v1/house/remote');
    expect(houseRemoteUrl('')).toBe('');
  });
});

describe('requestHouseDownload — clover 구름집 원격 대기열', () => {
  it('posts the validated job with the Bearer key and reports the job id', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init! });
      return jsonRes({ ok: true, jobId: 42, pending: true, state: 'queued' });
    });
    const r = await requestHouseDownload(CFG, 'https://example.com/guide.pdf', { fetchImpl: f as never, waitMs: 1200 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.jobId).toBe(42);
      expect(r.pending).toBe(true);
      expect(r.message).toContain('42');
      expect(r.message).toContain('knowledge');
    }
    expect(calls[0].url).toBe('https://si-character-server.seacat.workers.dev/v1/house/remote');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${CFG.key}`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      action: 'download_knowledge',
      args: { url: 'https://example.com/guide.pdf', fileName: 'guide.pdf', maxBytes: 100 * 1024 * 1024 },
      waitMs: 1200,
      wait: true,
    });
  });

  it('never calls the network for an unsafe URL', async () => {
    const f = vi.fn();
    for (const url of ['http://example.com/a.pdf', 'https://192.168.0.5/a.pdf', 'https://example.com/a.exe', 'javascript:alert(1)']) {
      const r = await requestHouseDownload(CFG, url, { fetchImpl: f as never });
      expect(r.ok, url).toBe(false);
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('handles 404 / 401 / 400 action_not_allowed / 429 / 5xx / offline gracefully without crashing', async () => {
    const cases: Array<[number, unknown, string]> = [
      [404, { error: 'not_found' }, 'not_found'],
      [401, { error: 'unauthorized' }, 'unauthorized'],
      [403, {}, 'unauthorized'],
      [400, { ok: false, error: 'action_not_allowed' }, 'action_not_allowed'],
      [400, { ok: false, error: 'bad_url' }, 'bad_request'],
      [429, {}, 'rate_limited'],
      [503, {}, 'server_error'],
    ];
    for (const [status, body, error] of cases) {
      const f = vi.fn(async () => jsonRes(body, status));
      const r = await requestHouseDownload(CFG, 'https://example.com/a.pdf', { fetchImpl: f as never });
      expect(r.ok, String(status)).toBe(false);
      if (!r.ok) {
        expect(r.error, String(status)).toBe(error);
        expect(r.message.length).toBeGreaterThan(4);
        expect(r.message).not.toContain(CFG.key);
      }
    }
    const offline = vi.fn(async () => {
      throw new Error(`fetch failed Bearer ${CFG.key}`);
    });
    const o = await requestHouseDownload(CFG, 'https://example.com/a.pdf', { fetchImpl: offline as never });
    expect(o).toMatchObject({ ok: false, error: 'offline' });
    if (!o.ok) {
      expect(o.message).toContain('연결할 수 없어요');
      expect(o.message).not.toContain(CFG.key);
    }
    // the server refusing inside a 200 body is also handled
    const refused = vi.fn(async () => jsonRes({ ok: false, error: 'action_not_allowed' }));
    expect(await requestHouseDownload(CFG, 'https://example.com/a.pdf', { fetchImpl: refused as never })).toMatchObject({
      ok: false,
      error: 'action_not_allowed',
    });
    const badBody = vi.fn(async () => new Response('not json', { status: 500 }));
    expect(await requestHouseDownload(CFG, 'https://example.com/a.pdf', { fetchImpl: badBody as never })).toMatchObject({ ok: false, error: 'server_error' });
  });

  it('reports a missing clover connection without a network call', async () => {
    const f = vi.fn();
    expect(await requestHouseDownload({ base: '', key: '' }, 'https://example.com/a.pdf', { fetchImpl: f as never })).toMatchObject({
      ok: false,
      error: 'not_configured',
    });
    expect(await requestHouseDownload({ base: CFG.base, key: '' }, 'https://example.com/a.pdf', { fetchImpl: f as never })).toMatchObject({
      ok: false,
      error: 'not_configured',
    });
    expect(f).not.toHaveBeenCalled();
  });

  it('honours cancellation', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const f = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return jsonRes({ ok: true });
    });
    const r = await requestHouseDownload(CFG, 'https://example.com/a.pdf', { fetchImpl: f as never, signal: ctrl.signal });
    expect(r).toMatchObject({ ok: false, error: 'cancelled' });
  });
});

describe('parseHouseDownloadIntent — 말에서 구름집 지식 요청 읽기', () => {
  it('hears "구름집에 … 넣어 줘 <주소>"', () => {
    expect(parseHouseDownloadIntent('구름집에 넣어 줘 https://example.com/guide.pdf')).toEqual({ url: 'https://example.com/guide.pdf' });
    expect(parseHouseDownloadIntent('A42 지식에 추가해 https://example.com/notes.md')).toEqual({ url: 'https://example.com/notes.md' });
    expect(parseHouseDownloadIntent('구름집 knowledge 로 다운로드해 (https://example.com/a.txt).')).toEqual({ url: 'https://example.com/a.txt' });
    expect(parseHouseDownloadIntent('구름집에 http://example.com/a.pdf 넣어 줘')).toEqual({ url: 'http://example.com/a.pdf' });
  });

  it('ignores URLs that were not meant for the grum house', () => {
    for (const s of [
      'https://example.com/guide.pdf',
      '오늘 날씨 어때',
      'https://example.com 영화 예매해 줘',
      'NND에 https://example.com/a.pdf 올려 줘',
      '',
    ]) {
      expect(parseHouseDownloadIntent(s), s).toBeNull();
    }
  });
});

describe('old Android WebView (Galaxy A42 5G) safety', () => {
  it('never uses AbortSignal.any — anySignal() only', () => {
    expect(houseSource).not.toContain('AbortSignal.any');
    expect(houseSource).toContain('anySignal');
  });

  it('is wired into Jarvis voice/text commands using the clover connection', () => {
    expect(ultronPageSource).toContain("from '../lib/houseDownload'");
    expect(ultronPageSource).toContain('parseHouseDownloadIntent(text)');
    expect(ultronPageSource).toContain('requestHouseDownload(cfg, houseHit.url');
    expect(ultronPageSource).toContain('isCloverBase(l0.cloudBase');
  });
});
