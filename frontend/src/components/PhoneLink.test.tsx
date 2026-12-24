import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage = (_: unknown) => {};
  },
  invoke: async () => ({ state: 'none', done: 0, lowMemory: false }),
}));
vi.mock('./PhoneVision', () => ({ CAM_CSS: '', openCam: vi.fn() }));

import { CLOVER_BASE, CLOVER_MODEL } from '../lib/brain';
import { loadLink } from '../lib/phone';
import { PhoneLinkSettings, validateManualLink } from './PhoneLink';
import { PhoneSetup } from './PhoneSetup';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => kept.set(k, v),
    removeItem: (k: string) => kept.delete(k),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('Phone security UI', () => {
  it('rejects insecure or non-tailnet manually typed PC addresses like QR scanning does', () => {
    expect(validateManualLink('http://my-pc.tail1.ts.net', 'pair-key-1234')).toEqual({
      error: 'PC에 보이는 https://…ts.net 주소를 입력하세요.',
    });
    expect(validateManualLink('https://evil.example.com', 'pair-key-1234')).toEqual({
      error: 'PC에 보이는 https://…ts.net 주소를 입력하세요.',
    });
    expect(validateManualLink('https://my-pc.tail1.ts.net/', '  ')).toEqual({
      error: 'PC에 보이는 연결 키를 입력하세요.',
    });
    expect(validateManualLink('HTTPS://MY-PC.TAIL1.TS.NET/', ' pair-key-1234 ')).toEqual({
      address: 'https://my-pc.tail1.ts.net',
      key: 'pair-key-1234',
    });
  });

  it('only shows copied-PC-keys hint when actual keys (not just paid_available) are stored', () => {
    const base = { ...loadLink(), nvidia: 'nvapi-' + 'a'.repeat(40) };
    localStorage.setItem('ultron.phone.pckeys', JSON.stringify({ paid_available: ['claude'] }));
    const withoutCopied = renderToStaticMarkup(
      <PhoneLinkSettings link={base} linked={false} onChange={vi.fn()} onSave={vi.fn()} onScan={vi.fn()} onSetup={vi.fn()} onForget={vi.fn()} />,
    );
    expect(withoutCopied).toContain('PC 없이: NVIDIA.');
    expect(withoutCopied).not.toContain('PC에서 복사한 키');

    localStorage.setItem('ultron.phone.pckeys', JSON.stringify({ nvidia: 'pc-nv', paid_available: ['claude'] }));
    const withCopied = renderToStaticMarkup(
      <PhoneLinkSettings link={base} linked={false} onChange={vi.fn()} onSave={vi.fn()} onScan={vi.fn()} onSetup={vi.fn()} onForget={vi.fn()} />,
    );
    expect(withCopied).toContain('PC에서 복사한 키');
  });

  it('offers uncopied PC paid providers as Key on your PC, off without copying their secret yet', () => {
    localStorage.setItem('ultron.phone.pckeys', JSON.stringify({ paid_available: ['claude'] }));
    const html = renderToStaticMarkup(
      <PhoneSetup link={loadLink()} step="key" onStep={vi.fn()} onSave={vi.fn()} onScan={vi.fn()} onClose={vi.fn()} />,
    );
    expect(html).toContain('PC에 있는 키, 꺼짐');
    expect(html).not.toContain('PC에서 온 키');
  });

  it('has the 구름(clover) preset in the advanced section, with the worker address and model grum and an empty key field', () => {
    const html = renderToStaticMarkup(
      <PhoneLinkSettings link={{ ...loadLink(), cloudBase: CLOVER_BASE, cloudModel: CLOVER_MODEL, cloudKey: '' }} linked={false} onChange={vi.fn()} onSave={vi.fn()} onScan={vi.fn()} onSetup={vi.fn()} onForget={vi.fn()} />,
    );
    expect(html).toContain('구름(clover)·다른 AI 연결 (고급)');
    expect(html).toContain('구름(clover) 프리셋 맞추기');
    expect(html).toContain('API 키 (구름 열쇠 · 직접 입력)');
    expect(html).toContain('구름 서버는 무료예요');
    // no key is baked into the page: the password field starts empty
    expect(html).toMatch(/type="password"[^>]*value=""/);
  });
});
