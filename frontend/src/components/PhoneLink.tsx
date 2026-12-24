import { useEffect, useMemo, useRef, useState } from 'react';
import { ScanLine, Sparkles, X } from 'lucide-react';
import { CLOVER_BASE, CLOVER_MODEL, cloudNames, isCloverBase, pcKeys, tryClover } from '../lib/brain';
import { readQr, type PhoneLink } from '../lib/phone';
import { linkCode, parseTailnetAddress, qr, readLinkCode } from '../lib/qr';
import { CAM_CSS, openCam } from './PhoneVision';

/** On the PC: the code the phone scans. Dark on white, with the quiet border readers need. */
export function LinkQr({ address, pairKey }: { address: string; pairKey: string }) {
  const path = useMemo(() => {
    try {
      return qr(linkCode(address, pairKey)).flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
    } catch {
      return ''; // a very long PC name: type it in instead
    }
  }, [address, pairKey]);
  if (!path) return null;
  return (
    <svg viewBox="0 0 45 45" role="img" aria-label="내 휴대폰을 연결하는 QR 코드" shapeRendering="crispEdges" style={{ width: 220, maxWidth: '100%', borderRadius: 12, background: '#fff' }}>
      <path d={path} fill="#000" />
    </svg>
  );
}

/** Validate a manually typed PC link using the same https + *.ts.net rule as the QR code. */
export function validateManualLink(addressRaw: string, keyRaw: string): { address: string; key: string } | { error: string } {
  const address = parseTailnetAddress(addressRaw);
  if (!address) return { error: 'PC에 보이는 https://…ts.net 주소를 입력하세요.' };
  const key = keyRaw.trim();
  if (!key) return { error: 'PC에 보이는 연결 키를 입력하세요.' };
  return { address, key };
}

/** On the phone: run alone, or linked to the PC. */
export function PhoneLinkSettings(p: {
  link: PhoneLink;
  linked: boolean;
  onChange: (l: PhoneLink) => void;
  onSave: (l: PhoneLink) => void;
  onScan: () => void;
  onSetup: () => void;
  onForget: () => void;
}) {
  const { link } = p;
  const paired = !!(link.address && link.key);
  const clouds = cloudNames(link);
  const pc = pcKeys();
  const hasPcKeys = (['nvidia', 'openrouter', 'google', 'claude', 'openai'] as const).some((k) => !!pc[k]) || !!pc.other;
  const [linkError, setLinkError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState('');
  const clover = isCloverBase(link.cloudBase);
  const testConnection = async () => {
    setTesting(true);
    setTestNote('확인 중…');
    const problem = await tryClover(link.cloudBase, link.cloudKey, link.cloudModel || CLOVER_MODEL);
    setTesting(false);
    setTestNote(problem || '연결됐어요. 구름 서버가 답했어요.');
  };
  const field = (k: 'address' | 'key' | 'cloudBase' | 'cloudKey' | 'cloudModel') => ({
    value: link[k],
    onChange: (e: { target: { value: string } }) => {
      if (k === 'address' || k === 'key') setLinkError('');
      p.onChange({ ...link, [k]: e.target.value });
    },
  });
  const saveManual = () => {
    const res = validateManualLink(link.address, link.key);
    if ('error' in res) return setLinkError(res.error);
    setLinkError('');
    p.onSave({ ...link, ...res });
  };
  return (
    <fieldset>
      <legend>구름 자비스 실행 방식</legend>
      <div className="ph-tabs pl-mode" role="group" aria-label="구름 자비스 실행 방식">
        <button aria-pressed={link.standalone} onClick={() => p.onSave({ ...link, standalone: true })}>단독 실행</button>
        <button aria-pressed={!link.standalone} onClick={() => p.onSave({ ...link, standalone: false })}>내 PC에 연결</button>
      </div>
      {link.standalone ? (
        <p className="jv-hint">이 휴대폰 하나로 구름 자비스가 동작해요.</p>
      ) : (
        <>
          <p className="jv-hint" role="status">
            {p.linked
              ? `${link.address.replace('https://', '')}에 연결됨. PC와 같은 두뇌·도구·대화를 써요.`
              : paired
                ? 'PC가 응답하지 않아서, 응답할 때까지는 이 휴대폰에서 동작해요.'
                : 'PC에서 구름 자비스를 연 뒤 설정 → 휴대폰 → 내 휴대폰 연결을 누르고, 보이는 코드를 스캔하세요.'}
          </p>
          <button className="jv-reset jv-go" onClick={p.onScan}>
            <ScanLine size={18} aria-hidden /> {paired ? '새 코드 스캔' : 'QR 코드 스캔'}
          </button>
          <details>
            <summary>직접 입력하기</summary>
            <label>
              PC 주소 (Tailscale)
              <input {...field('address')} placeholder="https://my-pc.tail1234.ts.net" autoCapitalize="none" />
            </label>
            <label>
              연결 키 (PC에서 확인)
              <input type="password" {...field('key')} />
            </label>
            <button className="jv-reset" onClick={saveManual}>저장하고 연결</button>
            {linkError && <p className="jv-hint" role="alert">{linkError}</p>}
          </details>
          {paired && <button className="jv-reset" onClick={p.onForget}>이 PC와 복사된 AI 키 잊기</button>}
        </>
      )}
      <p className="jv-hint">
        {clouds.length
          ? `PC 없이: ${clouds.join(', ')}${hasPcKeys ? ' (PC에서 복사한 키)' : ''}.`
          : 'PC 없이 쓰려면 무료 AI 키나 이 휴대폰의 Gemma, 또는 구름 서버 연결이 필요해요.'}
      </p>
      <button className="jv-reset jv-go" onClick={p.onSetup}><Sparkles size={18} aria-hidden /> 구름 자비스의 두뇌 설정</button>
      <details>
        <summary>구름(clover)·다른 AI 연결 (고급)</summary>
        <p className="jv-hint">
          구름 서버의 OpenAI 호환 창구로 연결해요. 주소는 <code>{CLOVER_BASE}</code>, 모델은 <code>{CLOVER_MODEL}</code>.
          <b>API 키(구름 열쇠)는 코드에 들어 있지 않으니 여기서 직접 입력하세요.</b> 키는 이 휴대폰에만 저장돼요.
        </p>
        <button
          className="jv-reset"
          onClick={() => {
            setTestNote('');
            p.onChange({ ...link, cloudBase: CLOVER_BASE, cloudModel: CLOVER_MODEL });
          }}
        >
          구름(clover) 프리셋 맞추기
        </button>
        <label>
          API 키 (구름 열쇠 · 직접 입력)
          <input type="password" {...field('cloudKey')} autoComplete="off" />
        </label>
        <label>
          모델
          <input {...field('cloudModel')} autoCapitalize="none" placeholder={CLOVER_MODEL} />
        </label>
        <label>
          API 주소
          <input {...field('cloudBase')} autoCapitalize="none" placeholder={CLOVER_BASE} />
        </label>
        <button className="jv-reset" onClick={() => (setTestNote(''), p.onSave(link))}>저장</button>
        <button className="jv-reset" disabled={testing || !link.cloudKey.trim()} onClick={() => void testConnection()}>
          {testing ? '확인 중…' : '연결 확인'}
        </button>
        {testNote && <p className="jv-hint" role="status">{testNote}</p>}
        <p className="jv-hint">
          {clover
            ? '구름 서버는 무료예요. 유료 설정 없이 바로 답해요.'
            : '다른 AI 주소라면 비용이 들 수 있어요. ‘두뇌 설정 → AI 키’에서 켜기 전에는 쓰지 않아요.'}
        </p>
      </details>
    </fieldset>
  );
}

/** On the phone: point the back camera at the PC's code. Links only after you say yes. */
export function PhoneScan({ onLink, onExit }: { onLink: (l: { address: string; key: string }) => void; onExit: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [found, setFound] = useState<{ address: string; key: string } | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (found) return;
    let dead = false;
    let stream: MediaStream | null = null;
    void (async () => {
      try {
        const s = await openCam('back');
        if (dead) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current!;
        v.srcObject = s;
        await v.play();
        while (!dead) {
          const text = await readQr(v);
          if (dead) return;
          if (text) {
            const l = readLinkCode(text);
            if (l) return setFound(l);
            setNote('구름 자비스 코드가 아니에요. PC에서: 설정 → 휴대폰 → 내 휴대폰 연결.');
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch (e) {
        if (!dead) setNote((e as Error).name === 'NotAllowedError' ? '카메라 권한이 필요해요. Android 설정 → 앱 → 구름 자비스 → 권한에서 허용하세요.' : '스캐너를 시작하지 못했어요. “직접 입력하기”를 눌러 주세요.');
      }
    })();
    return () => {
      dead = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [found]);

  return (
    <div className="pv pl-scan" role="dialog" aria-label="PC의 코드 스캔">
      <video ref={video} className="pv-cam" muted playsInline />
      <div className="pv-frame" aria-hidden><i /><i /><i /><i /></div>
      <header className="pv-top">
        <button className="ph-ico" onClick={onExit} aria-label="스캐너 닫기"><X size={24} /></button>
        <b>PC의 코드를 스캔하세요</b>
      </header>
      {found ? (
        <section className="pl-ask" role="alertdialog" aria-label="이 휴대폰을 연결할까요?">
          <h3>이 PC에 연결할까요?</h3>
          <p>{found.address.replace('https://', '')}</p>
          <p>구름 자비스가 이 PC의 두뇌와 도구를 쓰고 대화를 함께 쓰며, PC의 AI 키를 이 휴대폰으로 복사합니다. 내 PC일 때만 ‘예’를 누르세요.</p>
          <button className="jv-reset jv-go" onClick={() => onLink(found)}>네, 연결해요</button>
          <button className="jv-reset" onClick={onExit}>아니요</button>
        </section>
      ) : (
        note && <p className="pv-note" role="status">{note}</p>
      )}
      <style>{CAM_CSS + CSS}</style>
    </div>
  );
}

const CSS = `
.pl-scan{z-index:12}
.pl-scan .pv-top{min-height:56px;font-weight:500;font-size:17px}
.pl-scan .pv-frame{inset:0;margin:auto;width:70vw;height:70vw;max-width:340px;max-height:340px}
.pl-ask{position:absolute;left:14px;right:14px;bottom:max(env(safe-area-inset-bottom),14px);z-index:4;display:flex;flex-direction:column;gap:12px;padding:24px;border-radius:32px;background:#1d0b0b;color:var(--text)}
.pl-ask h3{margin:0;font-size:24px;font-weight:400;letter-spacing:-.02em}
.pl-ask p{margin:0;line-height:1.45;overflow-wrap:anywhere}.pl-ask p+p{color:var(--muted)}
.pl-ask .jv-reset{height:52px;border-radius:26px;border:1px solid var(--edge);background:none;color:var(--text);font:500 16px "Geist Variable",sans-serif}
`;
