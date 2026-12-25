/**
 * Full-duplex voice flow and barge-in — the three principles absorbed from NVIDIA
 * PersonaPlex, as rules only (no model download, no GPU, no paid or English-only API):
 *
 *  1. Full duplex: "listening" and "speaking" are independent states. While Grum Jarvis
 *     thinks or speaks, the mic stays on (on the phone the ear loop keeps running and
 *     Android's recognizer sends partial results) when `fullDuplex` is on.
 *  2. Barge-in: the moment the user really starts talking over the voice, TTS stops at
 *     once (cancel/stop) and the utterance is taken as the new question — partial
 *     results let us stop before the sentence has finished.
 *  3. Persona / voice prompt: see lib/persona.ts (role presets + tone → prompt + TTS).
 */

export type VoicePhase = 'idle' | 'listening' | 'thinking' | 'speaking';

/** Saying just one of these while Grum Jarvis talks stops it, with no reply. */
export const STOP_WORDS =
  /^\s*(ok(ay)?\s+)?(?:(?:ultron|구름|자비스)\s+)?(stop|wait|hold on|enough|shut up|quiet|ruko|bas|chup|그만둬|그만해줘|그만해|그만|멈춰줘|멈춰|조용|취소|중지|스톱|정지|잠깐만|잠깐|됐어)(?=[\s.!,]*(?:(?:ultron|please|구름|자비스)[\s.!]*)?$)[\s.!,]*(?:ultron|please|구름|자비스)?[\s.!]*$/i;

/** Wake words, Korean and the old English ones (speech-to-text mishears "Ultron" often). */
export const WAKE_WORDS = '(ultron|ultrons|ultran|altron|alltron|all tron|ul tron|ultra on|구름아|구름|자비스)';
export const WAKE_RE = new RegExp(`(?:^|\\s)${WAKE_WORDS}(?=\\s|[,!?.]|$)`, 'i');

/** Letters or digits in any script (Korean, Hindi, Latin, …): punctuation or emoji alone is not speech. */
export const hasSpeech = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/** Cut the wake word off the front of what was heard. */
export function stripWake(said: string): string {
  return said.replace(new RegExp(`^.*?${WAKE_WORDS}[,.!?]?\\s*`, 'i'), '') || 'Yes?';
}

/**
 * Is the mic supposed to be capturing right now?
 * Half duplex: only while phase is 'listening'. Full duplex: also while thinking/speaking.
 */
export function earsActive(phase: VoicePhase, fullDuplex: boolean, micOn: boolean): boolean {
  if (!micOn) return false;
  if (phase === 'listening') return true;
  return fullDuplex && (phase === 'thinking' || phase === 'speaking');
}

export type HeardOutcome = 'answer' | 'interrupt-stop' | 'interrupt-answer' | 'ignore-echo';

/**
 * What a finished utterance means.
 * While the assistant is busy, only a stop word or a real barge-in (not its own voice)
 * cuts it off; with barge-in off the utterance is ignored.
 */
export function decideHeard(p: {
  phase: VoicePhase;
  bargeIn: boolean;
  stopWord: boolean;
  barge: boolean;
}): HeardOutcome {
  if (p.phase === 'thinking' || p.phase === 'speaking') {
    if (!p.bargeIn) return 'ignore-echo';
    if (p.stopWord) return 'interrupt-stop';
    if (p.barge) return 'interrupt-answer';
    return 'ignore-echo';
  }
  return 'answer';
}

/**
 * A partial result that arrives while the voice is still speaking: stop the voice as
 * soon as the user is really talking (stop word or barge-in), not after the sentence ends.
 */
export function shouldBargeOnPartial(p: {
  phase: VoicePhase;
  fullDuplex: boolean;
  bargeIn: boolean;
  stopWord: boolean;
  barge: boolean;
}): boolean {
  if (!p.fullDuplex || !p.bargeIn) return false;
  if (p.phase !== 'thinking' && p.phase !== 'speaking') return false;
  return p.stopWord || p.barge;
}
