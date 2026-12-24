/**
 * Heard text that is Ultron's own recent words coming back through a mic.
 * An echo repeats its words in order, so a heard word counts only inside a run
 * of 3+ consecutive words that Ultron also said in a row (first 4 letters is
 * enough: recognizers mishear a little). Echo = 4+ words, 70% of them in such
 * runs. You reusing a few of its words in your own sentence is not an echo.
 * Same rule as the server's is_own_echo.
 *
 * Korean (Hangul) is tokenised too, since the PersonaPlex-style full-duplex loop
 * listens while Grum Jarvis speaks: its own Korean voice must not count as a barge-in.
 */
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
const isHangul = (w: string): boolean => /[\uac00-\ud7a3]/.test(w);
/** A word worth comparing: 4+ Latin letters (as before) or 2+ Hangul syllables. */
const meaningful = (w: string): boolean => (isHangul(w) ? w.length >= 2 : w.length >= 4);
const sameWord = (a: string, b: string): boolean => a === b || (a.length >= 4 && b.startsWith(a.slice(0, 4))) || (isHangul(a) && a.length >= 2 && b.startsWith(a.slice(0, 2)));

export function isPastEcho(heard: string, said: string[]): boolean {
  const h = wordsOf(heard);
  const p = wordsOf(said.join(' '));
  if (h.length < 4) return false;
  const cut = new Array(h.length).fill(false);
  for (let i = 0; i < h.length; i++) {
    for (let j = 0; j < p.length; j++) {
      let k = 0;
      while (i + k < h.length && j + k < p.length && sameWord(h[i + k], p[j + k])) k++;
      if (k >= 3) for (let n = i; n < i + k; n++) cut[n] = true;
    }
  }
  return cut.filter(Boolean).length >= 0.7 * h.length;
}

/**
 * You talking over Ultron (so it should stop): 3+ real words (2+ in Korean),
 * under 30% of them words it is saying now. Fewer words, or its own voice
 * misheard, keep it talking; "stop"/"wait" are handled separately. Same rule as
 * the desktop app's is_barge_in.
 */
export function isBargeIn(heard: string, speaking: string): boolean {
  const said = wordsOf(speaking);
  const all = wordsOf(heard);
  const long = all.filter(meaningful);
  const mine = long.filter((w) => said.some((r) => sameWord(w, r)));
  const need = isHangul(heard) ? 2 : 3;
  return long.length >= need && mine.length < 0.3 * long.length;
}

/**
 * A reply of 1-2 words ("yes", "stop", "cancel it") is too short to tell whose voice
 * it is: its clip is mostly room noise or Ultron's own last words, which made voice ID
 * reject the owner's "yes" while "I said yes" passed. Counted by the recognized
 * words, not the audio, so background noise can't make it look longer.
 */
export function tooShortToJudge(heard: string): boolean {
  return (heard.match(/[\p{L}\p{N}']+/gu) ?? []).length <= 2;
}
