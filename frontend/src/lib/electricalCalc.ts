/**
 * 화이트박스 전기기기·전기기사 공식 계산기 — AI 없이 기기 안에서 즉시, 정확하게.
 *
 * 정형 계산(옴의 법칙·전력·변압기·유도전동기·임피던스·전력량)은 규칙으로 답이 하나로 정해지므로
 * 모델의 추측(환각)에 맡기지 않고 코드로 계산한다. 0.01초, 서버 호출 0회, 무료.
 *
 * 출력은 시험 풀이와 같은 순서: 공식 → 대입 → 최종 답(단위). 음성(TTS)에는 최종 답 한 줄만.
 * 묻는 값이 여럿이거나 값이 모자라거나 서술형 설명 문제면 null 을 돌려 AI 문제 풀이 모드로 넘긴다.
 */

export type ElecCalcResult = {
  topic: string; // 'ohm' | 'power' | 'transformer' | 'motor' | 'impedance' | 'energy' | 'bill' | 'pf'
  text: string; // 화면용: 공식 / 대입 / 최종 답
  speech: string; // 음성용: 최종 답 한 줄
  value: number;
  unit: string;
};

type Dim = 'V' | 'A' | 'Ω' | 'W' | 'VA' | 'var' | 'Hz' | 'H' | 'rpm' | '%' | 'kWh' | 'h' | 'won' | 'poles';

type Slot =
  | 'V' | 'I' | 'R' | 'X' | 'XL' | 'Z' | 'L' | 'f' | 'poles'
  | 'Ns' | 'N' | 'slip' | 'P' | 'Q' | 'S' | 'pf'
  | 'V1' | 'V2' | 'I1' | 'I2' | 'N1' | 'N2' | 'a'
  | 'E' | 'hours' | 'price';

type Ask = Slot | 'bill';

type Solution = { topic: string; text: string; speech: string; value: number; unit: string };

const SLOT_DIM: Record<Slot, Dim | 'none'> = {
  V: 'V', I: 'A', R: 'Ω', X: 'Ω', XL: 'Ω', Z: 'Ω', L: 'H', f: 'Hz', poles: 'poles',
  Ns: 'rpm', N: 'rpm', slip: '%', P: 'W', Q: 'var', S: 'VA', pf: 'none',
  V1: 'V', V2: 'V', I1: 'A', I2: 'A', N1: 'none', N2: 'none', a: 'none',
  E: 'kWh', hours: 'h', price: 'won',
};

// 단위 → 차원과 기준 단위 환산 계수. 긴 토큰을 먼저 둔다(kvar > kva > var > va, kwh > kw …).
const UNITS: Array<[string, Dim, number]> = [
  ['kwh', 'kWh', 1], ['wh', 'kWh', 0.001],
  ['kvar', 'var', 1000], ['kva', 'VA', 1000], ['var', 'var', 1], ['va', 'VA', 1],
  ['kv', 'V', 1000], ['mv', 'V', 0.001], ['v', 'V', 1], ['볼트', 'V', 1],
  ['ka', 'A', 1000], ['ma', 'A', 0.001], ['a', 'A', 1], ['암페어', 'A', 1],
  ['mw', 'W', 1e6], ['kw', 'W', 1000], ['w', 'W', 1], ['와트', 'W', 1],
  ['kΩ', 'Ω', 1000], ['mΩ', 'Ω', 0.001], ['Ω', 'Ω', 1], ['옴', 'Ω', 1], ['ohm', 'Ω', 1],
  ['khz', 'Hz', 1000], ['hz', 'Hz', 1], ['헤르츠', 'Hz', 1],
  ['mh', 'H', 0.001], ['헨리', 'H', 1], ['h', 'H', 1],
  ['rpm', 'rpm', 1], ['회전', 'rpm', 1],
  ['퍼센트', '%', 1], ['프로', '%', 1], ['%', '%', 1],
  ['시간', 'h', 1],
  ['원', 'won', 1],
  ['극', 'poles', 1],
];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A unit token must not eat the start of a longer Korean word: "회전수" is a word, not "회전" + "수";
// "극수" is not "극" + "수". Korean particles after a unit ("10시간이고", "4극짜리") stay allowed.
// Latin/Ω units must not run on into another Latin letter ("10kVA" is kva, not kv + a).
const unitEnd = (u: string): string => {
  if (u === '%') return '';
  if (/[a-zΩ]/.test(u)) return '(?![a-z])';
  if (u === '회전') return '(?!수|자|력|기)';
  if (u === '극') return '(?!수|성)';
  if (u === '프로') return '(?!그램|젝트|세스|토|그)';
  return '';
};
const UNIT_ALT = UNITS.map(([u]) => `${escapeRe(u)}${unitEnd(u)}`).join('|');
const NUM = String.raw`(\d+(?:\.\d+)?)`;
// 숫자 + 단위 (단위 없는 맨 숫자는 여기서 잡지 않는다)
const UNIT_NUM_RE = new RegExp(`${NUM}\\s*(${UNIT_ALT})`, 'gu');
// 라벨과 숫자 사이의 조사·기호: "전압은 220V", "저항이 10옴", "역률: 0.8" …
const FILL = String.raw`\s*(?:(?:은|는|이|가|을|를|의|값은|값이|값|수|란|에는|에서)\s*)*(?:[:=＝]\s*)?(?:약\s*)?`;

// 라벨(값의 이름) → 자리. 긴 라벨을 먼저 소비하도록 길이 내림차순으로 정렬한다.
const LABELS: Array<[string, Slot]> = [
  ['1차 권선수', 'N1'], ['1차측 권수', 'N1'], ['1차 권수', 'N1'], ['1차 코일 권수', 'N1'],
  ['2차 권선수', 'N2'], ['2차측 권수', 'N2'], ['2차 권수', 'N2'], ['2차 코일 권수', 'N2'],
  ['권수비', 'a'], ['변압비', 'a'], ['권선비', 'a'],
  ['1차측 전압', 'V1'], ['1차 전압', 'V1'], ['2차측 전압', 'V2'], ['2차 전압', 'V2'],
  ['1차측 전류', 'I1'], ['1차 전류', 'I1'], ['2차측 전류', 'I2'], ['2차 전류', 'I2'],
  ['동기 회전수', 'Ns'], ['동기회전수', 'Ns'], ['동기 속도', 'Ns'], ['동기속도', 'Ns'],
  ['정격 회전수', 'N'], ['회전자 속도', 'N'], ['회전자속도', 'N'], ['회전 속도', 'N'], ['회전속도', 'N'], ['회전수', 'N'],
  ['슬립률', 'slip'], ['슬립', 'slip'],
  ['극 수', 'poles'], ['극수', 'poles'],
  ['주파수', 'f'],
  ['유도 리액턴스', 'XL'], ['유도리액턴스', 'XL'],
  ['리액턴스', 'X'],
  ['임피던스', 'Z'],
  ['저항', 'R'],
  ['인덕턴스', 'L'],
  ['유효 전력', 'P'], ['유효전력', 'P'],
  ['무효 전력', 'Q'], ['무효전력', 'Q'],
  ['피상 전력', 'S'], ['피상전력', 'S'],
  ['전력량', 'E'],
  ['kwh당', 'price'], ['1kwh당', 'price'], ['단가', 'price'],
  ['역률', 'pf'], ['cos θ', 'pf'], ['cosθ', 'pf'], ['cos 세타', 'pf'], ['cos세타', 'pf'],
  ['전력', 'P'],
  ['전압', 'V'],
  ['전류', 'I'],
].sort((x, y) => y[0].length - x[0].length) as Array<[string, Slot]>;

// 묻는 값(값 없이 남은 낱말) → 자리. "동기 회전수"를 "회전수"보다 먼저, "유효전력"을 "전력"보다 먼저 본다.
const ASKS: Array<[string, Ask]> = [
  [String.raw`1차\s*(?:측\s*)?전류`, 'I1'],
  [String.raw`2차\s*(?:측\s*)?전류`, 'I2'],
  [String.raw`1차\s*(?:측\s*)?전압`, 'V1'],
  [String.raw`2차\s*(?:측\s*)?전압`, 'V2'],
  ['권수비|변압비|권선비', 'a'],
  [String.raw`동기\s*(?:속도|회전수)`, 'Ns'],
  [String.raw`유도\s*리액턴스`, 'XL'],
  [String.raw`회전자\s*속도|회전\s*속도|회전수`, 'N'],
  ['슬립률|슬립', 'slip'],
  [String.raw`극\s*수`, 'poles'],
  ['주파수', 'f'],
  ['인덕턴스', 'L'],
  ['임피던스', 'Z'],
  ['리액턴스', 'X'],
  ['저항', 'R'],
  [String.raw`유효\s*전력`, 'P'],
  [String.raw`무효\s*전력`, 'Q'],
  [String.raw`피상\s*전력`, 'S'],
  ['전력량', 'E'],
  [String.raw`전기\s*요금|요금`, 'bill'],
  [String.raw`역률|cos\s*θ|cos\s*세타`, 'pf'],
  ['전력', 'P'],
  ['전압', 'V'],
  ['전류', 'I'],
];

// 계산이 아니라 개념·설명을 묻는 말이면 AI로 넘긴다.
const NOT_A_CALC = /왜|이유|원리|뜻|의미|정의|차이|설명|종류|유래|큰|작은|비교|어느|무엇|뭐가|뭐야|뭔가/;

/** 소문자화·기호 정리. Ω는 소문자화하면 ω가 되므로 되돌린다. */
function normalize(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/ω/g, 'Ω')
    .replace(/[?!.,~…]+$/g, '')
    .replace(/^(?:구름아|자비스|헤이|hey|혹시)[,\s]+/i, '')
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/\s+/g, ' ');
}

function readUnit(tok: string): { dim: Dim; factor: number } | null {
  const hit = UNITS.find(([u]) => u === tok);
  return hit ? { dim: hit[1], factor: hit[2] } : null;
}

function labelRe(label: string): RegExp {
  const pat = label.split(/\s+/).map(escapeRe).join(String.raw`\s*`);
  return new RegExp(`${pat}${FILL}${NUM}(?:\\s*(${UNIT_ALT}))?`, 'gu');
}

/** 라벨 뒤 숫자 하나를 자리에 넣는다. 단위가 그 자리와 맞지 않으면 false. */
function assignLabel(slot: Slot, n: number, u: { dim: Dim; factor: number } | null, put: (slot: Slot, v: number) => void): boolean {
  if (slot === 'P') {
    // "전력 2kW" → 유효전력, "전력 10kVA" → 피상전력, "전력 6kvar" → 무효전력
    if (!u) { put('P', n); return true; }
    if (u.dim === 'W') { put('P', n * u.factor); return true; }
    if (u.dim === 'VA') { put('S', n * u.factor); return true; }
    if (u.dim === 'var') { put('Q', n * u.factor); return true; }
    return false;
  }
  if (slot === 'pf') {
    if (u) {
      if (u.dim !== '%') return false;
      put('pf', (n * u.factor) / 100);
      return true;
    }
    put('pf', n > 1 ? n / 100 : n); // "역률 80" = 80%, "역률 0.8" = 0.8
    return true;
  }
  if (slot === 'slip') {
    if (u) {
      if (u.dim !== '%') return false;
      put('slip', (n * u.factor) / 100);
      return true;
    }
    put('slip', n >= 1 ? n / 100 : n); // "슬립 5" = 5%, "슬립 0.05" = 0.05
    return true;
  }
  const dim = SLOT_DIM[slot];
  if (u) {
    if (dim === 'none' || u.dim !== dim) return false;
    put(slot, n * u.factor);
    return true;
  }
  put(slot, n); // 단위를 말하지 않은 라벨은 그 자리의 기준 단위로 본다(동기속도 1800 → rpm)
  return true;
}

function findAsks(work: string): Ask[] {
  let w = work;
  const out: Ask[] = [];
  for (const [src, slot] of ASKS) {
    const re = new RegExp(src, 'gu');
    if (!re.test(w)) continue;
    out.push(slot);
    w = w.replace(new RegExp(src, 'gu'), (m) => ' '.repeat(m.length));
  }
  return out;
}

// ------------------------------------------------------------------ formatting

function num(n: number, sig = 4): string {
  if (!Number.isFinite(n)) return 'NaN';
  const r = Number(n.toPrecision(sig));
  return String(Object.is(r, -0) ? 0 : r);
}

const comma = (s: string): string => {
  const [a, b] = s.split('.');
  const sign = a.startsWith('-') ? '-' : '';
  const digits = sign ? a.slice(1) : a;
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${b ? `.${b}` : ''}`;
};

const hasBatchim = (s: string): boolean => {
  if (!s) return false;
  const c = s.charCodeAt(s.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
};

const SPOKEN: Record<string, string> = {
  V: '볼트', A: '암페어', Ω: '옴', W: '와트', kW: '킬로와트', VA: '볼트암페어', kVA: '킬로볼트암페어',
  var: '바르', kvar: '킬로바르', Hz: '헤르츠', rpm: '알피엠', H: '헨리', kWh: '킬로와트시', 원: '원', '%': '퍼센트', 극: '극',
};

/** "전류는 22암페어예요." — 최종 답 한 줄, 조사와 서술어까지 맞춰 읽기 좋게. */
function say(label: string, n: string, unit: string): string {
  const spoken = SPOKEN[unit] ?? '';
  const tail = `${n}${spoken}`;
  return `${label}${hasBatchim(label) ? '은' : '는'} ${tail}${hasBatchim(tail) ? '이에요.' : '예요.'}`;
}

const pwr = (w: number): { n: string; u: string } => (Math.abs(w) >= 1000 ? { n: num(w / 1000), u: 'kW' } : { n: num(w), u: 'W' });
const app = (va: number): { n: string; u: string } => (Math.abs(va) >= 1000 ? { n: num(va / 1000), u: 'kVA' } : { n: num(va), u: 'VA' });
const rea = (q: number): { n: string; u: string } => (Math.abs(q) >= 1000 ? { n: num(q / 1000), u: 'kvar' } : { n: num(q), u: 'var' });

const make = (topic: string, formula: string, sub: string, val: { n: string; u: string } | string, speech: string, value: number): Solution => {
  const v = typeof val === 'string' ? val : `${val.n} ${val.u}`;
  const unit = typeof val === 'string' ? '' : val.u;
  return { topic, text: `공식: ${formula}\n대입: ${sub}\n최종 답: ${v}`, speech, value, unit };
};

// ------------------------------------------------------------------ resolve

type Get = (slot: Slot) => number | undefined;

function resolve(ask: Ask, g: Get, phase: 1 | 3): Solution | null {
  const V = g('V'), I = g('I'), R = g('R'), X = g('X'), XL = g('XL'), Z = g('Z'), L = g('L');
  const f = g('f'), poles = g('poles'), Ns = g('Ns'), N = g('N'), slip = g('slip');
  const P = g('P'), Q = g('Q'), S = g('S'), pf = g('pf');
  const V1 = g('V1'), V2 = g('V2'), I1 = g('I1'), I2 = g('I2'), N1 = g('N1'), N2 = g('N2'), a = g('a');
  const E = g('E'), hours = g('hours'), price = g('price');
  const three = phase === 3;
  const S3 = Math.sqrt(3);

  const Vd = (x: number) => `${num(x)} V`;
  const Ad = (x: number) => `${num(x)} A`;
  const Od = (x: number) => `${num(x)} Ω`;
  const Wd = (x: number) => { const p = pwr(x); return `${p.n} ${p.u}`; };
  const Sd = (x: number) => { const s = app(x); return `${s.n} ${s.u}`; };
  const Qd = (x: number) => { const q = rea(x); return `${q.n} ${q.u}`; };

  // ---- 옴의 법칙 / 전류·전압·저항
  if (ask === 'I') {
    if (V != null && R != null && P != null) return null; // 경로가 둘이면 애매 → AI
    if (V != null && R != null) {
      const x = V / R;
      return make('ohm', 'I = V / R', `I = ${Vd(V)} / ${Od(R)}`, { n: num(x), u: 'A' }, say('전류', num(x), 'A'), x);
    }
    if (V != null && P != null) {
      if (three) {
        if (pf == null) return null;
        const x = P / (S3 * V * pf);
        return make('power', 'I = P / (√3 × V × cosθ)', `I = ${Wd(P)} / (√3 × ${Vd(V)} × ${num(pf)})`, { n: num(x), u: 'A' }, say('전류', num(x), 'A'), x);
      }
      const x = pf != null ? P / (V * pf) : P / V;
      const formula = pf != null ? 'I = P / (V × cosθ)' : 'I = P / V';
      const sub = pf != null ? `I = ${Wd(P)} / (${Vd(V)} × ${num(pf)})` : `I = ${Wd(P)} / ${Vd(V)}`;
      return make('power', formula, sub, { n: num(x), u: 'A' }, say('전류', num(x), 'A'), x);
    }
    if (V != null && S != null) {
      const x = three ? S / (S3 * V) : S / V;
      return make('power', three ? 'I = S / (√3 × V)' : 'I = S / V', `I = ${Sd(S)} / ${three ? `(√3 × ${Vd(V)})` : Vd(V)}`, { n: num(x), u: 'A' }, say('전류', num(x), 'A'), x);
    }
    return null;
  }

  if (ask === 'V') {
    if (I != null && R != null && P != null) return null;
    if (I != null && R != null) {
      const x = I * R;
      return make('ohm', 'V = I × R', `V = ${Ad(I)} × ${Od(R)}`, { n: num(x), u: 'V' }, say('전압', num(x), 'V'), x);
    }
    if (I != null && P != null) {
      if (three) {
        if (pf == null) return null;
        const x = P / (S3 * I * pf);
        return make('power', 'V = P / (√3 × I × cosθ)', `V = ${Wd(P)} / (√3 × ${Ad(I)} × ${num(pf)})`, { n: num(x), u: 'V' }, say('전압', num(x), 'V'), x);
      }
      const x = pf != null ? P / (I * pf) : P / I;
      return make('power', pf != null ? 'V = P / (I × cosθ)' : 'V = P / I', pf != null ? `V = ${Wd(P)} / (${Ad(I)} × ${num(pf)})` : `V = ${Wd(P)} / ${Ad(I)}`, { n: num(x), u: 'V' }, say('전압', num(x), 'V'), x);
    }
    if (I != null && S != null) {
      const x = three ? S / (S3 * I) : S / I;
      return make('power', three ? 'V = S / (√3 × I)' : 'V = S / I', `V = ${Sd(S)} / ${three ? `(√3 × ${Ad(I)})` : Ad(I)}`, { n: num(x), u: 'V' }, say('전압', num(x), 'V'), x);
    }
    if (P != null && R != null) {
      const x = Math.sqrt(P * R);
      return make('power', 'V = √(P × R)', `V = √(${Wd(P)} × ${Od(R)})`, { n: num(x), u: 'V' }, say('전압', num(x), 'V'), x);
    }
    return null;
  }

  if (ask === 'R') {
    if (V != null && I != null) {
      const x = V / I;
      return make('ohm', 'R = V / I', `R = ${Vd(V)} / ${Ad(I)}`, { n: num(x), u: 'Ω' }, say('저항', num(x), 'Ω'), x);
    }
    if (Z != null && (X != null || XL != null) && !(X != null && XL != null)) {
      const xr = (X ?? XL) as number;
      const t = Z * Z - xr * xr;
      if (t < 0) return null;
      const x = Math.sqrt(t);
      const sym = X != null ? 'X' : 'XL';
      return make('impedance', `R = √(Z² − ${sym}²)`, `R = √(${Od(Z)}² − ${Od(xr)}²)`, { n: num(x), u: 'Ω' }, say('저항', num(x), 'Ω'), x);
    }
    return null;
  }

  // ---- 전력 (단상 P = VI / 3상 P = √3 VI cosθ, 피상 S, 무효 Q)
  if (ask === 'P' || ask === 'S' || ask === 'Q') {
    if (ask === 'P') {
      if (V != null && I != null) {
        if (three) {
          if (pf == null) return null; // 3상 전력은 역률이 있어야 유효전력
          const x = S3 * V * I * pf;
          return make('power', 'P = √3 × V × I × cosθ', `P = √3 × ${Vd(V)} × ${Ad(I)} × ${num(pf)}`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
        }
        if (pf != null) {
          const x = V * I * pf;
          return make('power', 'P = V × I × cosθ', `P = ${Vd(V)} × ${Ad(I)} × ${num(pf)}`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
        }
        const x = V * I;
        return make('power', 'P = V × I', `P = ${Vd(V)} × ${Ad(I)}`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
      }
      if (three) {
        if (S != null && pf != null) {
          const x = S * pf;
          return make('power', 'P = S × cosθ', `P = ${Sd(S)} × ${num(pf)}`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
        }
        if (S != null && Q != null) {
          const t = S * S - Q * Q;
          if (t < 0) return null;
          const x = Math.sqrt(t);
          return make('power', 'P = √(S² − Q²)', `P = √(${Sd(S)}² − ${Qd(Q)}²)`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
        }
        return null;
      }
      if (I != null && R != null) {
        const x = I * I * R;
        return make('power', 'P = I² × R', `P = (${Ad(I)})² × ${Od(R)}`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
      }
      if (V != null && R != null) {
        const x = (V * V) / R;
        return make('power', 'P = V² / R', `P = (${Vd(V)})² / ${Od(R)}`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
      }
      if (S != null && pf != null) {
        const x = S * pf;
        return make('power', 'P = S × cosθ', `P = ${Sd(S)} × ${num(pf)}`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
      }
      if (S != null && Q != null) {
        const t = S * S - Q * Q;
        if (t < 0) return null;
        const x = Math.sqrt(t);
        return make('power', 'P = √(S² − Q²)', `P = √(${Sd(S)}² − ${Qd(Q)}²)`, pwr(x), say('유효전력', pwr(x).n, pwr(x).u), x);
      }
      return null;
    }

    if (ask === 'S') {
      if (P != null && Q != null) {
        const x = Math.sqrt(P * P + Q * Q);
        return make('power', 'S = √(P² + Q²)', `S = √(${Wd(P)}² + ${Qd(Q)}²)`, app(x), say('피상전력', app(x).n, app(x).u), x);
      }
      if (V != null && I != null) {
        const x = three ? S3 * V * I : V * I;
        const formula = three ? 'S = √3 × V × I' : 'S = V × I';
        const sub = three ? `S = √3 × ${Vd(V)} × ${Ad(I)}` : `S = ${Vd(V)} × ${Ad(I)}`;
        return make('power', formula, sub, app(x), say('피상전력', app(x).n, app(x).u), x);
      }
      if (P != null && pf != null) {
        if (pf <= 0) return null;
        const x = P / pf;
        return make('power', 'S = P / cosθ', `S = ${Wd(P)} / ${num(pf)}`, app(x), say('피상전력', app(x).n, app(x).u), x);
      }
      return null;
    }

    // ask === 'Q'
    if (P != null && S != null) {
      const t = S * S - P * P;
      if (t < 0) return null;
      const x = Math.sqrt(t);
      return make('power', 'Q = √(S² − P²)', `Q = √(${Sd(S)}² − ${Wd(P)}²)`, rea(x), say('무효전력', rea(x).n, rea(x).u), x);
    }
    if (S != null && pf != null) {
      if (pf > 1) return null;
      const x = S * Math.sqrt(1 - pf * pf);
      return make('power', 'Q = S × sinθ = S × √(1 − cos²θ)', `Q = ${Sd(S)} × √(1 − ${num(pf)}²)`, rea(x), say('무효전력', rea(x).n, rea(x).u), x);
    }
    if (V != null && I != null && pf != null) {
      if (pf > 1) return null;
      const x = (three ? S3 : 1) * V * I * Math.sqrt(1 - pf * pf);
      return make('power', three ? 'Q = √3 × V × I × sinθ' : 'Q = V × I × sinθ', `${three ? 'Q = √3 × ' : 'Q = '}${Vd(V)} × ${Ad(I)} × √(1 − ${num(pf)}²)`, rea(x), say('무효전력', rea(x).n, rea(x).u), x);
    }
    return null;
  }

  if (ask === 'pf') {
    let x: number | null = null;
    let formula = '';
    let sub = '';
    if (P != null && S != null) {
      x = P / S;
      formula = 'cosθ = P / S';
      sub = `cosθ = ${Wd(P)} / ${Sd(S)}`;
    } else if (P != null && Q != null) {
      const s = Math.sqrt(P * P + Q * Q);
      x = P / s;
      formula = 'cosθ = P / √(P² + Q²)';
      sub = `cosθ = ${Wd(P)} / √(${Wd(P)}² + ${Qd(Q)}²)`;
    } else if (S != null && Q != null) {
      const t = S * S - Q * Q;
      if (t < 0) return null;
      x = Math.sqrt(t) / S;
      formula = 'cosθ = √(S² − Q²) / S';
      sub = `cosθ = √(${Sd(S)}² − ${Qd(Q)}²) / ${Sd(S)}`;
    } else if (V != null && I != null && P != null) {
      const s = (three ? S3 : 1) * V * I;
      x = P / s;
      formula = three ? 'cosθ = P / (√3 × V × I)' : 'cosθ = P / (V × I)';
      sub = three ? `cosθ = ${Wd(P)} / (√3 × ${Vd(V)} × ${Ad(I)})` : `cosθ = ${Wd(P)} / (${Vd(V)} × ${Ad(I)})`;
    }
    if (x == null || !(x > 0) || x > 1.0000001) return null;
    const v = Math.min(x, 1);
    const pct = num(v * 100);
    return make('pf', formula, sub, `${num(v)} (${pct}%)`, `역률은 ${num(v)}, ${pct}퍼센트예요.`, v);
  }

  // ---- 변압기: a = N1/N2 = V1/V2 = I2/I1
  if (ask === 'a') {
    let x: number | null = null, formula = '', sub = '';
    if (N1 != null && N2 != null) { x = N1 / N2; formula = 'a = N1 / N2'; sub = `a = ${num(N1)} / ${num(N2)}`; }
    else if (V1 != null && V2 != null) { x = V1 / V2; formula = 'a = V1 / V2'; sub = `a = ${Vd(V1)} / ${Vd(V2)}`; }
    else if (I1 != null && I2 != null) { x = I2 / I1; formula = 'a = I2 / I1'; sub = `a = ${Ad(I2)} / ${Ad(I1)}`; }
    if (x == null) return null;
    return make('transformer', formula, sub, num(x), say('권수비', num(x), ''), x);
  }

  if (ask === 'V2') {
    if (V1 != null && a != null) {
      const x = V1 / a;
      return make('transformer', 'V2 = V1 / a', `V2 = ${Vd(V1)} / ${num(a)}`, { n: num(x), u: 'V' }, say('2차 전압', num(x), 'V'), x);
    }
    if (V1 != null && N1 != null && N2 != null) {
      const x = (V1 * N2) / N1;
      return make('transformer', 'V2 = V1 × (N2 / N1)', `V2 = ${Vd(V1)} × (${num(N2)} / ${num(N1)})`, { n: num(x), u: 'V' }, say('2차 전압', num(x), 'V'), x);
    }
    if (V1 != null && I1 != null && I2 != null) {
      const x = (V1 * I1) / I2;
      return make('transformer', 'V2 = V1 × (I1 / I2)', `V2 = ${Vd(V1)} × (${Ad(I1)} / ${Ad(I2)})`, { n: num(x), u: 'V' }, say('2차 전압', num(x), 'V'), x);
    }
    return null;
  }

  if (ask === 'V1') {
    if (V2 != null && a != null) {
      const x = V2 * a;
      return make('transformer', 'V1 = V2 × a', `V1 = ${Vd(V2)} × ${num(a)}`, { n: num(x), u: 'V' }, say('1차 전압', num(x), 'V'), x);
    }
    if (V2 != null && N1 != null && N2 != null) {
      const x = (V2 * N1) / N2;
      return make('transformer', 'V1 = V2 × (N1 / N2)', `V1 = ${Vd(V2)} × (${num(N1)} / ${num(N2)})`, { n: num(x), u: 'V' }, say('1차 전압', num(x), 'V'), x);
    }
    return null;
  }

  if (ask === 'I2') {
    if (I1 != null && a != null) {
      const x = a * I1;
      return make('transformer', 'I2 = a × I1', `I2 = ${num(a)} × ${Ad(I1)}`, { n: num(x), u: 'A' }, say('2차 전류', num(x), 'A'), x);
    }
    if (I1 != null && V1 != null && V2 != null) {
      const x = (I1 * V1) / V2;
      return make('transformer', 'I2 = I1 × (V1 / V2)', `I2 = ${Ad(I1)} × (${Vd(V1)} / ${Vd(V2)})`, { n: num(x), u: 'A' }, say('2차 전류', num(x), 'A'), x);
    }
    if (I1 != null && N1 != null && N2 != null) {
      const x = (I1 * N1) / N2;
      return make('transformer', 'I2 = I1 × (N1 / N2)', `I2 = ${Ad(I1)} × (${num(N1)} / ${num(N2)})`, { n: num(x), u: 'A' }, say('2차 전류', num(x), 'A'), x);
    }
    return null;
  }

  if (ask === 'I1') {
    if (I2 != null && a != null) {
      const x = I2 / a;
      return make('transformer', 'I1 = I2 / a', `I1 = ${Ad(I2)} / ${num(a)}`, { n: num(x), u: 'A' }, say('1차 전류', num(x), 'A'), x);
    }
    if (I2 != null && V1 != null && V2 != null) {
      const x = (I2 * V2) / V1;
      return make('transformer', 'I1 = I2 × (V2 / V1)', `I1 = ${Ad(I2)} × (${Vd(V2)} / ${Vd(V1)})`, { n: num(x), u: 'A' }, say('1차 전류', num(x), 'A'), x);
    }
    if (I2 != null && N1 != null && N2 != null) {
      const x = (I2 * N2) / N1;
      return make('transformer', 'I1 = I2 × (N2 / N1)', `I1 = ${Ad(I2)} × (${num(N2)} / ${num(N1)})`, { n: num(x), u: 'A' }, say('1차 전류', num(x), 'A'), x);
    }
    return null;
  }

  // ---- 유도전동기: Ns = 120f/P, s = (Ns − N)/Ns, N = Ns(1 − s)
  if (ask === 'Ns') {
    if (f != null && poles != null && poles > 0) {
      const x = (120 * f) / poles;
      return make('motor', 'Ns = 120f / P  (P: 극수)', `Ns = 120 × ${num(f)} Hz / ${num(poles)}`, { n: num(x), u: 'rpm' }, say('동기속도', num(x), 'rpm'), x);
    }
    if (N != null && slip != null && slip < 1) {
      const x = N / (1 - slip);
      return make('motor', 'Ns = N / (1 − s)', `Ns = ${num(N)} rpm / (1 − ${num(slip)})`, { n: num(x), u: 'rpm' }, say('동기속도', num(x), 'rpm'), x);
    }
    return null;
  }

  if (ask === 'N') {
    if (Ns != null && slip != null) {
      if (slip >= 1) return null;
      const x = Ns * (1 - slip);
      return make('motor', 'N = Ns × (1 − s)', `N = ${num(Ns)} rpm × (1 − ${num(slip)})`, { n: num(x), u: 'rpm' }, say('회전수', num(x), 'rpm'), x);
    }
    if (f != null && poles != null && slip != null && poles > 0 && slip < 1) {
      const ns = (120 * f) / poles;
      const x = ns * (1 - slip);
      return make('motor', 'Ns = 120f / P,  N = Ns × (1 − s)', `Ns = 120 × ${num(f)} Hz / ${num(poles)} = ${num(ns)} rpm,  N = ${num(ns)} × (1 − ${num(slip)})`, { n: num(x), u: 'rpm' }, say('회전수', num(x), 'rpm'), x);
    }
    return null;
  }

  if (ask === 'slip') {
    let ns = Ns ?? null;
    if (ns == null && f != null && poles != null && poles > 0) ns = (120 * f) / poles;
    if (ns != null && N != null) {
      if (ns <= 0) return null;
      const s = (ns - N) / ns;
      if (s < 0 || s >= 1) return null;
      const pct = num(s * 100);
      return make('motor', 's = (Ns − N) / Ns', `s = (${num(ns)} − ${num(N)}) / ${num(ns)}`, { n: pct, u: '%' }, say('슬립', pct, '%'), s);
    }
    return null;
  }

  if (ask === 'poles') {
    if (f != null && Ns != null && Ns > 0) {
      const p = (120 * f) / Ns;
      if (Math.abs(p - Math.round(p)) > 1e-6) return null;
      const x = Math.round(p);
      return make('motor', 'P = 120f / Ns', `P = 120 × ${num(f)} Hz / ${num(Ns)} rpm`, { n: num(x), u: '극' }, say('극수', num(x), '극'), x);
    }
    return null;
  }

  if (ask === 'f') {
    if (poles != null && Ns != null) {
      const x = (Ns * poles) / 120;
      return make('motor', 'f = Ns × P / 120', `f = ${num(Ns)} rpm × ${num(poles)} / 120`, { n: num(x), u: 'Hz' }, say('주파수', num(x), 'Hz'), x);
    }
    return null;
  }

  // ---- 임피던스 · 리액턴스 · 유도리액턴스 · 인덕턴스
  if (ask === 'Z') {
    if (X != null && XL != null) return null;
    const xr = X ?? XL;
    if (R != null && xr != null) {
      const x = Math.sqrt(R * R + xr * xr);
      const sym = X != null ? 'X' : 'XL';
      return make('impedance', `Z = √(R² + ${sym}²)`, `Z = √(${Od(R)}² + ${Od(xr)}²)`, { n: num(x), u: 'Ω' }, say('임피던스', num(x), 'Ω'), x);
    }
    return null;
  }

  if (ask === 'X') {
    if (Z != null && R != null) {
      const t = Z * Z - R * R;
      if (t < 0) return null;
      const x = Math.sqrt(t);
      return make('impedance', 'X = √(Z² − R²)', `X = √(${Od(Z)}² − ${Od(R)}²)`, { n: num(x), u: 'Ω' }, say('리액턴스', num(x), 'Ω'), x);
    }
    return null;
  }

  if (ask === 'XL') {
    if (f != null && L != null) {
      const x = 2 * Math.PI * f * L;
      return make('impedance', 'XL = 2πfL', `XL = 2 × π × ${num(f)} Hz × ${num(L)} H`, { n: num(x), u: 'Ω' }, say('유도리액턴스', num(x), 'Ω'), x);
    }
    return null;
  }

  if (ask === 'L') {
    if (XL != null && f != null && f > 0) {
      const x = XL / (2 * Math.PI * f);
      return make('impedance', 'L = XL / (2πf)', `L = ${Od(XL)} / (2 × π × ${num(f)} Hz)`, { n: num(x), u: 'H' }, say('인덕턴스', num(x), 'H'), x);
    }
    return null;
  }

  // ---- 전력량 · 전기요금
  if (ask === 'E') {
    if (P != null && hours != null) {
      const x = (P * hours) / 1000;
      return make('energy', '전력량 = P × t', `전력량 = ${Wd(P)} × ${num(hours)} h`, { n: num(x), u: 'kWh' }, say('전력량', num(x), 'kWh'), x);
    }
    return null;
  }

  if (ask === 'bill') {
    if (E != null && price != null) {
      const x = E * price;
      return make('bill', '전기요금 = 전력량 × 단가', `전기요금 = ${num(E)} kWh × ${num(price)} 원/kWh`, `${comma(num(x))} 원`, say('전기요금', num(x), '원'), x);
    }
    return null;
  }

  return null;
}

// ------------------------------------------------------------------ entry

/** 한 문장에서 전기 공식 계산을 알아보고, 답이 하나로 정해지면 풀이를 돌려준다. 아니면 null. */
export function electricalCalc(said: string): ElecCalcResult | null {
  const t = normalize(said);
  if (!t || t.length > 200 || NOT_A_CALC.test(t)) return null;
  const phase: 1 | 3 = /3\s*상|삼상/.test(t) ? 3 : 1;

  const vals = new Map<Slot, number>();
  let conflict = false;
  const put = (slot: Slot, value: number) => {
    if (!Number.isFinite(value)) { conflict = true; return; }
    const prev = vals.get(slot);
    if (prev != null && Math.abs(prev - value) > 1e-9 * Math.max(1, Math.abs(prev))) conflict = true;
    else vals.set(slot, value);
  };

  // 1) 이름 붙은 값: "전압 220V", "1차 권수 1000", "역률 0.8"
  let work = t;
  for (const [label, slot] of LABELS) {
    work = work.replace(labelRe(label), (full: string, numStr: string, unitTok?: string) => {
      const n = Number(numStr);
      const u = unitTok ? readUnit(unitTok) : null;
      if (unitTok && !u) conflict = true;
      else if (!assignLabel(slot, n, u, put)) conflict = true;
      return ' '.repeat(full.length);
    });
  }

  // 2) 단위만 붙은 값: "10A", "5옴", "60Hz", "4극"
  const percents: number[] = [];
  work = work.replace(UNIT_NUM_RE, (full: string, numStr: string, unitTok: string) => {
    const u = readUnit(unitTok);
    if (!u) return full;
    const v = Number(numStr) * u.factor;
    switch (u.dim) {
      case 'V': put('V', v); break;
      case 'A': put('I', v); break;
      case 'Ω': put('R', v); break;
      case 'W': put('P', v); break;
      case 'VA': put('S', v); break;
      case 'var': put('Q', v); break;
      case 'Hz': put('f', v); break;
      case 'H': put('L', v); break;
      case 'rpm': put('N', v); break;
      case 'kWh': put('E', v); break;
      case 'h': put('hours', v); break;
      case 'won': put('price', v); break;
      case 'poles': put('poles', v); break;
      case '%': percents.push(v); break;
    }
    return ' '.repeat(full.length);
  });
  if (conflict) return null;

  // 3) 값 없이 남은 낱말 = 묻는 값. 하나여야 확실하다.
  const asks = findAsks(work);
  if (asks.length !== 1) return null;
  const ask = asks[0];

  // 4) 이름 없는 % 하나는 묻는 값에 맞춰 슬립/역률로 쓴다. 애매하면 null.
  if (percents.length > 1) return null;
  if (percents.length === 1) {
    const p = percents[0] / 100;
    if (ask === 'pf' && !vals.has('pf')) put('pf', p);
    else if ((ask === 'slip' || ask === 'N' || ask === 'Ns') && !vals.has('slip')) put('slip', p);
    else return null;
  }
  const pfv = vals.get('pf');
  if (pfv != null && (pfv <= 0 || pfv > 1)) return null;
  const sv = vals.get('slip');
  if (sv != null && (sv < 0 || sv >= 1)) return null;
  if (conflict) return null;

  return resolve(ask, (s) => vals.get(s), phase);
}
