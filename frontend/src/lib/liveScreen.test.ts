import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

import { CLOVER_BASE, CLOVER_MODEL } from './brain';
import { liveCloverFromLink, syncLiveClover } from './liveScreen';

const KEY = `gk_${'a'.repeat(40)}`;

beforeEach(() => {
  invokeMock.mockReset();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Galaxy Z Fold)' });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('liveCloverFromLink (오브 실시간 풀이에 넘길 구름 연결)', () => {
  it('takes the clover base, key and model from the saved link', () => {
    expect(liveCloverFromLink({ cloudBase: `${CLOVER_BASE}/`, cloudKey: ` ${KEY} `, cloudModel: '' })).toEqual({
      url: CLOVER_BASE,
      key: KEY,
      model: CLOVER_MODEL,
    });
    expect(liveCloverFromLink({ cloudBase: CLOVER_BASE, cloudKey: KEY, cloudModel: 'grum-v2' })?.model).toBe('grum-v2');
  });

  it('accepts a gk_ key on another https base (custom clover worker)', () => {
    expect(liveCloverFromLink({ cloudBase: 'https://my-clover.example.workers.dev/v1', cloudKey: KEY, cloudModel: 'grum' })).toEqual({
      url: 'https://my-clover.example.workers.dev/v1',
      key: KEY,
      model: 'grum',
    });
  });

  it('returns null when the link is not a clover connection or has no key', () => {
    expect(liveCloverFromLink({ cloudBase: 'https://openrouter.ai/api/v1', cloudKey: `sk-or-v1-${'b'.repeat(30)}`, cloudModel: 'x' })).toBeNull();
    expect(liveCloverFromLink({ cloudBase: CLOVER_BASE, cloudKey: '', cloudModel: 'grum' })).toBeNull();
    expect(liveCloverFromLink({ cloudBase: 'http://insecure.example.com/v1', cloudKey: KEY, cloudModel: 'grum' })).toBeNull();
    expect(liveCloverFromLink(null)).toBeNull();
    expect(liveCloverFromLink(undefined)).toBeNull();
  });
});

describe('syncLiveClover (plugin:ultronscreen|cloverSync)', () => {
  it('sends url, key and model to Kotlin and reports whether the native key is ready', async () => {
    invokeMock.mockResolvedValue({ ok: true, hasKey: true, base: CLOVER_BASE, model: 'grum' });
    const ok = await syncLiveClover({ cloudBase: CLOVER_BASE, cloudKey: KEY, cloudModel: 'grum' });
    expect(ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('plugin:ultronscreen|cloverSync', { url: CLOVER_BASE, key: KEY, model: 'grum' });
  });

  it('clears the native clover config (empty values) when no clover connection is saved', async () => {
    invokeMock.mockResolvedValue({ ok: false, hasKey: false, base: '', model: 'grum' });
    const ok = await syncLiveClover({ cloudBase: 'https://openrouter.ai/api/v1', cloudKey: 'sk-or-v1-xyz', cloudModel: 'x' });
    expect(ok).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('plugin:ultronscreen|cloverSync', { url: '', key: '', model: '' });
  });

  it('never throws when the plugin is missing or the bridge fails', async () => {
    invokeMock.mockRejectedValue(new Error('plugin not found'));
    await expect(syncLiveClover({ cloudBase: CLOVER_BASE, cloudKey: KEY, cloudModel: 'grum' })).resolves.toBe(false);
  });

  it('does nothing outside the Android app', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
    await expect(syncLiveClover({ cloudBase: CLOVER_BASE, cloudKey: KEY, cloudModel: 'grum' })).resolves.toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
