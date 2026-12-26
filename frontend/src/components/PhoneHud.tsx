import { onBackButtonPress } from '@tauri-apps/api/app';
import '@fontsource-variable/geist';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, BookOpen, Camera, Crosshair, MessageSquareText, Mic, MousePointerClick, Orbit, PersonStanding, ScanText, Settings2, Square, X } from 'lucide-react';
import { allowPilot } from '../lib/pilot';
import { allowDive } from '../lib/dive';

/**
 * The phone's face: one living core, one line of large text, one glass dock in thumb
 * reach. Everything else (chat, activity, the PC's vitals) waits in a bottom sheet.
 * Only the layout lives here: UltronPage keeps the brain, voice and state for PC and phone.
 */
type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
type Line = { role: 'user' | 'ultron' | 'system'; text: string; rich?: boolean };
export type Sheet = 'chat' | 'activity' | 'pc';

const IDEAS = ['오늘 하루 계획 짜 줘', '오늘 뉴스 뭐 있어?', '새로운 거 하나 쉽게 설명해 줘'];

/** Android's back button closes the top layer (settings, sheet, camera) before leaving the app. */
export function useBack(open: boolean, closeTop: () => void) {
  const close = useRef(closeTop);
  close.current = closeTop;
  useEffect(() => {
    if (!open) return; // nothing to close: Android leaves the app as usual
    const listener = onBackButtonPress(() => close.current());
    return () => void listener.then((l) => l.unregister()).catch(() => undefined);
  }, [open]);
}

function greeting(name: string) {
  const h = new Date().getHours();
  const time = h < 5 ? '늦은 밤' : h < 12 ? '좋은 아침' : h < 18 ? '좋은 오후' : '좋은 저녁';
  return name ? `${time}이에요, ${name}` : `${time}이에요`;
}

export function PhoneHud(p: {
  phase: Phase;
  linked: boolean;
  local: boolean; // Gemma, on this phone, is answering
  log: Line[];
  heard: string;
  callMe: string;
  look: 'orb' | 'humanoid';
  waking: boolean; // the humanoid is loading
  vision: boolean;
  pilot: boolean;
  pilotCard: 'old' | 'off' | 'ready' | null; // the pop-up at every switch-on
  pilotWhy?: string; // why Pilot can't drive right now (e.g. only 구름(clover) is connected)
  onPilot: () => void;
  onPilotCard: (next: 'close' | 'start') => void;
  dive: boolean; // 🪂 구름 다이브가 켜져 있어요 (Kotlin DiveService 가 말을 듣고 다른 앱을 조종)
  diveCard: 'off' | 'ready' | null; // 접근성 설정 안내 / 다이브 시작 확인
  diveWhy?: string;
  onDive: () => void;
  onDiveCard: (next: 'close' | 'start') => void;
  draft: string;
  orb: ReactNode;
  activity: ReactNode;
  pc: ReactNode;
  sheet: Sheet | null;
  onSheet: (s: Sheet | null) => void;
  onLook: () => void;
  onVision: () => void;
  onSettings: () => void;
  solve: boolean; // 문제 풀이 모드 (전기기기·자격증)
  onSolve: (v: boolean) => void;
  screenShot: boolean; // 찍어 둔 화면으로 설명 중 (화면 문맥 유지)
  screenBusy?: boolean; // 화면을 찍는 중
  onScreen: () => void; // 화면 보고 설명 / 새 화면 찍기
  onScreenClear: () => void; // 화면 지우기
  onCore: () => void;
  onDraft: (s: string) => void;
  onAsk: (s: string) => void;
}) {
  const { phase, log } = p;
  const chatRef = useRef<HTMLDivElement>(null);
  const [talked, setTalked] = useState(false); // since opening: old history isn't a headline
  useEffect(() => {
    if (phase === 'thinking' || phase === 'speaking') setTalked(true); // an instant answer never thinks
  }, [phase]);
  useEffect(() => {
    if (p.sheet === 'chat') chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight });
  }, [p.sheet, log]);

  const last = log[log.length - 1];
  const lastReply = [...log].reverse().find((l) => l.role === 'ultron' && l.text);
  const reply = lastReply?.text ?? '';
  const asked = [...log].reverse().find((l) => l.role === 'user')?.text ?? '';
  const waiting = phase === 'thinking' && !(last?.role === 'ultron' && last.text);
  const head = p.heard || (waiting ? asked : talked && reply ? reply : p.vision ? '' : greeting(p.callMe));
  const rich = head === reply && !!lastReply?.rich; // 문제 풀이: 줄바꿈을 살려 읽기 좋게
  const size = head.length < 70 ? 'l' : head.length < 190 ? 'm' : 's';
  const state = { idle: p.dive ? '🪂 다이브가 듣고 있어요 — 다른 앱에서 말해 보세요' : '핵심을 눌러 말하세요', listening: '듣는 중', thinking: p.local ? '이 휴대폰에서 생각 중이에요. 첫 답이 가장 오래 걸려요.' : '생각 중', speaking: '말하는 중' }[phase];
  const busy = phase === 'thinking' || phase === 'speaking';
  const typed = !!p.draft.trim();
  const note = last?.role === 'system' ? last.text : p.waking ? '휴머노이드를 불러오는 중이에요. 인터넷이 필요해요.' : '';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed) return;
    p.onAsk(p.draft.trim());
    p.onDraft('');
    (document.activeElement as HTMLElement | null)?.blur(); // keyboard away: the answer needs the room
  };

  return (
    <div className={`ph ${p.vision ? 'ph-seeing' : ''}`}>
      <style>{CSS}</style>
      <div className="ph-aura" aria-hidden />

      <header className="ph-top">
        <div className="ph-id">
          <b>구름 자비스</b>
          <span className={p.linked ? 'on' : ''}>{p.linked ? 'PC에 연결됨' : '단독 실행'}</span>
        </div>
        <button className="ph-ico" onClick={p.onLook} aria-label={p.look === 'orb' ? '휴머노이드 보기' : '오브 보기'}>
          {p.look === 'orb' ? <PersonStanding size={22} /> : <Orbit size={22} />}
        </button>
        <button className="ph-ico" onClick={() => p.onSheet('chat')} aria-label="대화와 활동">
          <MessageSquareText size={22} />
        </button>
        <button className="ph-ico" onClick={p.onSettings} aria-label="설정">
          <Settings2 size={22} />
        </button>
      </header>

      <button className="ph-core" onClick={p.onCore} aria-label={phase === 'idle' ? '말하기 시작' : phase === 'listening' ? '듣기 멈춤' : '끊기 (끼어들기)'}>
        <svg viewBox="0 0 400 400" aria-hidden>
          <circle cx="200" cy="200" r="190" strokeWidth="6" strokeDasharray="1 8.95" />
          <circle cx="200" cy="200" r="176" strokeWidth="1.5" strokeDasharray="120 1000" className="arc" />
        </svg>
        {p.orb}
      </button>

      {(head || note) && (
        <section className="ph-say" aria-live="polite">
          <p className="ph-state">{state}</p>
          {head && <p className={`ph-head ph-${size} ${waiting ? 'ph-wait' : ''}${rich ? ' ph-rich' : ''}`}>{head}</p>}
          {note && <p className="ph-note" role="status">{note}</p>}
        </section>
      )}

      {!talked && !p.vision && (
        <div className="ph-ideas">
          <button onClick={p.onVision}><Camera size={16} aria-hidden /> 보이는 것 물어보기</button>
          <button onClick={p.onScreen}><ScanText size={16} aria-hidden /> 화면 보고 설명</button>
          <button onClick={() => p.onSolve(!p.solve)} aria-pressed={p.solve}><BookOpen size={16} aria-hidden /> {p.solve ? '문제 풀이 켜짐' : '문제 풀이'}</button>
          <button onClick={p.onPilot}><Crosshair size={16} aria-hidden /> 파일럿: 휴대폰을 대신 조작</button>
          <button onClick={p.onDive} aria-pressed={p.dive}><MousePointerClick size={16} aria-hidden /> {p.dive ? '다이브 끄기' : '다이브: 음성으로 앱 조종'}</button>
          {IDEAS.map((i) => <button key={i} onClick={() => p.onAsk(i)}>{i}</button>)}
        </div>
      )}

      {(p.screenShot || p.screenBusy) && (
        <div className="ph-screen" role="status">
          <span className="ph-screen-label">{p.screenBusy ? '화면 찍는 중…' : '화면 설명 중'}</span>
          <button type="button" onClick={p.onScreen} disabled={p.screenBusy}>
            {p.screenBusy ? '찍는 중' : '새 화면 찍기'}
          </button>
          <button type="button" onClick={p.onScreenClear} disabled={p.screenBusy}>화면 지우기</button>
        </div>
      )}

      <form className={`ph-dock ph-dock-${phase}`} onSubmit={submit}>
        <button type="button" className={`ph-ico ${p.solve ? 'on' : ''}`} onClick={() => p.onSolve(!p.solve)} aria-pressed={p.solve} aria-label={p.solve ? '문제 풀이 끄기' : '문제 풀이 켜기'}>
          <BookOpen size={22} />
        </button>
        <button type="button" className={`ph-ico ${p.vision ? 'on' : ''}`} onClick={p.onVision} aria-pressed={p.vision} aria-label={p.vision ? '카메라 닫기' : '카메라 열기'}>
          <Camera size={22} />
        </button>
        <button type="button" className={`ph-ico ${p.pilot ? 'on' : ''}`} onClick={p.onPilot} aria-pressed={p.pilot} aria-label={p.pilot ? '파일럿 끄기' : '파일럿 켜기'}>
          <Crosshair size={22} />
        </button>
        <button type="button" className={`ph-ico ${p.dive ? 'on' : ''}`} onClick={p.onDive} aria-pressed={p.dive} aria-label={p.dive ? '다이브 끄기' : '다이브 켜기'}>
          <MousePointerClick size={22} />
        </button>
        <label className="sr-only" htmlFor="ph-input">구름 자비스에게 메시지</label>
        <input id="ph-input" value={p.draft} onChange={(e) => p.onDraft(e.target.value)} placeholder={p.dive ? '다이브가 듣고 있어요 — 다른 앱에서 말해 보세요' : p.pilot ? '무엇을 해 드릴까요?' : p.solve ? '문제를 찍거나 붙여넣으세요' : p.vision ? '이걸 물어보세요' : '구름 자비스에게 물어보세요'} autoComplete="off" enterKeyHint="send" />
        {typed ? (
          <button type="submit" className="ph-go" aria-label="보내기"><ArrowUp size={24} /></button>
        ) : (
          <button type="button" className="ph-go" onClick={p.onCore} aria-label={busy ? '멈추기' : phase === 'listening' ? '듣기 멈춤' : '말하기'}>
            {busy ? <Square size={18} fill="currentColor" /> : phase === 'listening' ? <span className="ph-bars" aria-hidden><i /><i /><i /><i /></span> : <Mic size={24} />}
          </button>
        )}
      </form>

      {p.sheet && (
        <div className="ph-scrim" onClick={() => p.onSheet(null)}>
          <section className="ph-sheet" role="dialog" aria-label="대화와 활동" onClick={(e) => e.stopPropagation()}>
            <header>
              <div className="ph-tabs" role="tablist">
                {(['chat', 'activity', 'pc'] as const).map((t) => (
                  <button key={t} role="tab" aria-selected={p.sheet === t} onClick={() => p.onSheet(t)}>
                    {{ chat: '대화', activity: '활동', pc: '내 PC' }[t]}
                  </button>
                ))}
              </div>
              <button className="ph-ico" onClick={() => p.onSheet(null)} aria-label="닫기"><X size={22} /></button>
            </header>
            <div className="ph-body" ref={chatRef} role="tabpanel">
              {p.sheet === 'chat' &&
                (log.length ? (
                  log.map((l, i) => <p key={i} className={`ph-msg ph-${l.role}${l.rich ? ' ph-rich' : ''}`}>{l.text || '···'}</p>)
                ) : (
                  <p className="ph-empty">구름 자비스와 나눈 대화가 여기 쌓여요.</p>
                ))}
              {p.sheet === 'activity' && p.activity}
              {p.sheet === 'pc' && p.pc}
            </div>
          </section>
        </div>
      )}

      {p.diveCard && (
        <div className="ph-scrim" onClick={() => p.onDiveCard('close')}>
          <section className="ph-sheet ph-pilot" role="dialog" aria-label="구름 다이브" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>구름 다이브</h2>
              <button className="ph-ico" onClick={() => p.onDiveCard('close')} aria-label="닫기"><X size={22} /></button>
            </header>
            {p.diveCard === 'off' ? (
              <>
                <p>먼저 한 번 허용하세요: Android의 접근성 설정에서 <b>구름 자비스 다이브</b>를 찾아 켠 다음, 여기서 다시 다이브를 누르세요.</p>
                <p className="ph-fine">회색으로 막혀 있나요? Android 설정 → 구름 자비스 앱 정보 → 오른쪽 위 점 세 개 → “제한된 설정 허용”을 누르세요.</p>
                <button className="ph-start" onClick={() => (p.onDiveCard('close'), void allowDive())}>Android 설정 열기</button>
              </>
            ) : (
              <>
                <p className="ph-fine">다이브는 말로 다른 앱을 조종해요. 화면의 누를 곳에 번호표를 띄우고, 누르기·스크롤·뒤로·홈·입력·앱 열기를 대신해요. 결제·비밀번호는 건드리지 않고, 되돌리기 어려운 버튼은 먼저 물어봐요. 배지 “탭 멈춤”이나 "멈춰"로 멈춰요.</p>
                {p.diveWhy && <p className="ph-fine" role="status">{p.diveWhy}</p>}
                <button className="ph-start" onClick={() => p.onDiveCard('start')}>다이브 시작</button>
              </>
            )}
          </section>
        </div>
      )}

      {p.pilotCard && (
        <div className="ph-scrim" onClick={() => p.onPilotCard('close')}>
          <section className="ph-sheet ph-pilot" role="dialog" aria-label="파일럿" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>파일럿</h2>
              <button className="ph-ico" onClick={() => p.onPilotCard('close')} aria-label="닫기"><X size={22} /></button>
            </header>
            {p.pilotCard === 'old' ? (
              <p>파일럿은 Android 11 이상이 필요해요.</p>
            ) : p.pilotCard === 'off' ? (
              <>
                <p>먼저 한 번 허용하세요: Android의 접근성 설정에서 <b>구름 자비스 파일럿</b>을 찾아 켠 다음, 여기서 파일럿을 다시 누르세요.</p>
                <p className="ph-fine">회색으로 막혀 있나요? Android 설정 → 구름 자비스 앱 정보 → 오른쪽 위 점 세 개 → “제한된 설정 허용”을 누르세요.</p>
                <button className="ph-start" onClick={() => (p.onPilotCard('close'), void allowPilot())}>Android 설정 열기</button>
              </>
            ) : (
              <>
                <p className="ph-fine">파일럿은 화면의 글자를 선택한 AI로 보내요. 보내기·결제·삭제 전에 먼저 물어보고, 비밀번호는 입력하지 않으며, 은행 앱은 건드리지 않아요. STOP으로 멈춰요.</p>
                {p.pilotWhy && <p className="ph-fine" role="status">{p.pilotWhy}</p>}
                <button className="ph-start" onClick={() => p.onPilotCard('start')}>파일럿 시작</button>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

const CSS = `
.jv-phone{--text:#fff3f0;--muted:#cdaea9;--glass:rgba(34,12,12,.62);--edge:rgba(255,255,255,.13);--warm:#ff9a5a;--spring:cubic-bezier(.2,.9,.25,1.15);
  background:#050102;font-family:"Geist Variable",Roboto,system-ui,sans-serif;-webkit-tap-highlight-color:transparent}
.jv-phone .jv-splash .jv-brand{font:300 30px/1 "Geist Variable",sans-serif;letter-spacing:.34em;margin-right:-.34em}
.jv-phone .jv-splash .jv-sub{font-family:"Geist Variable",sans-serif}
.jv-phone button:active{opacity:.65}
.jv-phone .jv-grid{display:none}
.ph{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;
  padding:max(env(safe-area-inset-top),36px) 0 max(env(safe-area-inset-bottom),20px)}
.ph>*{position:relative}
.ph-aura{position:absolute!important;inset:0;z-index:-1;pointer-events:none;overflow:hidden;transition:opacity .8s;opacity:.55}
.ph-aura::before,.ph-aura::after{content:"";position:absolute;width:130vw;height:62vh;left:-15vw;bottom:-34vh;border-radius:50%;will-change:transform;
  background:radial-gradient(closest-side,color-mix(in srgb,var(--acc) 62%,transparent),transparent);animation:ph-drift 13s ease-in-out infinite alternate}
.ph-aura::after{width:90vw;height:44vh;left:35vw;bottom:-26vh;background:radial-gradient(closest-side,color-mix(in srgb,var(--warm) 42%,transparent),transparent);animation:ph-drift 9s ease-in-out infinite alternate-reverse}
.jv-listening .ph-aura,.jv-speaking .ph-aura{opacity:1}
.jv-thinking .ph-aura{opacity:.85}
.jv-thinking .ph-aura::before,.jv-thinking .ph-aura::after{animation-duration:2.4s}
@keyframes ph-drift{from{transform:translate3d(-7%,4%,0) scale(1)}to{transform:translate3d(9%,-7%,0) scale(1.12)}}
.jv-look-humanoid .ph-aura{opacity:.35}
.ph-screen{display:flex;align-items:center;gap:8px;margin:0 16px 8px;padding:7px 8px 7px 14px;border-radius:18px;background:rgba(63,200,255,.12);border:1px solid rgba(63,200,255,.38);font-size:13px;color:#dff5ff}
.ph-screen-label{flex:1;min-width:0;font-weight:500;letter-spacing:.02em}
.ph-screen button{padding:6px 12px;border-radius:999px;border:1px solid rgba(63,200,255,.45);background:rgba(8,20,30,.6);color:#fff;font-size:12.5px;font-weight:500}
.ph-screen button:disabled{opacity:.5}
.ph-top{display:flex;align-items:center;gap:8px;padding:8px 12px 8px 22px}
.ph-id{flex:1;min-width:0}
.ph-id b{display:block;font-weight:500;font-size:15px;letter-spacing:.26em}
.ph-id span{display:flex;align-items:center;gap:7px;margin-top:3px;font-size:13px;color:var(--muted)}
.ph-id span::before{content:"";width:7px;height:7px;border-radius:50%;border:1.5px solid var(--muted)}
.ph-id span.on::before{border-color:#4be08a;background:#4be08a}
.ph-ico{flex:none;display:grid;place-items:center;width:48px;height:48px;padding:0;border:0;border-radius:50%;background:none;color:var(--text);transition:background .2s,opacity .12s}
.ph-ico.on{background:var(--text);color:#1a0505}
.ph-core{align-self:center;flex:0 1 auto;display:block;width:min(100vw,50dvh);aspect-ratio:1;min-height:0;margin:auto 0 0;padding:0;border:0;background:none;border-radius:50%}
.ph-core .jv-canvas{position:absolute;inset:0;width:100%;height:100%}
/* no taps: as it turns, the ring's square corners reach over the top buttons */
.ph-core svg{pointer-events:none;position:absolute;inset:3%;width:94%;height:94%;fill:none;stroke:var(--acc);opacity:.34;animation:jv-rot 90s linear infinite;transition:opacity .5s}
.ph-core svg .arc{opacity:0;transition:opacity .4s;transform-origin:center;stroke:var(--warm);stroke-linecap:round}
.jv-thinking .ph-core svg{opacity:.8}
.jv-thinking .ph-core svg .arc{opacity:1;animation:jv-rot 1.3s linear infinite}
.jv-look-humanoid .ph-core{opacity:0;flex:1 1 auto;height:0}
.jv-look-humanoid .ph::after{content:"";position:absolute;inset:auto 0 0;height:52%;z-index:-1;background:linear-gradient(transparent,rgba(5,1,2,.92) 62%);pointer-events:none}
.ph-say{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;align-items:center;padding:4px 26px 18px;margin-bottom:auto;text-align:center}
.jv-look-humanoid .ph-say{margin-bottom:0}
.ph-state{margin:0 0 10px;font-size:14px;color:var(--muted)}
.jv-listening .ph-state,.jv-speaking .ph-state{color:color-mix(in srgb,var(--acc) 45%,#fff)}
.ph-head{margin:0;max-width:34ch;min-height:0;overflow-y:auto;overflow-wrap:anywhere;text-wrap:balance;font-weight:300;letter-spacing:-.02em;color:var(--text);scrollbar-width:none;animation:ph-up .5s var(--spring)}
.ph-l{font-size:33px;line-height:1.16}.ph-m{font-size:23px;line-height:1.32;letter-spacing:-.01em}.ph-s{max-height:30dvh;font-size:18px;line-height:1.45;font-weight:400;letter-spacing:0;text-wrap:pretty}
.ph-wait{background:linear-gradient(100deg,rgba(255,243,240,.62) 35%,#fff 50%,rgba(255,243,240,.62) 65%) 0/260% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:ph-shine 1.7s linear infinite}
.ph-head.ph-rich{max-width:100%;max-height:38dvh;overflow-y:auto;font-size:17px;line-height:1.5;font-weight:400;letter-spacing:0;text-align:left;text-wrap:pretty;white-space:pre-line;animation:none}
.ph-msg.ph-rich{white-space:pre-line}
@keyframes ph-shine{from{background-position:130% 0}to{background-position:-30% 0}}
@keyframes ph-up{from{opacity:0;transform:translateY(14px)}}
.ph-note{margin:14px 0 0;padding:10px 16px;border-radius:16px;background:var(--glass);font-size:14px;line-height:1.45;color:var(--text)}
.ph-ideas{flex:none;display:flex;gap:8px;overflow-x:auto;padding:0 16px 14px;scrollbar-width:none;scroll-snap-type:x proximity;scroll-padding:16px}
.ph-ideas button,.pv-asks button{flex:none;display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 18px;border:1px solid var(--edge);border-radius:24px;background:var(--glass);color:var(--text);font:400 15px "Geist Variable",sans-serif;scroll-snap-align:start}
.ph-dock{flex:none;display:flex;align-items:center;gap:4px;margin:0 14px 6px;padding:7px;border-radius:36px;background:var(--glass);backdrop-filter:blur(22px) saturate(1.5);box-shadow:inset 0 1px 0 rgba(255,255,255,.16),inset 0 0 0 1px var(--edge),0 12px 40px rgba(0,0,0,.5)}
.ph-dock::before{content:"";position:absolute;inset:-14px 6%;z-index:-1;border-radius:50px;background:linear-gradient(90deg,var(--acc),var(--warm),var(--acc)) 0/200% 100%;filter:blur(24px);opacity:.16;transition:opacity .5s;animation:ph-flow 5s linear infinite}
.ph-dock-listening::before,.ph-dock-speaking::before{opacity:.45}
.ph-dock-thinking::before{opacity:.5;animation-duration:1.4s}
@keyframes ph-flow{to{background-position:200% 0}}
.ph-dock input{flex:1;min-width:0;height:56px;padding:0 6px;border:0;background:none;color:var(--text);font:400 17px "Geist Variable",sans-serif}
.ph-dock input:focus-visible{outline:none!important}
.ph-dock:focus-within{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--acc) 70%,#fff),0 12px 40px rgba(0,0,0,.5)}
.ph-dock input::placeholder{color:var(--muted);opacity:1}
.ph-go{flex:none;display:grid;place-items:center;width:56px;height:56px;padding:0;border:0;border-radius:50%;color:#fff;background:linear-gradient(150deg,color-mix(in srgb,var(--acc) 78%,var(--warm)),color-mix(in srgb,var(--acc) 72%,#000));box-shadow:inset 0 1px 1px rgba(255,255,255,.4);transition:border-radius .35s var(--spring)}
.ph-dock-thinking .ph-go,.ph-dock-speaking .ph-go{border-radius:19px}
.ph-bars{display:flex;align-items:center;gap:4px;height:24px}
.ph-bars i{width:4px;height:100%;border-radius:2px;background:#fff;transform:scaleY(.3);animation:ph-bar .8s ease-in-out infinite alternate}
.ph-bars i:nth-child(2){animation-delay:-.5s}.ph-bars i:nth-child(3){animation-delay:-.2s}.ph-bars i:nth-child(4){animation-delay:-.7s}
@keyframes ph-bar{to{transform:scaleY(1)}}
.ph-scrim{position:absolute!important;inset:0;z-index:5;display:flex;align-items:flex-end;background:rgba(0,0,0,.6);animation:jv-fade .2s}
.ph-sheet{display:flex;flex-direction:column;width:100%;height:78dvh;border-radius:32px 32px 0 0;background:#170808;box-shadow:inset 0 1px 0 rgba(255,255,255,.14);animation:ph-rise .42s cubic-bezier(.2,.9,.25,1)}
@keyframes ph-rise{from{transform:translateY(100%)}}
.ph-sheet>header{display:flex;align-items:center;justify-content:space-between;padding:14px 12px 10px 16px}
.ph-tabs{display:flex;padding:4px;border-radius:28px;background:rgba(255,255,255,.07)}
.ph-tabs button{min-height:48px;padding:0 17px;border:0;border-radius:24px;background:none;color:var(--muted);font:500 15px "Geist Variable",sans-serif;transition:background .25s,color .25s}
.ph-tabs button[aria-selected=true],.ph-tabs button[aria-pressed=true]{background:var(--text);color:#1a0505}
.ph-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px;padding:8px 18px max(env(safe-area-inset-bottom),24px)}
.ph-msg{flex:none;margin:0;max-width:86%;font-size:16px;line-height:1.5;overflow-wrap:anywhere}
.ph-msg.ph-user{align-self:flex-end;padding:11px 16px;border-radius:22px 22px 6px 22px;background:color-mix(in srgb,var(--acc) 34%,#1c0808)}
.ph-msg.ph-ultron{align-self:flex-start;padding:4px 0}
.ph-msg.ph-system{align-self:center;text-align:center;font-size:14px;color:var(--muted)}
.ph-pilot{height:auto;max-height:86dvh;overflow-y:auto;gap:14px;padding-bottom:max(env(safe-area-inset-bottom),24px)}
.ph-pilot h2{margin:0;font:500 21px/1.3 "Geist Variable",sans-serif}
.ph-pilot p{margin:0;padding:0 16px;font-size:16px;line-height:1.5}.ph-pilot .ph-fine{font-size:14px;color:var(--muted)}
.ph-start{height:54px;margin:0 16px;border:0;border-radius:27px;background:var(--text);color:#1a0505;font:600 17px "Geist Variable",sans-serif}
.ph-empty{margin:auto;max-width:28ch;text-align:center;font-size:16px;line-height:1.5;color:var(--muted)}
.ph-body .jv-feed{max-height:none;gap:16px}
.ph-body .jv-feed b,.ph-body .jv-feed time,.ph-body .jv-meter span,.ph-body .jv-meter b,.ph-body dt{font-family:"Geist Variable",sans-serif;font-size:14px;letter-spacing:0;text-transform:none}
.ph-body .jv-feed b{color:var(--text)}.ph-body .jv-feed span{font-size:14px}
.ph-body .jv-meters{grid-template-columns:1fr;gap:18px}
.ph-body dl{display:grid;grid-template-columns:auto 1fr;gap:12px;margin:10px 0 0;font-size:15px}
.ph-body dt{color:var(--muted)}.ph-body dd{margin:0;text-align:right;overflow-wrap:anywhere}
.ph-seeing .ph-core,.ph-seeing .ph-aura,.ph-seeing .ph-top{display:none}
.ph-seeing{pointer-events:none;justify-content:flex-end}.ph-seeing>*{pointer-events:auto}
.ph-seeing .ph-say{margin:0 14px 78px;padding:16px 20px;border-radius:26px;background:rgba(14,4,4,.78);text-align:left;align-items:flex-start}
.ph-seeing .ph-head{max-width:none;font-size:18px;line-height:1.42;font-weight:400;letter-spacing:0;max-height:30dvh;text-wrap:pretty}
.ph-seeing .ph-note{margin:0;padding:0;background:none}
.jv-phone .jv-drawer{width:100%;border:0;background:#0d0404;gap:22px;padding:max(env(safe-area-inset-top),36px) 20px max(env(safe-area-inset-bottom),28px)}
.jv-phone .jv-drawer h2{font:400 28px/1 "Geist Variable",sans-serif;letter-spacing:-.02em;text-transform:none;color:var(--text)}
.jv-phone .jv-drawer label,.jv-phone .jv-drawer fieldset{font-size:15px}
.jv-phone .jv-drawer legend{font-size:18px;font-weight:500;color:var(--text);margin-bottom:12px}
.jv-phone .jv-drawer select,.jv-phone .jv-drawer label>input:not([type]),.jv-phone .jv-drawer label>input[type=password]{width:100%;min-width:0;height:52px;padding:0 14px;border:1px solid var(--edge);border-radius:16px;background:#1d0b0b;color:var(--text);font:400 16px "Geist Variable",sans-serif}
.jv-phone .jv-drawer .jv-icon{width:48px;height:48px;border-radius:50%;border:0;background:rgba(255,255,255,.08)}
.jv-phone .jv-drawer .jv-reset{height:52px;border-radius:26px;border-color:var(--edge);color:var(--text);font:500 15px "Geist Variable",sans-serif}
.jv-phone .pl-mode button{flex:1}
.jv-phone .jv-drawer .jv-go{display:flex;align-items:center;justify-content:center;gap:10px}
.jv-phone .jv-drawer details{display:flex;flex-direction:column;gap:14px;border-top:1px solid var(--edge)}
.jv-phone .jv-drawer details>*{margin-bottom:14px}.jv-phone .jv-drawer details .jv-reset{width:100%}
.jv-phone .jv-drawer summary{min-height:48px;display:flex;align-items:center;margin:0;color:var(--text)}
.jv-phone .jv-drawer summary::after{content:"+";margin-left:auto;font-size:24px;font-weight:300;color:var(--muted)}.jv-phone .jv-drawer details[open]>summary::after{content:"–"}
.jv-phone .jv-drawer .jv-hint{font-size:15px;line-height:1.45}
.jv-phone .jv-swatches{justify-content:space-between;gap:4px}
.ph-ideas::-webkit-scrollbar,.ph-head::-webkit-scrollbar,.pv-asks::-webkit-scrollbar{display:none}
@media (max-height:640px){.ph-ideas{display:none}.ph-l{font-size:24px}} /* the keyboard is open */
@media (orientation:landscape) and (max-height:520px){.ph-core{width:min(38vw,42dvh)}.ph-ideas{display:none}.ph-l{font-size:24px}}
@media (prefers-reduced-motion:reduce){.ph *,.ph *::before,.ph *::after{animation:none!important}.ph-wait{background:none;color:var(--text)}}
`;
