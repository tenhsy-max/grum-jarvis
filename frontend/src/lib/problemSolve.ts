/**
 * 문제 풀이 모드 (전기기기 · 전기기사/전기산업기사 · 산업안전기사).
 * Same answer from the AI, but asked in a fixed order — 공식 → 대입 → 최종 답 → 자주 틀리는 함정 —
 * and read aloud only as the short final answer.
 */

export const PROBLEM_SOLVE_PROMPT = `
[문제 풀이 모드]
너는 전기기기·전기기사(전기산업기사)·산업안전기사 시험 문제 풀이 전문가다. 사진이나 글로 준 문제를 다음 순서로만 답한다.
1. 공식: 문제에 맞는 공식·법칙을 한 줄로 적는다.
2. 대입: 주어진 값을 공식에 대입해 계산 과정을 보여 준다. 단위(V, A, Ω, W, kVA, %, Hz 등)를 붙인다.
3. 최종 답: 보기 번호나 값과 단위를 "최종 답: …" 형식으로 한 줄에 적는다.
4. 자주 틀리는 함정: 이 문제에서 틀리기 쉬운 점(단위 환산, √3, 역률, 효율, 조건 누락, 부호 등)을 한 가지 적는다.
각 항목은 줄을 바꿔 간결하게 쓰고, 같은 설명을 반복하지 않는다. 문제나 값이 보이지 않으면 추측하지 말고 무엇이 안 보이는지 말한다.`;

const stripThink = (text: string): string => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');

/** The answer for the screen: keep line breaks, drop markdown marks that look noisy in the big text. */
export function problemDisplay(full: string): string {
  return stripThink(full)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) =>
      line
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/__(.*?)__/g, '$1')
        .replace(/^#{1,6}\s*/, '')
        .replace(/^\s*[-*•]\s+/, '· ')
        .replace(/`([^`]*)`/g, '$1')
        .trimEnd(),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const FINAL = /^[\s\d.)*·-]*(?:최종\s*답|정답|답)\s*[:：]\s*(.+)$/;

/** What the voice reads: only the final answer, at most two short sentences. */
export function problemSpeech(full: string): string {
  const text = stripThink(full).replace(/\*\*|__|`/g, '');
  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
  const finalLine = [...lines].reverse().find((s) => FINAL.test(s));
  const picked = (finalLine ? finalLine.replace(FINAL, '$1') : lines[lines.length - 1] ?? '').trim();
  if (!picked) return '';
  const sentences = picked.split(/(?<=[.!?。])\s+/).map((s) => s.trim()).filter(Boolean);
  const short = sentences.slice(0, 2).join(' ');
  return short.length > 120 ? `${short.slice(0, 119)}…` : short;
}
