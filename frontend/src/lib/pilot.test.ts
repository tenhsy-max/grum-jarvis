import { expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ calls: [] as [string, unknown][], fail: false }));
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {},
  invoke: async (c: string, a: unknown) => {
    native.calls.push([c, a]);
    if (native.fail) throw { message: 'off' }; // as Android's plugins do
    return { said: 'Alarm set.' };
  },
}));

import { loadLink } from './phone';
import { CLOVER_BASE } from './brain';
import { fly, pilotReady, pilotRoutes } from './pilot';

const NV = `nvapi-${'a'.repeat(40)}`;
const link = { ...loadLink(), nvidia: NV, gemmaFirst: true };

it('hands the request and only cloud AIs to the phone', async () => {
  expect(pilotRoutes(link, {}).every((r) => r.url.startsWith('https://') && r.key === NV)).toBe(true);
  expect(pilotRoutes(link, {}).length).toBeGreaterThan(0);
  // A model that can find its way around a phone, not the light one that taps at random.
  expect(JSON.parse(pilotRoutes(link, {})[0].body).model).toBe('nvidia/nemotron-3.5-super-vl-120b-a12b');
  expect(await fly('set an alarm', link, new AbortController().signal)).toBe('Alarm set.');
  expect(native.calls[0]).toMatchObject(['plugin:ultronpilot|fly', { request: 'set an alarm' }]);
});

it('says what is missing, in Korean', async () => {
  native.calls.length = 0;
  expect(await fly('x', { ...link, nvidia: '' }, new AbortController().signal)).toContain('AI 키');
  expect(native.calls).toEqual([]);
  native.fail = true;
  expect(await fly('x', link, new AbortController().signal)).toContain('꺼져 있어요');
});

it('does not hand the 구름(clover) chat bridge to Pilot, and says why in Korean', async () => {
  native.calls.length = 0;
  native.fail = false;
  const clover = { ...loadLink(), nvidia: '', cloudBase: CLOVER_BASE, cloudKey: `gk_${'b'.repeat(40)}` };
  expect(pilotRoutes(clover, {})).toEqual([]);
  expect(pilotReady(clover, {}).why).toContain('구름(clover)');
  expect(await fly('x', clover, new AbortController().signal)).toContain('설정 → 내 AI 키');
  expect(native.calls).toEqual([]);
});
