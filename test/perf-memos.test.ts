/**
 * P3: Invalidation tests for all memoized hot-path functions.
 * Each test verifies:
 *   - same reference → same result reference (cache hit)
 *   - changed reference → new result (cache miss)
 *
 * These tests are designed so that they would FAIL if the memoization were removed:
 * without memoization every call returns a new Float32Array / FilterAttribute, so
 * the same-reference assertion fails.
 */
import { describe, expect, it } from 'vitest';
import { memoByIdentity } from '../src/webview/atlas/memo';
import { _memoHistFilterCore } from '../src/webview/atlas/colors';
import { _memoFilterAttribute } from '../src/webview/atlas/render';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeVals(n: number, seed = 0): Float32Array {
  const v = new Float32Array(n);
  let s = seed + 1;
  for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; v[i] = (s / 2147483647) * 10; }
  return v;
}

function makeCodes(n: number, k: number): Uint16Array {
  const c = new Uint16Array(n);
  for (let i = 0; i < n; i++) c[i] = i % k;
  return c;
}

// ---------------------------------------------------------------------------
// gatherF32 (via memoByIdentity)
// ---------------------------------------------------------------------------

describe('_memoGatherF32 (memoByIdentity)', () => {
  function gatherF32Impl(vals: Float32Array, pos: Uint32Array): Float32Array {
    const out = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i++) out[i] = vals[pos[i]];
    return out;
  }
  const memo = memoByIdentity(gatherF32Impl);

  it('returns cached result when vals and pos are reference-identical', () => {
    const vals = makeVals(100);
    const pos = Uint32Array.from({ length: 50 }, (_, i) => i * 2);
    const r1 = memo(vals, pos);
    const r2 = memo(vals, pos);
    expect(r1).toBe(r2); // same reference = cache hit; would fail without memoization
  });

  it('returns a new result when vals reference changes', () => {
    const vals1 = makeVals(100);
    const pos = Uint32Array.from({ length: 50 }, (_, i) => i * 2);
    const r1 = memo(vals1, pos);
    const vals2 = vals1.slice(); // new reference, same content
    const r2 = memo(vals2, pos);
    expect(r1).not.toBe(r2); // must be a new result — cache busted by new ref
  });

  it('returns a new result when pos reference changes', () => {
    const vals = makeVals(100);
    const pos1 = Uint32Array.from({ length: 50 }, (_, i) => i);
    const r1 = memo(vals, pos1);
    const pos2 = pos1.slice();
    const r2 = memo(vals, pos2);
    expect(r1).not.toBe(r2);
  });
});

// ---------------------------------------------------------------------------
// _memoHistFilterCore
// ---------------------------------------------------------------------------

describe('_memoHistFilterCore', () => {
  it('returns cached Float32Array when inputs are identical', () => {
    const vals = makeVals(200, 1);
    const r1 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 0);
    const r2 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 0);
    expect(r1).toBe(r2); // same ref = cache hit; would fail without memoization
  });

  it('recomputes when lo changes', () => {
    const vals = makeVals(200, 2);
    const r1 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 0);
    const r2 = _memoHistFilterCore(vals, 3.0, 7.0, 100, 0); // lo differs
    expect(r1).not.toBe(r2);
  });

  it('recomputes when hi changes', () => {
    const vals = makeVals(200, 3);
    const r1 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 0);
    const r2 = _memoHistFilterCore(vals, 2.0, 8.0, 100, 0); // hi differs
    expect(r1).not.toBe(r2);
  });

  it('recomputes when vals reference changes', () => {
    const vals1 = makeVals(200, 4);
    const r1 = _memoHistFilterCore(vals1, 2.0, 7.0, 100, 0);
    const vals2 = vals1.slice();
    const r2 = _memoHistFilterCore(vals2, 2.0, 7.0, 100, 0);
    expect(r1).not.toBe(r2);
  });

  it('recomputes when length changes', () => {
    const vals = makeVals(200, 5);
    const r1 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 0);
    const r2 = _memoHistFilterCore(vals, 2.0, 7.0, 150, 0); // length differs
    expect(r1).not.toBe(r2);
  });

  it('recomputes when offset changes', () => {
    const vals = makeVals(200, 6);
    const r1 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 0);
    const r2 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 10); // offset differs
    expect(r1).not.toBe(r2);
  });

  it('produces correct output values', () => {
    const vals = new Float32Array([1, 3, 5, 7, 9, NaN]);
    const result = _memoHistFilterCore(vals, 3.0, 7.0, 6, 0);
    expect([...result]).toEqual([0, 1, 1, 1, 0, 0]); // NaN → 0, [3,7] inclusive
  });
});

// ---------------------------------------------------------------------------
// _memoFilterAttribute
// ---------------------------------------------------------------------------

describe('_memoFilterAttribute', () => {
  it('returns cached FilterAttribute when inputs are identical', () => {
    const codes = makeCodes(100, 5);
    const hidden = new Set<number>([2]);
    const r1 = _memoFilterAttribute(codes, null, null, hidden, false, null);
    const r2 = _memoFilterAttribute(codes, null, null, hidden, false, null);
    expect(r1).toBe(r2); // same ref = cache hit; would fail without memoization
  });

  it('returns null for empty inputs consistently', () => {
    const r1 = _memoFilterAttribute(null, null, null, undefined, false, null);
    const r2 = _memoFilterAttribute(null, null, null, undefined, false, null);
    expect(r1).toBeNull();
    expect(r2).toBeNull();
  });

  it('recomputes when hidden set reference changes (category toggle)', () => {
    const codes = makeCodes(100, 5);
    const hidden1 = new Set<number>([2]);
    const r1 = _memoFilterAttribute(codes, null, null, hidden1, false, null);
    const hidden2 = new Set<number>([2]); // new reference, same content
    const r2 = _memoFilterAttribute(codes, null, null, hidden2, false, null);
    expect(r1).not.toBe(r2); // must bust — hidden2 is a new Set ref
  });

  it('recomputes when histVals reference changes (new histogram filter)', () => {
    const codes = makeCodes(100, 5);
    const hist1 = makeVals(100, 7);
    hist1.fill(1); // all pass
    const r1 = _memoFilterAttribute(codes, hist1, null, undefined, false, null);
    const hist2 = hist1.slice();
    const r2 = _memoFilterAttribute(codes, hist2, null, undefined, false, null);
    expect(r1).not.toBe(r2);
  });

  it('recomputes when animSlice reference changes (new animate window)', () => {
    const codes = makeCodes(100, 5);
    const anim1 = new Float32Array(100).fill(1);
    const r1 = _memoFilterAttribute(codes, null, anim1, undefined, false, null);
    const anim2 = anim1.slice();
    const r2 = _memoFilterAttribute(codes, null, anim2, undefined, false, null);
    expect(r1).not.toBe(r2);
  });

  it('recomputes when colorByCluster changes', () => {
    const codes = makeCodes(100, 5);
    const clusterCodes = makeCodes(100, 3);
    const r1 = _memoFilterAttribute(codes, null, null, undefined, false, clusterCodes);
    const r2 = _memoFilterAttribute(codes, null, null, undefined, true, clusterCodes);
    expect(r1).not.toBe(r2);
  });

  it('recomputes when clusterFallbackCodes reference changes', () => {
    const codes = makeCodes(100, 5);
    const cluster1 = makeCodes(100, 3);
    const r1 = _memoFilterAttribute(codes, null, null, undefined, true, cluster1);
    const cluster2 = cluster1.slice();
    const r2 = _memoFilterAttribute(codes, null, null, undefined, true, cluster2);
    expect(r1).not.toBe(r2);
  });

  it('applies hidden categories correctly', () => {
    const codes = new Uint16Array([0, 1, 2, 1, 0]);
    const hidden = new Set<number>([1]);
    const result = _memoFilterAttribute(codes, null, null, hidden, false, null)!;
    expect(result).not.toBeNull();
    expect([...result.precomputed!]).toEqual([1, 0, 1, 0, 1]);
    expect(result.passCount).toBe(3);
  });

  it('ANDs histogram and legend filters', () => {
    const codes = new Uint16Array([0, 1, 0, 1]);
    const hidden = new Set<number>([1]); // hide code 1
    const hist = new Float32Array([1, 1, 0, 1]); // hide index 2
    const result = _memoFilterAttribute(codes, hist, null, hidden, false, null)!;
    expect([...result.precomputed!]).toEqual([1, 0, 0, 0]);
    expect(result.passCount).toBe(1);
  });
});
