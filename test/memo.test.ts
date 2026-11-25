import { describe, expect, it, vi } from 'vitest';
import { memoByIdentity } from '../src/webview/atlas/memo';

describe('memoByIdentity', () => {
  it('returns cached result when arguments are identical by reference', () => {
    const fn = vi.fn((a: Float32Array, b: Uint32Array) => ({ a, b }));
    const memo = memoByIdentity(fn);

    const arr1 = new Float32Array([1, 2, 3]);
    const arr2 = new Uint32Array([4, 5]);

    const r1 = memo(arr1, arr2);
    const r2 = memo(arr1, arr2);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(r1).toBe(r2); // exact same reference
  });

  it('recomputes when any argument changes', () => {
    const fn = vi.fn((x: object) => ({ ...x }));
    const memo = memoByIdentity(fn);

    const a = { v: 1 };
    const b = { v: 2 };

    const r1 = memo(a);
    const r2 = memo(b); // different reference

    expect(fn).toHaveBeenCalledTimes(2);
    expect(r1).not.toBe(r2);
  });

  it('recomputes when argument count changes', () => {
    // TypeScript prevents arity mismatch in real code, but test the runtime path.
    const fn = vi.fn((...args: unknown[]) => args.length);
    const memo = memoByIdentity(fn as (...args: unknown[]) => number);

    const o = {};
    memo(o);
    memo(o, o); // different arity

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('calls underlying function once on first call', () => {
    const fn = vi.fn(() => 42);
    const memo = memoByIdentity(fn);

    expect(memo()).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('handles zero arguments', () => {
    let counter = 0;
    const fn = vi.fn(() => ++counter);
    const memo = memoByIdentity(fn);

    expect(memo()).toBe(1);
    expect(memo()).toBe(1); // cached
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
