import { beforeEach, describe, expect, it, vi } from 'vitest';
import nndSource from './nndBridge.ts?raw';
import ultronPageSource from '../pages/UltronPage.tsx?raw';
import {
  clearNndLastPost,
  getLastNndPost,
  isNndConfirmNo,
  isNndConfirmYes,
  loadNndConfig,
  maskToken,
  needsNndConfirm,
  nndChannels,
  nndConfirmPrompt,
  nndLatestRoot,
  nndPostedReply,
  nndRiskReasons,
  normalizeNndBase,
  parseNndCommand,
  postNndPlan,
  prepareNndPlan,
  redactNnd,
  resetNndDuplicates,
  resolveNndChannel,
  saveNndConfig,
  NND_EMPTY_CONFIG,
  NND_STORAGE_KEY,
  type NndConfig,
  type NndPlan,
} from './nndBridge';

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

const TOKEN = 'nnd_super_secret_token_1234567890abcdef';
const CFG: NndConfig = { baseUrl: 'https://nnd.seacat.workers.dev', token: TOKEN, defaultChannel: '잔여세상' };

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const CHANNELS = [
  { id: 'ch-00', slug: 'all', name: '전체 단톡방', type: 'channel' },
  { id: 'ch-yeye', slug: 'janyeoseang', name: '잔여세상', type: 'channel' },
  { id: 'ch-grum', slug: 'grum', name: '구름 작업실', type: 'channel' },
  { id: 'ch-yeye2', slug: 'janyeoseang-2', name: '잔여세상 시즌2', type: 'channel' },
];

beforeEach(() => {
  resetNndDuplicates();
});

describe('NND 설정 — 이 기기에만 저장, 토큰은 어디에도 드러내지 않기', () => {
  it('normalizes bases: https only (localhost http for dev)', () => {
    expect(normalizeNndBase('https://nnd.example.workers.dev/')).toBe('https://nnd.example.workers.dev');
    expect(normalizeNndBase(' https://nnd.example.workers.dev/api/ ')).toBe('https://nnd.example.workers.dev/api');
    expect(normalizeNndBase('http://localhost:4700')).toBe('http://localhost:4700');
    expect(normalizeNndBase('http://127.0.0.1:4700/')).toBe('http://127.0.0.1:4700');
    expect(normalizeNndBase('http://nnd.example.workers.dev')).toBeNull();
    expect(normalizeNndBase('https://user:pass@nnd.example.workers.dev')).toBeNull();
    expect(normalizeNndBase('javascript:alert(1)')).toBeNull();
    expect(normalizeNndBase('')).toBeNull();
    expect(normalizeNndBase(null)).toBeNull();
  });

  it('saves and loads locally, and clears when empty', () => {
    const st = memStorage();
    expect(loadNndConfig(st)).toEqual(NND_EMPTY_CONFIG);
    const saved = saveNndConfig({ baseUrl: 'https://nnd.example.workers.dev/', token: ` ${TOKEN} `, defaultChannel: '#잔여세상' }, st);
    expect(saved).toEqual({ ok: true, config: { baseUrl: 'https://nnd.example.workers.dev', token: TOKEN, defaultChannel: '잔여세상' } });
    expect(JSON.parse(st.getItem(NND_STORAGE_KEY)!).token).toBe(TOKEN);
    expect(loadNndConfig(st)).toEqual({ baseUrl: 'https://nnd.example.workers.dev', token: TOKEN, defaultChannel: '잔여세상' });
    expect(saveNndConfig({ baseUrl: '', token: '', defaultChannel: '' }, st)).toEqual({ ok: true, config: NND_EMPTY_CONFIG });
    expect(st.getItem(NND_STORAGE_KEY)).toBeNull();
  });

  it('rejects a bad base without leaking the token in the error', () => {
    const st = memStorage();
    const r = saveNndConfig({ baseUrl: 'http://nnd.example.com', token: TOKEN, defaultChannel: 'x' }, st);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('bad_base');
      expect(r.message).not.toContain(TOKEN);
      expect(r.message).not.toContain('super_secret');
    }
    expect(st.getItem(NND_STORAGE_KEY)).toBeNull();
  });

  it('masks tokens without showing a single character, and redacts them from text', () => {
    expect(maskToken(TOKEN)).toBe('••••••••');
    expect(maskToken(TOKEN)).not.toContain('nnd');
    expect(maskToken('')).toBe('');
    expect(maskToken(null)).toBe('');
    const out = redactNnd(`Authorization: Bearer ${TOKEN} failed for ${TOKEN}`, TOKEN);
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain('super_secret');
    expect(out).toContain('Bearer •••');
    expect(redactNnd('token nnd_abcdefghijklmnop')).not.toContain('abcdefghijklmnop');
  });
});

describe('parseNndCommand — 말에서 NND 명령 읽기', () => {
  it('reads a report to NND and to a named channel', () => {
    expect(parseNndCommand('NND에 잔여세상 1-06 작업 끝났다고 올려 줘')).toEqual({ kind: 'post', body: '잔여세상 1-06 작업 끝났다고' });
    expect(parseNndCommand('NND에 오늘 점검 끝 보고해')).toEqual({ kind: 'post', body: '오늘 점검 끝' });
    expect(parseNndCommand('NND에: 서버 배포 완료')).toEqual({ kind: 'post', body: '서버 배포 완료' });
    expect(parseNndCommand('잔여세상 채널에 1화 마무리라고 보고해')).toEqual({ kind: 'post', channel: '잔여세상', body: '1화 마무리' });
    expect(parseNndCommand('NND에 잔여세상 채널에 1-07 끝났다고 올려 줘')).toEqual({ kind: 'post', channel: '잔여세상', body: '1-07 끝났다고' });
    expect(parseNndCommand('구름아, NND에 잔여세상 1화 컷 완료라고 남겨 줘')).toEqual({ kind: 'post', body: '잔여세상 1화 컷 완료' });
    expect(parseNndCommand('「잔여세상」 채널에 2컷 완료 공유해 줘')).toEqual({ kind: 'post', channel: '잔여세상', body: '2컷 완료' });
  });

  it('reads a thread reply — with an explicit body or the last answer', () => {
    expect(parseNndCommand('방금 댓글 달아 줘', '잔여세상 1-06 장면 12컷 작업을 마쳤습니다.')).toEqual({
      kind: 'reply',
      body: '잔여세상 1-06 장면 12컷 작업을 마쳤습니다.',
    });
    expect(parseNndCommand('NND에 방금 글에 댓글 달아 줘: 확인했습니다')).toEqual({ kind: 'reply', body: '확인했습니다' });
    expect(parseNndCommand('NND에 댓글 달아 줘 — 검토 시작합니다')).toEqual({ kind: 'reply', body: '검토 시작합니다' });
    expect(parseNndCommand('잔여세상 채널에 방금 댓글 달아 줘', '좋아요')).toEqual({ kind: 'reply', channel: '잔여세상', body: '좋아요' });
    // no last reply and no body: still recognised so the app can ask for the text
    expect(parseNndCommand('방금 댓글 달아 줘')).toEqual({ kind: 'reply', body: '' });
  });

  it('ignores ordinary talk and other tools', () => {
    for (const s of ['오늘 날씨 어때', '유튜브 켜줘', 'NND', '다이브 유튜브 켜줘', '구름집에 https://example.com/a.pdf 넣어 줘', '이거 봐 줘', '']) {
      expect(parseNndCommand(s), s).toBeNull();
    }
  });
});

describe('확인 관문 — 조용히 올리지 않기', () => {
  it('always asks for confirmation unless the plan is confirmed', () => {
    expect(needsNndConfirm({ confirmed: false })).toBe(true);
    expect(needsNndConfirm({})).toBe(true);
    expect(needsNndConfirm(null)).toBe(true);
    expect(needsNndConfirm({ confirmed: true })).toBe(false);
    expect(isNndConfirmYes('네')).toBe(true);
    expect(isNndConfirmYes('올려 줘')).toBe(true);
    expect(isNndConfirmYes('yes')).toBe(true);
    expect(isNndConfirmNo('아니')).toBe(true);
    expect(isNndConfirmNo('취소')).toBe(true);
    expect(isNndConfirmNo('하지 마')).toBe(true);
    expect(isNndConfirmYes('취소')).toBe(false);
    expect(isNndConfirmNo('네')).toBe(false);
  });

  it('flags sensitive / overly long / guessed targets and writes an "이렇게 올릴까요?" prompt', () => {
    expect(nndRiskReasons('잔여세상 1-06 끝났습니다.')).toEqual(['external_post']);
    expect(nndRiskReasons('계좌번호는 123-456 입니다')).toContain('sensitive');
    expect(nndRiskReasons('비밀번호 abc123')).toContain('sensitive');
    expect(nndRiskReasons('x')).toContain('short');
    expect(nndRiskReasons('가'.repeat(301))).toContain('long');
    expect(nndRiskReasons('보고', { channelGuessed: true })).toContain('channel_guessed');
    expect(nndRiskReasons('보고', { targetGuessed: true })).toContain('thread_target_guess');

    const p = nndConfirmPrompt({ kind: 'post', channelName: '잔여세상', body: '1-06 완료', risks: ['external_post'] });
    expect(p).toContain('이렇게 올릴까요?');
    expect(p).toContain('#잔여세상');
    expect(p).toContain('1-06 완료');
    expect(p).toContain('"네"');
    expect(nndConfirmPrompt({ kind: 'reply', channelName: '잔여세상', body: '확인', risks: ['external_post'] })).toContain('댓글로');
    expect(nndConfirmPrompt({ kind: 'post', channelName: '잔여세상', body: '비밀번호', risks: ['external_post', 'sensitive'] })).toContain('⚠️');
    expect(nndConfirmPrompt({ kind: 'post', channelName: '잔여세상', body: 'x', risks: ['external_post', 'channel_guessed'] })).toContain('채널 이름을 비슷한 것으로');
  });
});

describe('NND API — 채널·메시지·댓글', () => {
  it('lists channels with the Bearer token and never with AbortSignal.any', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://nnd.seacat.workers.dev/api/slack/channels');
      expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
      return jsonRes({ ok: true, channels: CHANNELS });
    });
    const r = await nndChannels(CFG, { fetchImpl: f });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.channels.map((c) => c.name)).toEqual(['전체 단톡방', '잔여세상', '구름 작업실', '잔여세상 시즌2']);
  });

  it('resolves channels: exact, unique fuzzy (guessed), ambiguous and missing', async () => {
    const f = vi.fn(async () => jsonRes({ ok: true, channels: CHANNELS }));
    const exact = await resolveNndChannel(CFG, '잔여세상', { fetchImpl: f });
    expect(exact).toMatchObject({ ok: true, guessed: false, channel: { id: 'ch-yeye' } });
    const bySlug = await resolveNndChannel(CFG, '#janyeoseang', { fetchImpl: f });
    expect(bySlug).toMatchObject({ ok: true, channel: { id: 'ch-yeye' } });
    const fuzzy = await resolveNndChannel(CFG, '작업실', { fetchImpl: f });
    expect(fuzzy).toMatchObject({ ok: true, guessed: true, channel: { id: 'ch-grum' } });
    const amb = await resolveNndChannel(CFG, '잔여', { fetchImpl: f });
    expect(amb).toMatchObject({ ok: false, error: 'ambiguous_channel' });
    if (!amb.ok) expect(amb.message).toContain('잔여세상 시즌2');
    const none = await resolveNndChannel(CFG, '없는채널', { fetchImpl: f });
    expect(none).toMatchObject({ ok: false, error: 'channel_not_found' });
  });

  it('prepares a post plan from the default channel, and asks for a channel when none is set', async () => {
    const f = vi.fn(async () => jsonRes({ ok: true, channels: CHANNELS }));
    const st = memStorage();
    const p = await prepareNndPlan(CFG, { kind: 'post', body: '1-06 완료' }, { fetchImpl: f, storage: st });
    expect(p).toMatchObject({ ok: true, plan: { kind: 'post', channelId: 'ch-yeye', channelName: '잔여세상', body: '1-06 완료', channelGuessed: false } });
    if (p.ok) {
      expect(p.plan.clientKey).toMatch(/^jarvis-/);
      expect(p.plan.risks).toEqual(['external_post']);
      expect(needsNndConfirm(p.plan)).toBe(true);
    }
    const noCh = await prepareNndPlan({ ...CFG, defaultChannel: '' }, { kind: 'post', body: '보고' }, { fetchImpl: f, storage: st });
    expect(noCh).toMatchObject({ ok: false, error: 'no_channel' });
    const empty = await prepareNndPlan(CFG, { kind: 'post', body: '   ' }, { fetchImpl: f, storage: st });
    expect(empty).toMatchObject({ ok: false, error: 'empty_body' });
  });

  it('prepares a reply plan: replying to the message just posted, or the latest thread root', async () => {
    const st = memStorage();
    const postFetch = vi.fn(async (url: string) =>
      url.includes('/api/slack/channels') ? jsonRes({ ok: true, channels: CHANNELS }) : jsonRes({ ok: true, message: { id: 'm-jarvis-1', channel_id: 'ch-yeye' } }, 201),
    );
    const p1 = await prepareNndPlan(CFG, { kind: 'post', body: '1-06 완료' }, { fetchImpl: postFetch, storage: st });
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    const posted = await postNndPlan(CFG, p1.plan, { fetchImpl: postFetch, storage: st, now: () => 1000 });
    expect(posted).toMatchObject({ ok: true, messageId: 'm-jarvis-1', kind: 'post' });
    expect(getLastNndPost(st)).toEqual({ channelId: 'ch-yeye', channelName: '잔여세상', messageId: 'm-jarvis-1' });

    // "방금 댓글 달아 줘" → replies to the message just posted (no network needed to guess the target)
    const replyFetch = vi.fn(async () => jsonRes({ ok: true, channels: CHANNELS }));
    const p2 = await prepareNndPlan(CFG, { kind: 'reply', body: '확인했습니다' }, { fetchImpl: replyFetch, storage: st });
    expect(p2).toMatchObject({ ok: true, plan: { kind: 'reply', channelId: 'ch-yeye', threadRootId: 'm-jarvis-1', threadTargetGuessed: false } });
    expect(replyFetch).not.toHaveBeenCalled(); // last post already tells us the channel + root

    // no last post → latest root of the channel is fetched and flagged as guessed
    clearNndLastPost(st);
    const f = vi.fn(async (url: string) => {
      if (url.includes('/api/slack/channels')) return jsonRes({ ok: true, channels: CHANNELS });
      if (url.includes('/api/slack/messages')) {
        return jsonRes({
          ok: true,
            messages: [
            { id: 'm-1', channel_id: 'ch-yeye', thread_root_id: null },
            { id: 'm-2', channel_id: 'ch-yeye', thread_root_id: 'm-1' },
            { id: 'm-3', channel_id: 'ch-yeye', thread_root_id: null },
          ],
        });
      }
      return jsonRes({}, 404);
    });
    const p3 = await prepareNndPlan(CFG, { kind: 'reply', body: '검토 시작' }, { fetchImpl: f, storage: st });
    expect(p3).toMatchObject({ ok: true, plan: { threadRootId: 'm-3', threadTargetGuessed: true } });
    if (p3.ok) {
      expect(p3.plan.risks).toContain('thread_target_guess');
      expect(nndConfirmPrompt(p3.plan)).toContain('최근 글에 답글');
    }

    const latest = await nndLatestRoot(CFG, 'ch-yeye', { fetchImpl: f });
    expect(latest).toEqual({ ok: true, messageId: 'm-3' });
  });

  it('posts to /api/slack/messages with channel, body, client_key (and thread_root_id for replies)', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init! });
      return jsonRes({ ok: true, message: { id: 'm-9', channel_id: 'ch-yeye' } }, 201);
    });
    const st = memStorage();
    const plan: NndPlan = {
      kind: 'post',
      channelId: 'ch-yeye',
      channelName: '잔여세상',
      body: '1-06 완료',
      channelGuessed: false,
      risks: ['external_post'],
      clientKey: 'jarvis-fixed-key',
    };
    const r = await postNndPlan(CFG, plan, { fetchImpl: f, storage: st, now: () => 5000 });
    expect(r).toEqual({ ok: true, messageId: 'm-9', channelName: '잔여세상', kind: 'post', repeated: false });
    expect(calls[0].url).toBe('https://nnd.seacat.workers.dev/api/slack/messages');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ channel_id: 'ch-yeye', body: '1-06 완료', client_key: 'jarvis-fixed-key' });
    expect(nndPostedReply(r as Extract<typeof r, { ok: true }>)).toContain('#잔여세상 채널에 올렸어요');
    expect(getLastNndPost(st)?.messageId).toBe('m-9');

    const reply = await postNndPlan(
      CFG,
      { ...plan, kind: 'reply', body: '확인했습니다', threadRootId: 'm-9', clientKey: 'jarvis-reply-1' },
      { fetchImpl: f, storage: st, now: () => 6000 },
    );
    expect(reply).toMatchObject({ ok: true, kind: 'reply' });
    expect(JSON.parse(String(calls[1].init.body))).toEqual({
      channel_id: 'ch-yeye',
      body: '확인했습니다',
      client_key: 'jarvis-reply-1',
      thread_root_id: 'm-9',
    });
    expect(nndPostedReply(reply as Extract<typeof reply, { ok: true }>)).toContain('스레드에 댓글을 달았어요');
  });

  it('stops duplicate spam: the same text twice within 2 minutes is refused, the same client_key retry is allowed', async () => {
    const f = vi.fn(async () => jsonRes({ ok: true, message: { id: 'm-dup' } }, 201));
    const st = memStorage();
    const plan = { kind: 'post' as const, channelId: 'ch-yeye', channelName: '잔여세상', body: '같은 내용', channelGuessed: false, risks: ['external_post' as const], clientKey: 'key-a' };
    expect((await postNndPlan(CFG, plan, { fetchImpl: f, storage: st, now: () => 1000 })).ok).toBe(true);
    const again = await postNndPlan(CFG, { ...plan, clientKey: 'key-b' }, { fetchImpl: f, storage: st, now: () => 2000 });
    expect(again).toMatchObject({ ok: false, error: 'duplicate' });
    expect(f).toHaveBeenCalledTimes(1);
    // a retry of the exact same plan is idempotent on the server (client_key)
    expect((await postNndPlan(CFG, plan, { fetchImpl: f, storage: st, now: () => 2500 })).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
    // after the window another post is fine
    expect((await postNndPlan(CFG, { ...plan, clientKey: 'key-c' }, { fetchImpl: f, storage: st, now: () => 2500 + 120_001 })).ok).toBe(true);
  });

  it('maps 401/403/404/429/5xx/offline to Korean messages and NEVER puts the token in them', async () => {
    const st = memStorage();
    const plan = { kind: 'post' as const, channelId: 'ch-yeye', channelName: '잔여세상', body: '보고', channelGuessed: false, risks: ['external_post' as const], clientKey: 'k1' };
    const cases: Array<[number, unknown, string]> = [
      [401, { ok: false, error: 'bad_token', message: `bad ${TOKEN}` }, 'unauthorized'],
      [403, { message: '권한 없음' }, 'unauthorized'],
      [404, {}, 'not_found'],
      [429, {}, 'rate_limited'],
      [500, {}, 'server_error'],
      [400, { ok: false, error: 'bad_body', message: `bad ${TOKEN}` }, 'bad_body'],
    ];
    for (const [status, body, error] of cases) {
      const f = vi.fn(async () => jsonRes(body, status));
      const r = await postNndPlan(CFG, { ...plan, clientKey: `k-${status}`, body: `보고 ${status}` }, { fetchImpl: f, storage: st });
      expect(r.ok, String(status)).toBe(false);
      if (!r.ok) {
        expect(r.error).toBe(error);
        expect(r.message).not.toContain(TOKEN);
        expect(r.message).not.toContain('super_secret');
      }
    }
    const offline = vi.fn(async () => {
      throw new Error(`fetch failed for Bearer ${TOKEN}`);
    });
    const o = await postNndPlan(CFG, { ...plan, clientKey: 'k-off', body: '오프라인 보고' }, { fetchImpl: offline, storage: st });
    expect(o).toMatchObject({ ok: false, error: 'offline' });
    if (!o.ok) {
      expect(o.message).toContain('연결할 수 없어요');
      expect(o.message).not.toContain(TOKEN);
      expect(o.message).not.toContain('Bearer nnd');
    }
    // not configured at all → a clear Korean hint, no network call
    const nf = vi.fn();
    const nc = await postNndPlan(NND_EMPTY_CONFIG, plan, { fetchImpl: nf, storage: st });
    expect(nc).toMatchObject({ ok: false, error: 'not_configured' });
    expect(nf).not.toHaveBeenCalled();
  });

  it('runs the whole flow: parse → prepare → confirm prompt → post', async () => {
    const st = memStorage();
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/slack/channels')) return jsonRes({ ok: true, channels: CHANNELS });
      if (url.endsWith('/api/slack/messages')) {
        expect(JSON.parse(String(init?.body))).toMatchObject({ channel_id: 'ch-yeye', body: '1-06 끝났다고' });
        return jsonRes({ ok: true, message: { id: 'm-flow' } }, 201);
      }
      return jsonRes({}, 404);
    });
    const intent = parseNndCommand('NND에 1-06 끝났다고 올려 줘')!;
    const prep = await prepareNndPlan(CFG, intent, { fetchImpl: f, storage: st });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    const prompt = nndConfirmPrompt(prep.plan);
    expect(prompt).toContain('이렇게 올릴까요?');
    expect(prompt).toContain('1-06 끝났다고');
    // the user has not said "네" yet — nothing was posted
    expect(f).toHaveBeenCalledTimes(1);
    expect(isNndConfirmYes('네')).toBe(true);
    const res = await postNndPlan(CFG, { ...prep.plan, confirmed: true }, { fetchImpl: f, storage: st });
    expect(res).toMatchObject({ ok: true, messageId: 'm-flow' });
  });
});

describe('old Android WebView (Galaxy A42 5G) safety', () => {
  it('never uses AbortSignal.any — anySignal() only', () => {
    expect(nndSource).not.toContain('AbortSignal.any');
    expect(nndSource).toContain('anySignal');
  });

  it('is wired into Jarvis with a confirmation step and a compact local settings section', () => {
    expect(ultronPageSource).toContain("from '../lib/nndBridge'");
    expect(ultronPageSource).toContain('parseNndCommand(text, cleanForSpeech(lastReplyText)');
    expect(ultronPageSource).toContain('prepareNndPlan(loadNndConfig(), nndHit');
    expect(ultronPageSource).toContain('nndConfirmPrompt(prep.plan)');
    expect(ultronPageSource).toContain('postNndPlan(loadNndConfig(), pendingNnd.plan');
    expect(ultronPageSource).toContain('isNndConfirmYes(text)');
    expect(ultronPageSource).toContain('isNndConfirmNo(text)');
    // settings drawer: NND 주소 · 전용 토큰 · 기본 채널 saved locally
    expect(ultronPageSource).toContain('💬 NND 슬랙 보고');
    expect(ultronPageSource).toContain('NND 주소');
    expect(ultronPageSource).toContain('전용 토큰 (이 기기에만 저장돼요)');
    expect(ultronPageSource).toContain('기본 채널');
    expect(ultronPageSource).toContain('NND 설정 저장');
    expect(ultronPageSource).toContain('saveNndConfig(nnd)');
  });
});
