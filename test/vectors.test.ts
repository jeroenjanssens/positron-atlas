/**
 * Tests for src/webview/atlas/vectors.ts (pure data-transform functions).
 *
 * Note: createVectorLayer is not tested because it instantiates a deck.gl
 * LineLayer whose GPU state cannot be verified in unit tests.
 *
 * Tests:
 *  - thinVectors: identity for n ≤ MAX_VECTORS, uniform sampling above
 *  - buildVectors: 2D and 3D positions, colors from array, default color
 *  - medianVectorLength: empty, single pair, odd and even sets
 */
import { describe, expect, it } from 'vitest';
import { thinVectors, buildVectors, medianVectorLength, MAX_VECTORS } from '../src/webview/atlas/vectors';

// ---------------------------------------------------------------------------
// thinVectors
// ---------------------------------------------------------------------------

describe('thinVectors', () => {
  it('identity array when n ≤ MAX_VECTORS', () => {
    for (const n of [0, 1, 100, MAX_VECTORS]) {
      const idx = thinVectors(n);
      expect(idx.length, `n=${n}`).toBe(n);
      for (let i = 0; i < n; i++) expect(idx[i]).toBe(i);
    }
  });

  it('returns exactly MAX_VECTORS elements when n > MAX_VECTORS', () => {
    const idx = thinVectors(MAX_VECTORS + 500);
    expect(idx.length).toBe(MAX_VECTORS);
  });

  it('thinned indices are within [0, n) and non-decreasing', () => {
    const n = MAX_VECTORS * 2;
    const idx = thinVectors(n);
    for (let i = 0; i < idx.length; i++) {
      expect(idx[i]).toBeGreaterThanOrEqual(0);
      expect(idx[i]).toBeLessThan(n);
      if (i > 0) expect(idx[i]).toBeGreaterThanOrEqual(idx[i - 1]);
    }
  });
});

// ---------------------------------------------------------------------------
// buildVectors — 2D
// ---------------------------------------------------------------------------

describe('buildVectors — 2D', () => {
  function make2D(n: number) {
    const xyCurr = new Float32Array(n * 2);
    const xyNext = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      xyCurr[2 * i] = i;
      xyCurr[2 * i + 1] = i * 0.5;
      xyNext[2 * i] = i + 1;
      xyNext[2 * i + 1] = i * 0.5 + 0.1;
    }
    return { xyCurr, xyNext };
  }

  it('source and target match the input arrays', () => {
    const n = 4;
    const { xyCurr, xyNext } = make2D(n);
    const idx = Uint32Array.from([0, 1, 2, 3]);
    const pairs = buildVectors(xyCurr, xyNext, 2, idx, null);
    expect(pairs.length).toBe(n);
    for (let i = 0; i < n; i++) {
      // Float32Array loses a bit of precision; use toBeCloseTo.
      expect(pairs[i].source[0]).toBeCloseTo(i, 5);
      expect(pairs[i].source[1]).toBeCloseTo(i * 0.5, 4);
      expect(pairs[i].target[0]).toBeCloseTo(i + 1, 5);
      expect(pairs[i].target[1]).toBeCloseTo(i * 0.5 + 0.1, 4);
    }
  });

  it('uses the default color when colors array is null', () => {
    const { xyCurr, xyNext } = make2D(2);
    const pairs = buildVectors(xyCurr, xyNext, 2, Uint32Array.from([0, 1]), null);
    for (const p of pairs) {
      expect(p.color).toEqual([100, 149, 237, 220]);
    }
  });

  it('uses RGBA from the colors array when provided', () => {
    const n = 2;
    const { xyCurr, xyNext } = make2D(n);
    const colors = Uint8Array.from([255, 0, 128, 200, 0, 255, 64, 100]);
    const pairs = buildVectors(xyCurr, xyNext, 2, Uint32Array.from([0, 1]), colors);
    expect(pairs[0].color).toEqual([255, 0, 128, 200]);
    expect(pairs[1].color).toEqual([0, 255, 64, 100]);
  });

  it('a subset idx produces only the requested pairs', () => {
    const { xyCurr, xyNext } = make2D(10);
    const idx = Uint32Array.from([0, 5, 9]);
    const pairs = buildVectors(xyCurr, xyNext, 2, idx, null);
    expect(pairs.length).toBe(3);
    expect(pairs[0].source).toEqual([0, 0]);
    expect(pairs[1].source).toEqual([5, 2.5]);
    expect(pairs[2].source).toEqual([9, 4.5]);
  });
});

// ---------------------------------------------------------------------------
// buildVectors — 3D
// ---------------------------------------------------------------------------

describe('buildVectors — 3D', () => {
  it('source and target have 3 elements in 3D mode', () => {
    const n = 2;
    const xyCurr = new Float32Array([1, 2, 3, 4, 5, 6]);
    const xyNext = new Float32Array([7, 8, 9, 10, 11, 12]);
    const idx = Uint32Array.from([0, 1]);
    const pairs = buildVectors(xyCurr, xyNext, 3, idx, null);
    expect(pairs[0].source).toEqual([1, 2, 3]);
    expect(pairs[0].target).toEqual([7, 8, 9]);
    expect(pairs[1].source).toEqual([4, 5, 6]);
    expect(pairs[1].target).toEqual([10, 11, 12]);
  });
});

// ---------------------------------------------------------------------------
// medianVectorLength
// ---------------------------------------------------------------------------

describe('medianVectorLength', () => {
  it('returns 1 for an empty list', () => {
    expect(medianVectorLength([])).toBe(1);
  });

  it('returns the correct length for a single pair', () => {
    const pairs = [
      {
        source: [0, 0] as [number, number],
        target: [3, 4] as [number, number],
        color: [0, 0, 0, 255] as [number, number, number, number],
      },
    ];
    expect(medianVectorLength(pairs)).toBeCloseTo(5);
  });

  it('returns the median for an odd-length list', () => {
    // lengths: 1, 2, 3, 4, 5 → median = 3
    const pairs = [1, 2, 3, 4, 5].map((len) => ({
      source: [0, 0] as [number, number],
      target: [len, 0] as [number, number],
      color: [0, 0, 0, 255] as [number, number, number, number],
    }));
    expect(medianVectorLength(pairs)).toBeCloseTo(3);
  });

  it('returns the lower-median element for an even-length list', () => {
    // lengths: 2, 4, 6, 8 → sorted → median at index 2 = 6
    const pairs = [8, 2, 6, 4].map((len) => ({
      source: [0, 0] as [number, number],
      target: [len, 0] as [number, number],
      color: [0, 0, 0, 255] as [number, number, number, number],
    }));
    expect(medianVectorLength(pairs)).toBeCloseTo(6);
  });
});
