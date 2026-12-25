import { expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ calls: [] as [string, unknown][], fail: false, said: 'Alarm set.' }));
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {},
  invoke: async (c: string, a: unknown) => {
    native.calls.push([c, a]);
    if (native.fail) throw { message: 'off' }; // as Android's plugins do
    return { said: native.said };
  },
}));

import { loadLink } from './phone';
import { CLOVER_BASE } from './brain';
import { CLOVER_PILOT_HOST, fly, pilotReady, pilotRoutes } from './pilot';

const NV = `nvapi-${'a'.repeat(40)}`;
const link = { ...loadLink(), nvidia: NV, gemmaFirst: true };

it('hands the request and only cloud AIs to the phone', async () => {
  native.said = 'Alarm set.';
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
  native.fail = false;
});

it('lets the 구름(clover) key drive Pilot in Pilot mode', async () => {
  native.calls.length = 0;
  native.said = 'click "설정"';
  const clover = { ...loadLink(), nvidia: '', cloudBase: CLOVER_BASE, cloudKey: `gk_${'b'.repeat(40)}` };
  const ways = pilotRoutes(clover, {});
  expect(ways).toHaveLength(1);
  expect(new URL(ways[0].url).host).toBe(CLOVER_PILOT_HOST);
  expect(ways[0].mode).toBe('pilot');
  expect(ways[0].key).toBe(`gk_${'b'.repeat(40)}`);
  expect(pilotReady(clover, {})).toEqual({ ok: true, why: '' });
  expect(await fly('설정 열어', clover, new AbortController().signal)).toBe('click "설정"');
  expect(native.calls[0]).toMatchObject(['plugin:ultronpilot|fly', { request: '설정 열어' }]);
  const sent = (native.calls[0][1] as { routes: { mode?: string; url: string }[] }).routes;
  expect(sent[0].mode).toBe('pilot');
  expect(sent[0].url).toBe(`${CLOVER_BASE}/chat/completions`);
});

it('explains kindly when the clover server is not answering in Pilot steps yet', async () => {
  const clover = { ...loadLink(), nvidia: '', cloudBase: CLOVER_BASE, cloudKey: `gk_${'c'.repeat(40)}` };
  native.said = '다음에 무엇을 할지 알아내지 못해서 멈췄어요.';
  native.calls.length = 0;
  const said = await fly('설정 열어', clover, new AbortController().signal);
  expect(said).toContain('파일럿 명령 형식');
  expect(said).toContain('내 AI 키');
});

it('needs a key at all, and says so in Korean', () => {
  const none = { ...loadLink(), nvidia: '', openrouter: '', google: '', cloudKey: '' };
  expect(pilotReady(none, {})).toEqual({ ok: false, why: expect.stringContaining('AI 키') });
  expect(pilotRoutes(none, {})).toEqual([]);
});
