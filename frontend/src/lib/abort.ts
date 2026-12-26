/**
 * `AbortSignal.any()` only arrived with Chromium 116. Older Android System WebViews (a Galaxy A42
 * 5G can still sit on 103–115) threw "AbortSignal.any is not a function" the moment the app
 * asked the 구름 server a question. This is the same signal built from AbortController and abort
 * listeners, which every WebView has.
 */

/**
 * One signal that aborts as soon as any of `signals` aborts, carrying that signal's reason.
 * An input that is already aborted ends it at once. Listeners are removed as soon as it aborts.
 */
export function anySignal(signals: readonly AbortSignal[]): AbortSignal {
  const out = new AbortController();
  const listeners: Array<{ signal: AbortSignal; off: () => void }> = [];
  const cleanup = () => {
    for (const { signal, off } of listeners) signal.removeEventListener('abort', off);
    listeners.length = 0;
  };
  for (const signal of signals) {
    if (signal.aborted) {
      cleanup();
      out.abort(signal.reason);
      return out.signal;
    }
    const off = () => {
      cleanup();
      out.abort(signal.reason);
    };
    listeners.push({ signal, off });
    signal.addEventListener('abort', off, { once: true });
  }
  return out.signal;
}
