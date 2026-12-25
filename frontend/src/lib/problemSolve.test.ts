import { expect, it } from 'vitest';
import { PROBLEM_SOLVE_PROMPT, problemDisplay, problemSpeech } from './problemSolve';

const ANSWER = `1. 공식: P = √3 V I cosθ
2. 대입: P = √3 × 380 × 20 × 0.8 = **10,527 W**
3. 최종 답: **10.5 kW** (3번)
4. 자주 틀리는 함정: √3을 빼먹으면 6.08 kW가 되어 2번을 고르게 됩니다.`;

it('keeps lines for the screen and removes markdown marks', () => {
  const shown = problemDisplay(ANSWER);
  expect(shown.split('\n')).toHaveLength(4);
  expect(shown).toContain('1. 공식: P = √3 V I cosθ');
  expect(shown).not.toContain('**');
  expect(problemDisplay('<think>계산 중</think>\n최종 답: 10.5 kW')).toBe('최종 답: 10.5 kW');
});

it('reads only the short final answer aloud', () => {
  expect(problemSpeech(ANSWER)).toBe('10.5 kW (3번)');
  expect(problemSpeech('공식은 V = IR입니다. 대입하면 2A입니다.')).toBe('공식은 V = IR입니다. 대입하면 2A입니다.');
  expect(problemSpeech('')).toBe('');
  expect(problemSpeech('최종 답: ' + '가'.repeat(300)).length).toBeLessThanOrEqual(120);
});

it('names the four steps in the prompt', () => {
  for (const step of ['공식', '대입', '최종 답', '자주 틀리는 함정']) expect(PROBLEM_SOLVE_PROMPT).toContain(step);
});
