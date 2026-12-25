import { expect, it } from 'vitest';
import { electricalCalc } from './electricalCalc';

// "공식 → 대입 → 최종 답" 순서, 마지막 줄이 최종 답(단위 포함)인지 본다.
function expectCalc(said: string, topic: string, final: string, speech: string, value?: number) {
  const r = electricalCalc(said);
  expect(r, said).not.toBeNull();
  if (!r) return;
  expect(r.topic).toBe(topic);
  expect(r.text).toMatch(/^공식: .+\n대입: .+\n최종 답: (.+)$/);
  expect(r.text.split('\n')[2]).toBe(`최종 답: ${final}`);
  expect(r.speech).toBe(speech);
  expect(r.speech).not.toContain('\n');
  if (value !== undefined) expect(r.value).toBeCloseTo(value, 6);
}

it('옴의 법칙: 전압·전류·저항', () => {
  expectCalc('전압 220V 저항 10옴 전류', 'ohm', '22 A', '전류는 22암페어예요.', 22);
  expectCalc('10A 5옴 전압', 'ohm', '50 V', '전압은 50볼트예요.', 50);
  expectCalc('전압 220V 전류 5A 저항', 'ohm', '44 Ω', '저항은 44옴이에요.', 44);
  const r = electricalCalc('전압 220V 저항 10옴 전류');
  expect(r?.text).toBe('공식: I = V / R\n대입: I = 220 V / 10 Ω\n최종 답: 22 A');
});

it('단상 전력: P = VI, 유효·피상·무효·역률', () => {
  expectCalc('전압 220V 전류 10A 전력', 'power', '2.2 kW', '유효전력은 2.2킬로와트예요.');
  expectCalc('단상 220V 10A 역률 0.8 유효전력', 'power', '1.76 kW', '유효전력은 1.76킬로와트예요.');
  expectCalc('220V 10A 피상전력', 'power', '2.2 kVA', '피상전력은 2.2킬로볼트암페어예요.');
  expectCalc('220V 10A 역률 0.8 무효전력', 'power', '1.32 kvar', '무효전력은 1.32킬로바르예요.');
  expectCalc('피상전력 10kVA 유효전력 8kW 무효전력', 'power', '6 kvar', '무효전력은 6킬로바르예요.');
  expectCalc('유효전력 8kW 무효전력 6kvar 피상전력', 'power', '10 kVA', '피상전력은 10킬로볼트암페어예요.');
  expectCalc('유효전력 8kW 피상전력 10kVA 역률', 'pf', '0.8 (80%)', '역률은 0.8, 80퍼센트예요.', 0.8);
  expectCalc('유효전력 8kW 무효전력 6kvar 역률', 'pf', '0.8 (80%)', '역률은 0.8, 80퍼센트예요.', 0.8);
  expectCalc('전압 220V 저항 10옴 전력', 'power', '4.84 kW', '유효전력은 4.84킬로와트예요.');
  expectCalc('전류 10A 저항 5옴 전력', 'power', '500 W', '유효전력은 500와트예요.');
});

it('3상 전력: P = √3 VI cosθ', () => {
  expectCalc('3상 380V 10A 역률 0.8 전력', 'power', '5.265 kW', '유효전력은 5.265킬로와트예요.');
  expectCalc('3상 380V 10A 피상전력', 'power', '6.582 kVA', '피상전력은 6.582킬로볼트암페어예요.');
  expectCalc('3상 380V 10A 역률 80% 무효전력', 'power', '3.949 kvar', '무효전력은 3.949킬로바르예요.');
  expectCalc('전압 220V 전류 10A 유효전력 1.76kW 역률', 'pf', '0.8 (80%)', '역률은 0.8, 80퍼센트예요.');
  // 역률 없는 3상 유효전력은 애매하므로 AI로
  expect(electricalCalc('3상 380V 10A 전력')).toBeNull();
});

it('변압기: a = N1/N2 = V1/V2 = I2/I1', () => {
  expectCalc('1차 권수 1000 2차 권수 200 권수비', 'transformer', '5', '권수비는 5예요.', 5);
  expectCalc('권수비 10 1차 전압 2200V 2차 전압', 'transformer', '220 V', '2차 전압은 220볼트예요.', 220);
  expectCalc('1차 권수 1000 2차 권수 500 1차 전압 2200V 2차 전압', 'transformer', '1100 V', '2차 전압은 1100볼트예요.');
  expectCalc('1차 전압 2200V 2차 전압 220V 2차 전류 10A 1차 전류', 'transformer', '1 A', '1차 전류는 1암페어예요.', 1);
  expectCalc('1차 전압 2200V 2차 전압 220V 1차 전류 1A 2차 전류', 'transformer', '10 A', '2차 전류는 10암페어예요.');
  expectCalc('권수비 5 2차 전류 20A 1차 전류', 'transformer', '4 A', '1차 전류는 4암페어예요.');
  expectCalc('1차 전압 600V 2차 전압 100V 2차 전류 30A 1차 전류', 'transformer', '5 A', '1차 전류는 5암페어예요.');
  expectCalc('권수비 20 1차 전압 4400V 2차 전압', 'transformer', '220 V', '2차 전압은 220볼트예요.');
});

it('유도전동기: Ns = 120f/P, 슬립 s = (Ns − N)/Ns', () => {
  expectCalc('60Hz 4극 동기속도', 'motor', '1800 rpm', '동기속도는 1800알피엠이에요.', 1800);
  expectCalc('50Hz 6극 동기속도', 'motor', '1000 rpm', '동기속도는 1000알피엠이에요.', 1000);
  expectCalc('50Hz 4극 동기속도', 'motor', '1500 rpm', '동기속도는 1500알피엠이에요.');
  expectCalc('동기속도 1800 회전수 1710 슬립', 'motor', '5 %', '슬립은 5퍼센트예요.', 0.05);
  expectCalc('동기속도 1800 슬립 5% 회전수', 'motor', '1710 rpm', '회전수는 1710알피엠이에요.', 1710);
  expectCalc('60Hz 4극 슬립 3% 회전수', 'motor', '1746 rpm', '회전수는 1746알피엠이에요.', 1746);
  expectCalc('동기속도 1800 회전수 1710 슬립률', 'motor', '5 %', '슬립은 5퍼센트예요.');
  expectCalc('60Hz 동기속도 1800 극수', 'motor', '4 극', '극수는 4극이에요.', 4);
});

it('임피던스·리액턴스·유도리액턴스·인덕턴스', () => {
  expectCalc('저항 3옴 리액턴스 4옴 임피던스', 'impedance', '5 Ω', '임피던스는 5옴이에요.', 5);
  expectCalc('저항 6옴 유도리액턴스 8옴 임피던스', 'impedance', '10 Ω', '임피던스는 10옴이에요.');
  expectCalc('임피던스 10옴 저항 6옴 리액턴스', 'impedance', '8 Ω', '리액턴스는 8옴이에요.', 8);
  expectCalc('60Hz 인덕턴스 0.1H 유도리액턴스', 'impedance', '37.7 Ω', '유도리액턴스는 37.7옴이에요.');
  expectCalc('유도리액턴스 37.7옴 60Hz 인덕턴스', 'impedance', '0.1 H', '인덕턴스는 0.1헨리예요.');
  expectCalc('60Hz 0.1H 유도 리액턴스', 'impedance', '37.7 Ω', '유도리액턴스는 37.7옴이에요.');
  const r = electricalCalc('60Hz 인덕턴스 0.1H 유도리액턴스');
  expect(r?.text).toBe('공식: XL = 2πfL\n대입: XL = 2 × π × 60 Hz × 0.1 H\n최종 답: 37.7 Ω');
});

it('전력량·전기요금', () => {
  expectCalc('100W 10시간 전력량', 'energy', '1 kWh', '전력량은 1킬로와트시예요.', 1);
  expectCalc('전력 2kW 5시간 전력량', 'energy', '10 kWh', '전력량은 10킬로와트시예요.', 10);
  expectCalc('전력량 300kWh 단가 200원 전기요금', 'bill', '60,000 원', '전기요금은 60000원이에요.', 60000);
  expectCalc('전력량 120kWh 1kWh당 150원 전기요금', 'bill', '18,000 원', '전기요금은 18000원이에요.');
});

it('단위 환산(kV·kΩ·kW·kVA·kvar)을 한다', () => {
  expectCalc('전압 2.2kV 저항 10kΩ 전류', 'ohm', '0.22 A', '전류는 0.22암페어예요.');
  expectCalc('유효전력 2.2kW 피상전력 2.5kVA 역률', 'pf', '0.88 (88%)', '역률은 0.88, 88퍼센트예요.');
});

it('묻는 값이 애매하거나 서술형이면 AI로 넘긴다(null)', () => {
  for (const said of [
    '',
    '오늘 날씨 어때',
    '전기기사 2026년 시험 일정 알려줘',
    '전압 220V',
    '220V 10A',
    '전압 220V 저항 10옴 전류와 전력을 구해줘',
    '전압 220V 저항 10옴 전력이 큰 것은?',
    '옴의 법칙 원리가 궁금해',
    '3상 380V 10A 전력',
    '역률 1.5 유효전력 10kW 피상전력 10kVA',
    '동기속도 1800 슬립 120% 회전수',
    '어떤 회로에서 전압 220V 저항 10옴 전류가 흐르는 이유를 설명해 줘',
  ]) {
    expect(electricalCalc(said), said).toBeNull();
  }
});

it('서술형 문장이라도 값과 묻는 것이 하나로 정해지면 계산한다', () => {
  expectCalc('전압은 220V이고 저항은 10옴일 때 전류는 얼마인가요?', 'ohm', '22 A', '전류는 22암페어예요.');
});
