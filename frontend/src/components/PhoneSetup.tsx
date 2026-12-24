import { useEffect, useState } from 'react';
import { ArrowLeft, Check, KeyRound, Monitor, Smartphone, X } from 'lucide-react';
import { cloudNames, copyPcKeys, errorText, forgetPaidPcKeys, FREE, gemmaDelete, gemmaGet, gemmaState, keyOwner, openKeyPage, pasteKey, pcKeys, tryKey, type GemmaState, type Paid, type Provider } from '../lib/brain';
import type { PhoneLink } from '../lib/phone';

export type SetupStep = 'start' | 'key' | 'gemma';
const NAMES: Record<Provider, string> = { openrouter: 'OpenRouter', nvidia: 'NVIDIA', google: 'Google', claude: 'Claude', openai: 'OpenAI' };
const BRAINS: (Provider | 'other')[] = ['openrouter', 'nvidia', 'google', 'claude', 'openai', 'other'];
const SIGN_IN: Record<Provider, string> = {
  openrouter: '무료예요. 카드 필요 없어요.',
  nvidia: '무료예요. 휴대폰 번호를 물어볼 수 있어요.',
  google: '무료이고 카드가 필요 없으며 사진을 잘 봐요. 무료 요금제에서는 보낸 내용을 Google이 제품 개선에 쓸 수 있어요. 결제를 켜 두었다면 돈이 나가요.',
  claude: 'Anthropic에 쓴 만큼 돈을 내요.',
  openai: 'OpenAI에 쓴 만큼 돈을 내요.',
};
const MAKE: Record<Provider, string> = { openrouter: 'Create Key', nvidia: 'Generate API Key', google: 'Create API key', claude: 'Create Key', openai: 'Create new secret key' };

/** First run on the phone, and "Set up Ultron's brain" in Settings: three ways, none needs the others. */
export function PhoneSetup(p: { link: PhoneLink; step: SetupStep; onStep: (s: SetupStep) => void; onSave: (l: PhoneLink) => void; onScan: () => void; onClose: () => void }) {
  const { link, step, onStep: setStep } = p;
  const [gemma, setGemma] = useState<GemmaState | null>(null);
  useEffect(() => {
    const look = () => void gemmaState().then(setGemma);
    look();
    const id = setInterval(look, 1000);
    return () => clearInterval(id);
  }, []);
  const clouds = cloudNames(link);
  const ready = clouds.length > 0 || gemma?.state === 'ready';
  return (
    <div className="pu" role="dialog" aria-modal="true" aria-label="구름 자비스 설정">
      <header>
        {step === 'start' ? <span /> : <button className="ph-ico" onClick={() => setStep('start')} aria-label="뒤로"><ArrowLeft size={24} /></button>}
        <button className="ph-ico" onClick={p.onClose} aria-label="설정 닫기"><X size={24} /></button>
      </header>
      {step === 'start' && (
        <>
          <h2>어떻게 생각할까요?</h2>
          <p>하나만 고르세요. 각각 무료 방법이 있고, 나중에 다른 걸 더할 수 있어요.</p>
          <button className="pu-way" onClick={p.onScan}>
            <Monitor size={26} aria-hidden />
            <span><b>내 PC 연결</b><small>PC에서 구름 자비스를 쓴다면 코드를 스캔하세요. AI 키와 OmniRoute가 함께 와요.</small></span>
          </button>
          <button className="pu-way" onClick={() => setStep('key')}>
            {clouds.length ? <Check size={26} aria-hidden /> : <KeyRound size={26} aria-hidden />}
            <span><b>AI 키</b><small>{clouds.length ? `준비됨: ${clouds.join(', ')}` : 'OpenRouter·NVIDIA·Google에서 무료로. 또는 내 Claude·OpenAI·구름(clover).'}</small></span>
          </button>
          <button className="pu-way" onClick={() => setStep('gemma')}>
            {gemma?.state === 'ready' ? <Check size={26} aria-hidden /> : <Smartphone size={26} aria-hidden />}
            <span><b>이 휴대폰에서</b><small>{gemma?.state === 'ready' ? '준비됨: Google Gemma' : 'Google Gemma. 키 없이 비공개·오프라인. 2.5 GB.'}</small></span>
          </button>
          <button className={ready ? 'jv-reset jv-go' : 'jv-reset'} onClick={p.onClose}>{ready ? '완료' : '나중에'}</button>
        </>
      )}
      {step === 'key' && <KeyStep link={link} onSave={p.onSave} />}
      {step === 'gemma' && <GemmaStep link={link} gemma={gemma} onSave={p.onSave} onDone={() => setStep('start')} />}
      <style>{CSS}</style>
    </div>
  );
}

/** Every AI service in its own section: its key, and a switch once it has one. A paid one asks before it goes on. */
function KeyStep({ link, onSave }: { link: PhoneLink; onSave: (l: PhoneLink) => void }) {
  const [open, setOpen] = useState<Provider | null>(null);
  const [asking, setAsking] = useState<Paid | null>(null);
  const [key, setKey] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [paidBusy, setPaidBusy] = useState(false);
  const [paidNote, setPaidNote] = useState('');
  const pc = pcKeys();
  const show = (p: Provider | null) => (setOpen(p), setKey(''), setNote(''));

  const add = async (raw: string) => {
    const k = raw.trim();
    const owner = keyOwner(k);
    setKey(k);
    if (!owner) return setNote('AI 키가 아니에요. 키는 이렇게 시작해요: OpenRouter sk-or-, NVIDIA nvapi-, Google AQ. 또는 AIza, Claude sk-ant-api, OpenAI sk-proj-. 구름 서버 키는 설정의 고급 연결에서 입력하세요.');
    setBusy(true);
    setNote('확인 중…');
    const problem = await tryKey(link, owner, k);
    setBusy(false);
    if (problem) return setNote(problem);
    onSave({ ...link, [owner]: k });
    show(null);
    if (!FREE.includes(owner)) setAsking(owner as Paid);
  };
  const flip = (b: Provider | 'other', on: boolean) => {
    if (FREE.includes(b as Provider)) onSave({ ...link, off: on ? link.off.filter((x) => x !== b) : [...link.off, b as Provider] });
    else if (on) {
      setPaidNote('');
      setAsking(b as Paid);
    } else {
      forgetPaidPcKeys();
      onSave({ ...link, paid: '' });
    }
  };
  const enablePaid = async (b: Paid) => {
    setPaidNote('');
    const cur = pcKeys();
    const hasOwn = b === 'other' ? !!link.cloudKey : !!link[b];
    const hasCopied = b === 'other' ? !!cur.other : !!cur[b];
    if (!hasOwn && !hasCopied) {
      if (!link.address || !link.key) {
        return setPaidNote('PC를 먼저 연결해 키를 복사하거나, 아래에서 직접 추가하세요.');
      }
      setPaidBusy(true);
      const ok = await copyPcKeys(link.address, link.key, true);
      setPaidBusy(false);
      const latest = pcKeys();
      const copied = ok && (b === 'other' ? !!latest.other : !!latest[b]);
      if (!copied) {
        return setPaidNote(`PC에 먼저 연결해 ${b === 'other' ? 'AI' : NAMES[b]} 키를 복사하거나, 아래에서 직접 추가하세요.`);
      }
    }
    onSave({ ...link, paid: b });
    setAsking(null);
  };

  return (
    <>
      <h2>내 AI 키</h2>
      <p>무료 키는 하나가 바쁠 때 다음 키가 이어 받아요. 유료 키는 켤 때만 쓰이고, 켜면 먼저 답해요.</p>
      {BRAINS.map((b) => {
        const free = FREE.includes(b as Provider);
        const pcHasAvail = !free && !!pc.paid_available?.includes(b as Paid);
        const mine = b === 'other' ? link.cloudKey : link[b];
        const hasCopied = !!(mine || pc[b]);
        const has = hasCopied || pcHasAvail;
        if (b === 'other' && !has) return null; // added under Settings, "구름(clover)·다른 AI 연결"
        const name = b === 'other' ? '다른 AI' : NAMES[b];
        const on = hasCopied && (free ? !link.off.includes(b as Provider) : link.paid === b);
        const keySource = mine ? '키 추가됨' : pc[b] ? 'PC에서 온 키' : 'PC에 있는 키';
        return (
          <section key={b} className="pu-ai" aria-label={name}>
            <div>
              <button onClick={() => b !== 'other' && show(open === b ? null : b)} aria-expanded={open === b}>
                <b>{name}</b>
                <small>{free ? '무료' : '유료'} · {!has ? '키 추가' : `${keySource}, ${on ? '켜짐' : '꺼짐'}`}</small>
              </button>
              {has && <input type="checkbox" role="switch" checked={on} onChange={(e) => flip(b, e.target.checked)} aria-label={`${name} 사용`} />}
            </div>
            {asking === b && (
              <div className="pu-cost" role="alertdialog" aria-label={`${name} 사용할까요?`}>
                <p><b>돈이 나가요.</b> {name}은 유료 API예요. 답할 때마다 그 계정에 요금이 붙어요. 충분한 크레딧이 있는지 확인하세요.</p>
                <button className="jv-reset jv-go" disabled={paidBusy} onClick={() => void enablePaid(b as Paid)}>
                  {paidBusy ? 'PC에서 키 복사 중…' : `네, ${name} 사용할게요`}
                </button>
                <button className="jv-reset" disabled={paidBusy} onClick={() => (setAsking(null), setPaidNote(''))}>꺼 두기</button>
                {paidNote && <p role="status">{paidNote}</p>}
              </div>
            )}
            {open === b && (
              <>
                <ol>
                  <li>
                    {name}을 열고 로그인하세요. {SIGN_IN[b]}
                    <button className="jv-reset jv-go" onClick={() => void openKeyPage(b).catch((e) => setNote(errorText(e)))}>{name} 열기</button>
                  </li>
                  <li><b>{MAKE[b]}</b> 버튼을 누르고, 아무 이름을 붙인 뒤 키를 복사하세요.</li>
                  <li>
                    여기로 돌아와 붙여넣으세요.
                    <button className="jv-reset jv-go" disabled={busy} onClick={() => void pasteKey().then(add).catch((e) => setNote(errorText(e)))}>내 키 붙여넣기</button>
                  </li>
                </ol>
                <form onSubmit={(e) => (e.preventDefault(), void add(key))}>
                  <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="또는 여기에 입력" aria-label="AI 키" autoComplete="off" />
                  {key && <button className="jv-reset" disabled={busy}>추가</button>}
                </form>
                <p role="status">{note || '키는 이 휴대폰에만 저장되고 그 서비스로만 가요.'}</p>
                {mine && <button className="jv-reset" onClick={() => (onSave({ ...link, [b]: '', paid: link.paid === b ? '' : link.paid }), show(null))}>이 키 지우기</button>}
              </>
            )}
          </section>
        );
      })}
    </>
  );
}

function GemmaStep({ link, gemma, onSave, onDone }: { link: PhoneLink; gemma: GemmaState | null; onSave: (l: PhoneLink) => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const s = gemma?.state ?? 'none';
  const pct = Math.min(100, Math.round((gemma?.done ?? 0) * 100));
  const get = () => (setNote(''), void gemmaGet().catch((e) => setNote(errorText(e))));
  return (
    <>
      <h2>이 휴대폰의 Gemma</h2>
      <p>Google의 무료 AI가 휴대폰 안에서 돌아가요. 인터넷 없이 답하고 사진도 보고, 말한 내용은 휴대폰 밖으로 나가지 않아요. 클라우드 키가 더 똑똑하고 배터리에도 가벼워요.</p>
      {gemma?.lowMemory && s !== 'ready' && <p className="pu-warn">이 휴대폰은 메모리가 6 GB 미만이라 Gemma가 아주 느리거나 저절로 꺼질 수 있어요. 무료 키가 더 잘 동작해요.</p>}
      {(s === 'none' || s === 'failed') && (
        <>
          {s === 'failed' && !note && <p role="status">다운로드가 끝나지 않았어요. 다시 해 보세요.</p>}
          <button className="jv-reset jv-go" onClick={get}>다운로드 (2.5 GB, Wi‑Fi에서)</button>
        </>
      )}
      {(s === 'loading' || s === 'waiting' || s === 'checking') && (
        <>
          <progress max={100} value={s === 'checking' ? 100 : pct} aria-label="Gemma 다운로드" />
          <p role="status">
            {s === 'checking' ? '다운로드 확인 중…' : s === 'waiting' ? `Wi‑Fi 기다리는 중 (${pct}%)` : `${pct}%. 구름 자비스를 꺼도 계속돼요.`}
          </p>
        </>
      )}
      {s === 'ready' && (
        <>
          <label className="pu-check">
            <input type="checkbox" checked={link.gemmaFirst} onChange={(e) => onSave({ ...link, gemmaFirst: e.target.checked })} />
            <span><b>항상 Gemma를 먼저 쓰기</b><small>끄면: 인터넷이나 키가 없을 때 Gemma가 대신 답해요.</small></span>
          </label>
          <button className="jv-reset jv-go" onClick={onDone}>완료</button>
        </>
      )}
      {s !== 'none' && s !== 'checking' && (
        <button className="jv-reset" onClick={() => void gemmaDelete()}>{s === 'ready' ? '지우기 (2.5 GB 확보)' : '취소'}</button>
      )}
      <p role="alert">{note}</p>
    </>
  );
}

const CSS = `
.pu{position:absolute;inset:0;z-index:11;display:flex;flex-direction:column;gap:16px;overflow-y:auto;padding:max(env(safe-area-inset-top),36px) 20px max(env(safe-area-inset-bottom),28px);background:#0d0404;color:var(--text);font:400 16px/1.45 "Geist Variable",sans-serif}
.pu>header{display:flex;justify-content:space-between;flex:none}
.pu h2{margin:0 0 -4px;font-size:32px;font-weight:300;line-height:1.15;letter-spacing:-.02em}
.pu p{margin:0;color:var(--muted)}.pu p:empty{display:none}.pu .pu-warn{color:#ffb4a0}
.pu-way{display:flex;align-items:center;gap:18px;flex:none;min-height:96px;padding:18px 20px;border:1px solid var(--edge);border-radius:28px;background:#1d0b0b;color:var(--text);text-align:left;font:inherit}
.pu-way:active{background:#2c1010}.pu-way svg{flex:none;color:var(--acc)}
.pu b{font-weight:500}.pu-way b{font-size:18px}.pu small{display:block;margin-top:2px;font-size:15px;line-height:1.4;color:var(--muted)}
.pu .jv-reset{flex:none;width:100%;min-height:52px;border:1px solid var(--edge);border-radius:26px;background:none;color:var(--text);font:500 16px "Geist Variable",sans-serif}
.pu .jv-go{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 22%,transparent)}.pu .jv-reset:disabled{opacity:.5}
.pu-ai{flex:none;display:flex;flex-direction:column;gap:16px;padding:6px 20px;border:1px solid var(--edge);border-radius:28px;background:#1d0b0b}
.pu-ai>div:first-child{display:flex;align-items:center;gap:16px}.pu-ai>div:first-child>button{flex:1;min-height:60px;padding:0;border:0;background:none;color:var(--text);text-align:left;font:inherit}
.pu-ai>:last-child:not(:first-child){margin-bottom:14px}.pu-cost{display:flex;flex-direction:column;gap:12px}.pu-cost p{color:#ffb4a0}
.pu [role=switch]{appearance:none;flex:none;position:relative;width:56px;height:32px;margin:0;border-radius:16px;background:rgba(255,255,255,.16);transition:background .2s}
.pu [role=switch]::before{content:"";position:absolute;inset:-8px}
.pu [role=switch]::after{content:"";position:absolute;left:4px;top:4px;width:24px;height:24px;border-radius:50%;background:var(--text);transition:transform .2s}
.pu [role=switch]:checked{background:var(--acc)}.pu [role=switch]:checked::after{transform:translateX(24px)}
.pu ol{margin:0;padding:0;list-style:none;counter-reset:s;display:flex;flex-direction:column;gap:18px}
.pu li{position:relative;padding-left:42px;counter-increment:s}
.pu li::before{content:counter(s);position:absolute;left:0;top:-3px;width:28px;height:28px;border-radius:50%;background:rgba(255,255,255,.1);text-align:center;font-size:15px;line-height:28px}
.pu li .jv-reset{margin-top:12px}
.pu form{display:flex;gap:10px}.pu form .jv-reset{width:auto;padding:0 22px}
.pu input[type=password]{flex:1;min-width:0;height:52px;padding:0 18px;border:1px solid var(--edge);border-radius:26px;background:#1d0b0b;color:var(--text);font:inherit}
.pu progress{width:100%;height:8px;accent-color:var(--acc)}
.pu-check{display:flex;gap:16px;align-items:center;min-height:56px}.pu-check input{flex:none;width:24px;height:24px;accent-color:var(--acc)}
`;
