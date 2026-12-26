import { describe, expect, it, vi } from 'vitest';
import { anySignal } from './abort';

describe('anySignal (AbortSignal.any for older Android WebViews)', () => {
  it('stays open until one of its signals aborts', () => {
    const a = new AbortController();
    const b = new AbortController();
    const both = anySignal([a.signal, b.signal]);
    expect(both.aborted).toBe(false);
    a.abort();
    expect(both.aborted).toBe(true);
    expect(both.reason).toBe(a.signal.reason);
  });

  it.each(['first', 'second'] as const)('aborts from the %s signal with that signal’s reason', (which) => {
    const a = new AbortController();
    const b = new AbortController();
    const both = anySignal([a.signal, b.signal]);
    const boom = new Error(which);
    (which === 'first' ? a : b).abort(boom);
    expect(both.aborted).toBe(true);
    expect(both.reason).toBe(boom);
  });

  it('is already aborted when one of its signals already was', () => {
    const stop = new Error('stopped');
    const both = anySignal([new AbortController().signal, AbortSignal.abort(stop)]);
    expect(both.aborted).toBe(true);
    expect(both.reason).toBe(stop);
  });

  it('removes its listeners once it aborts', () => {
    const a = new AbortController();
    const b = new AbortController();
    const add = vi.spyOn(b.signal, 'addEventListener');
    const off = vi.spyOn(b.signal, 'removeEventListener');
    const both = anySignal([a.signal, b.signal]);
    expect(add).toHaveBeenCalledTimes(1);
    expect(off).not.toHaveBeenCalled();
    a.abort();
    expect(off).toHaveBeenCalledTimes(1);
    const reason = both.reason;
    b.abort(new Error('later')); // nothing is listening any more
    expect(both.reason).toBe(reason);
  });

  it('never aborts when it has nothing to wait for', () => {
    expect(anySignal([]).aborted).toBe(false);
  });

  it('does not need AbortSignal.any to exist', () => {
    const saved = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true, writable: true });
    try {
      const c = new AbortController();
      const both = anySignal([c.signal]);
      c.abort(new Error('slow'));
      expect(both.aborted).toBe(true);
      expect((both.reason as Error).message).toBe('slow');
    } finally {
      if (saved) Object.defineProperty(AbortSignal, 'any', saved);
    }
  });
});
