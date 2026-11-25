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
import { memoByIdentity, stableSubarray } from '../src/webview/atlas/memo';
import { _memoHistFilterCore } from '../src/webview/atlas/colors';
import { _memoFilterAttribute } from '../src/webview/atlas/render';
import { _cachedGroupWorldZ, _cachedGroupExtents3D } from '../src/webview/atlas/labels';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeVals(n: number, seed = 0): Float32Array {
  const v = new Float32Array(n);
  let s = seed + 1;
  for (let i = 0; i < n; i++) {
    s = (s * 16807) % 2147483647;
    v[i] = (s / 2147483647) * 10;
  }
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

  it('hits the cache on the second of two renders in showingAll mode (stableSubarray)', () => {
    // Simulate: same colorValues source array, same placed count → stableSubarray returns
    // the same view reference both times → _memoFilterAttribute must return the same object.
    const colorValues = new Uint16Array(1000);
    for (let i = 0; i < 1000; i++) colorValues[i] = i % 5;
    const placed = 800;

    // stableSubarray returns the same view for the same (src, start, end) triple.
    const slice1 = stableSubarray(colorValues, 0, placed);
    const slice2 = stableSubarray(colorValues, 0, placed);
    expect(slice1).toBe(slice2); // precondition: views are identical

    const r1 = _memoFilterAttribute(slice1, null, null, undefined, false, null);
    const r2 = _memoFilterAttribute(slice2, null, null, undefined, false, null);
    expect(r1).toBe(r2); // second render must be a cache hit
  });
});

// ---------------------------------------------------------------------------
// _memoHistFilterCore: two-slot behaviour (no ping-pong in showingAll mode)
// ---------------------------------------------------------------------------

describe('_memoHistFilterCore two-slot (showingAll)', () => {
  it('does not ping-pong when called with offset=0 then offset>0 alternately', () => {
    const vals = new Float32Array(2000);
    for (let i = 0; i < 2000; i++) vals[i] = i / 200;
    const lo = 2.0,
      hi = 7.0;
    const placed = 1600;
    const first = 200;

    // Simulate what showingAll render does each frame: call with (placed, 0) then (nA-first, first).
    const a1 = _memoHistFilterCore(vals, lo, hi, placed, 0);
    const b1 = _memoHistFilterCore(vals, lo, hi, placed - first, first);
    // Second frame with same inputs:
    const a2 = _memoHistFilterCore(vals, lo, hi, placed, 0);
    const b2 = _memoHistFilterCore(vals, lo, hi, placed - first, first);

    // Both slots must hit — no ping-pong eviction.
    expect(a1).toBe(a2); // offset=0 slot cached correctly
    expect(b1).toBe(b2); // offset>0 slot cached correctly
  });

  it('still recomputes when lo changes on the offset=0 slot', () => {
    const vals = new Float32Array(100).fill(5);
    const r1 = _memoHistFilterCore(vals, 2.0, 7.0, 100, 0);
    const r2 = _memoHistFilterCore(vals, 3.0, 7.0, 100, 0); // lo changed
    expect(r1).not.toBe(r2);
  });

  it('still recomputes when vals changes on the offset>0 slot', () => {
    const vals1 = new Float32Array(200).fill(5);
    const r1 = _memoHistFilterCore(vals1, 2.0, 7.0, 100, 50);
    const vals2 = vals1.slice();
    const r2 = _memoHistFilterCore(vals2, 2.0, 7.0, 100, 50); // new vals ref
    expect(r1).not.toBe(r2);
  });
});

// ---------------------------------------------------------------------------
// stableSubarray
// ---------------------------------------------------------------------------

describe('stableSubarray', () => {
  it('returns the same view for the same (src, start, end)', () => {
    const src = new Float32Array(100);
    const v1 = stableSubarray(src, 10, 50);
    const v2 = stableSubarray(src, 10, 50);
    expect(v1).toBe(v2);
  });

  it('returns different views for different ranges on the same source', () => {
    const src = new Float32Array(100);
    const v1 = stableSubarray(src, 0, 50);
    const v2 = stableSubarray(src, 50, 100);
    expect(v1).not.toBe(v2);
  });

  it('returns a view with the correct length and values', () => {
    const src = Float32Array.from({ length: 10 }, (_, i) => i * 2);
    const view = stableSubarray(src, 3, 7);
    expect(view.length).toBe(4);
    expect([...view]).toEqual([6, 8, 10, 12]);
  });

  it('returns different views for different source arrays with the same range', () => {
    const src1 = new Float32Array(100);
    const src2 = new Float32Array(100);
    const v1 = stableSubarray(src1, 0, 50);
    const v2 = stableSubarray(src2, 0, 50);
    expect(v1).not.toBe(v2);
  });

  it('works with Uint16Array', () => {
    const src = new Uint16Array(50);
    const v1 = stableSubarray(src, 5, 20);
    const v2 = stableSubarray(src, 5, 20);
    expect(v1).toBe(v2);
    expect(v1.length).toBe(15);
  });
});

// ---------------------------------------------------------------------------
// _cachedGroupWorldZ (WeakMap-based, stable across repeated calls)
// ---------------------------------------------------------------------------

describe('_cachedGroupWorldZ', () => {
  function makeXY(n: number): Float32Array {
    // 2D layout: (x, y, x, y, ...)
    const xy = new Float32Array(n * 2);
    for (let i = 0; i < n * 2; i++) xy[i] = Math.sin(i);
    return xy;
  }

  it('returns the same Map reference when called twice with the same (xy, codes)', () => {
    const n = 20;
    const xy = makeXY(n);
    const codes = makeCodes(n, 3);
    const names = ['a', 'b', 'c'];
    const r1 = _cachedGroupWorldZ(xy, codes, n, names);
    const r2 = _cachedGroupWorldZ(xy, codes, n, names);
    expect(r1).toBe(r2); // must be exact same Map reference — cache hit
  });

  it('returns a new Map when xy reference changes', () => {
    const n = 20;
    const names = ['a', 'b', 'c'];
    const codes = makeCodes(n, 3);
    const xy1 = makeXY(n);
    const r1 = _cachedGroupWorldZ(xy1, codes, n, names);
    const xy2 = xy1.slice(); // new reference, same content
    const r2 = _cachedGroupWorldZ(xy2, codes, n, names);
    expect(r1).not.toBe(r2);
  });

  it('returns a new Map when codes reference changes', () => {
    const n = 20;
    const names = ['a', 'b', 'c'];
    const xy = makeXY(n);
    const codes1 = makeCodes(n, 3);
    const r1 = _cachedGroupWorldZ(xy, codes1, n, names);
    const codes2 = codes1.slice();
    const r2 = _cachedGroupWorldZ(xy, codes2, n, names);
    expect(r1).not.toBe(r2);
  });

  it('returns a Map containing one entry per group name', () => {
    const n = 12;
    const xy = makeXY(n);
    const codes = makeCodes(n, 4);
    const names = ['w', 'x', 'y', 'z'];
    const result = _cachedGroupWorldZ(xy, codes, n, names);
    expect(result).toBeInstanceOf(Map);
    expect(result.size).toBe(4);
    for (const name of names) expect(result.has(name)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// _cachedGroupExtents3D (WeakMap-based, stable across repeated calls)
// ---------------------------------------------------------------------------

describe('_cachedGroupExtents3D', () => {
  function makeXY3D(n: number): Float32Array {
    // 3D layout: (x, y, z, x, y, z, ...)
    const xy = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) xy[i] = Math.sin(i * 0.5);
    return xy;
  }

  it('returns the same array reference when called twice with the same (xy, codes)', () => {
    const n = 30;
    const xy = makeXY3D(n);
    const codes = makeCodes(n, 3);
    const r1 = _cachedGroupExtents3D(xy, codes, 3);
    const r2 = _cachedGroupExtents3D(xy, codes, 3);
    expect(r1).toBe(r2); // must be exact same array reference — cache hit
  });

  it('returns a new array when xy reference changes', () => {
    const n = 30;
    const codes = makeCodes(n, 3);
    const xy1 = makeXY3D(n);
    const r1 = _cachedGroupExtents3D(xy1, codes, 3);
    const xy2 = xy1.slice(); // new reference
    const r2 = _cachedGroupExtents3D(xy2, codes, 3);
    expect(r1).not.toBe(r2);
  });

  it('returns a new array when codes reference changes', () => {
    const n = 30;
    const xy = makeXY3D(n);
    const codes1 = makeCodes(n, 3);
    const r1 = _cachedGroupExtents3D(xy, codes1, 3);
    const codes2 = codes1.slice();
    const r2 = _cachedGroupExtents3D(xy, codes2, 3);
    expect(r1).not.toBe(r2);
  });

  it('returns an array with one entry per group', () => {
    const n = 15;
    const xy = makeXY3D(n);
    const codes = makeCodes(n, 3);
    const result = _cachedGroupExtents3D(xy, codes, 3);
    expect(result).toHaveLength(3);
  });

  /**
   * Camera-only update: applyGroupBoxes calls _cachedGroupExtents3D(xy, codes, k) on
   * every updateLabels. When a camera pan/zoom leaves xy and codes unchanged, the
   * cache must return the same extents reference — groupExtents3D must NOT recompute.
   *
   * This would fail without the WeakMap cache: every call would return a new array.
   */
  it('camera-only update: xy and codes unchanged → same extents reference (no recomputation)', () => {
    const n = 60;
    const xy = makeXY3D(n); // position array — stable across camera moves
    const codes = makeCodes(n, 5); // group codes — stable across camera moves

    // First updateLabels cycle: cache is cold, groupExtents3D runs.
    const extentsFirst = _cachedGroupExtents3D(xy, codes, 5);

    // Camera pans/zooms — only view matrix changes, not xy or codes.
    // applyGroupBoxes calls _cachedGroupExtents3D again with same (xy, codes).
    const extentsAfterCameraMove = _cachedGroupExtents3D(xy, codes, 5);

    // Must be the exact same object — no recomputation happened.
    expect(extentsAfterCameraMove).toBe(extentsFirst);
  });
});
