import { expect, it, vi } from 'vitest';
import { checkWorker, clockLabel, workerBase } from './grumWorker';

it('accepts only http(s) addresses', () => {
  expect(workerBase(' http://192.168.0.10:8787/ ')).toBe('http://192.168.0.10:8787');
  expect(workerBase('https://laptop.tail1234.ts.net:8787')).toBe('https://laptop.tail1234.ts.net:8787');
  expect(workerBase('javascript:alert(1)')).toBe('');
  expect(workerBase('laptop:8787')).toBe('');
  expect(workerBase('')).toBe('');
});

it('reports 연결 when /health answers', async () => {
  const f = vi.fn(async (url: string) => new Response('ok', { status: url.endsWith('/health') ? 200 : 404 }));
  const r = await checkWorker('http://192.168.0.10:8787', f as unknown as typeof fetch);
  expect(r).toEqual({ ok: true, detail: '연결됨 (HTTP 200)' });
  expect(f).toHaveBeenCalledTimes(1);
});

it('falls back to the bare address, and reports 미연결 on a network error', async () => {
  const f = vi.fn(async (url: string) => {
    if (url.endsWith('/health')) throw new TypeError('failed');
    return new Response('hi', { status: 200 });
  });
  expect((await checkWorker('http://pc:8000', f as unknown as typeof fetch)).ok).toBe(true);

  const dead = vi.fn(async () => {
    throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
  });
  const r = await checkWorker('http://pc:8000', dead as unknown as typeof fetch, 3000);
  expect(r.ok).toBe(false);
  expect(r.detail).toContain('3초');
});

it('rejects a bad address without calling the network', async () => {
  const f = vi.fn();
  expect((await checkWorker('not a url', f as unknown as typeof fetch)).ok).toBe(false);
  expect(f).not.toHaveBeenCalled();
});

it('formats the last check time', () => {
  expect(clockLabel(0)).toBe('');
  expect(clockLabel(new Date(2026, 11, 25, 9, 5, 7).getTime())).toMatch(/09:05:07|9:05:07/);
});
