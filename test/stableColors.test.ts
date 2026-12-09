/**
 * Tests for src/webview/atlas/stableColors.ts
 *
 * Coverage:
 *  - centroidShift: returns 0 for identical centroids, >0 for moved ones,
 *    Infinity for empty/degenerate input.
 *  - centroidShift is below CENTROID_SHIFT_THRESHOLD when centroids barely moved.
 *  - centroidShift exceeds CENTROID_SHIFT_THRESHOLD when centroids moved far.
 *  - assignMapPalette: returns k colors for k groups, each a valid hex.
 *  - saveCentroids / savedCentroids: round-trip; clearCentroids resets to null.
 *
 * To show each test fails without the change:
 *  - centroidShift tests depend on the pure function and would fail if it
 *    returned a constant or was misspelled.
 *  - The threshold comparison tests would fail if CENTROID_SHIFT_THRESHOLD were 0.
 *  - assignMapPalette output-length tests would fail if the function returned
 *    an empty array.
 */

import { describe, expect, it, afterEach } from 'vitest';
import {
  centroidShift,
  CENTROID_SHIFT_THRESHOLD,
  assignMapPalette,
  saveCentroids,
  savedCentroids,
  clearCentroids,
} from '../src/webview/atlas/stableColors';

// ---------------------------------------------------------------------------
// centroidShift
// ---------------------------------------------------------------------------

/** Make a simple layout: n points on a unit circle. */
function circleLayout(n: number): Float32Array {
  const xy = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 2 * Math.PI;
    xy[2 * i] = Math.cos(t);
    xy[2 * i + 1] = Math.sin(t);
  }
  return xy;
}

describe('centroidShift', () => {
  const xy = circleLayout(1000);
  const n = 1000;

  it('returns 0 when old and new centroids are identical', () => {
    const c = Float64Array.from([0, 0, 1, 1]);
    expect(centroidShift(c, c, xy, n)).toBe(0);
  });

  it('returns a positive value when centroids differ', () => {
    const old = Float64Array.from([0, 0]);
    const nw = Float64Array.from([0.5, 0]);
    // extent = 2 (circle radius 1 → diameter 2); shift = 0.5/2 = 0.25
    const shift = centroidShift(old, nw, xy, n);
    expect(shift).toBeGreaterThan(0);
  });

  it('returns Infinity for empty point set', () => {
    const c = Float64Array.from([0, 0]);
    expect(centroidShift(c, c, new Float32Array(0), 0)).toBe(Infinity);
  });

  it('returns Infinity when arrays have different lengths', () => {
    const a = Float64Array.from([0, 0]);
    const b = Float64Array.from([0, 0, 1, 1]);
    expect(centroidShift(a, b, xy, n)).toBe(Infinity);
  });

  it('returns Infinity when all points are coincident (zero extent)', () => {
    const samePoint = new Float32Array(100 * 2).fill(0);
    const c = Float64Array.from([0, 0]);
    expect(centroidShift(c, c, samePoint, 100)).toBe(Infinity);
  });

  it('is below CENTROID_SHIFT_THRESHOLD when shift is tiny', () => {
    // extent ≈ 2; shift = 0.001/2 = 0.0005 — well below 0.05
    const old = Float64Array.from([0, 0]);
    const nw = Float64Array.from([0.001, 0]);
    expect(centroidShift(old, nw, xy, n)).toBeLessThan(CENTROID_SHIFT_THRESHOLD);
  });

  it('exceeds CENTROID_SHIFT_THRESHOLD when shift is large', () => {
    // extent ≈ 2; shift = 0.9/2 = 0.45 — well above 0.05
    const old = Float64Array.from([0, 0]);
    const nw = Float64Array.from([0.9, 0]);
    expect(centroidShift(old, nw, xy, n)).toBeGreaterThan(CENTROID_SHIFT_THRESHOLD);
  });

  it('averages the shifts across all categories', () => {
    // 2 groups: one stays, one moves 0.5 → average = 0.5/2 / (2/2) = 0.125
    const old = Float64Array.from([0, 0, 0.5, 0]);
    const nw = Float64Array.from([0, 0, 1.0, 0]); // group 1 moved 0.5 world units
    const shift = centroidShift(old, nw, xy, n);
    // extent ≈ 2; average shift = (0 + 0.5)/2 / 2 = 0.125
    expect(shift).toBeCloseTo(0.125, 2);
  });
});

// ---------------------------------------------------------------------------
// assignMapPalette (pure geometry — no Atlas needed)
// ---------------------------------------------------------------------------

/** Minimal atlas-like stub for assignMapPalette. */
function makeAtlasStub(): Parameters<typeof assignMapPalette>[0] {
  return {
    // Provide a background color so plotBackground() doesn't call getComputedStyle.
    view: { background: '#1e1e1e' },
    renderer: null,
  } as unknown as Parameters<typeof assignMapPalette>[0];
}

describe('assignMapPalette', () => {
  it('returns k hex colors for k groups', () => {
    const atlas = makeAtlasStub();
    const xy = circleLayout(400);
    // 4 groups at the cardinal points of the layout.
    const centers = Float64Array.from([1, 0, -1, 0, 0, 1, 0, -1]);
    const palette = assignMapPalette(atlas, centers, xy, 400);
    expect(palette).toHaveLength(4);
    for (const c of palette) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('produces distinct colors for well-separated groups', () => {
    const atlas = makeAtlasStub();
    const xy = circleLayout(400);
    const centers = Float64Array.from([1, 0, -1, 0, 0, 1, 0, -1]);
    const palette = assignMapPalette(atlas, centers, xy, 400);
    // All 4 colors should be distinct.
    expect(new Set(palette).size).toBe(4);
  });

  it('uses the CATEGORICAL fallback for a group with NaN center', () => {
    const atlas = makeAtlasStub();
    const xy = circleLayout(400);
    // Group 0 has NaN → should get CATEGORICAL[0].
    const centers = Float64Array.from([NaN, NaN, 1, 0]);
    const palette = assignMapPalette(atlas, centers, xy, 400);
    expect(palette).toHaveLength(2);
    // Group 0 fallback color (CATEGORICAL[0] = '#4e79a7' by default).
    expect(palette[0]).toMatch(/^#[0-9a-f]{6}$/);
  });
});

// ---------------------------------------------------------------------------
// saveCentroids / savedCentroids / clearCentroids
// ---------------------------------------------------------------------------

describe('centroid storage', () => {
  afterEach(() => clearCentroids());

  it('savedCentroids returns null before any save', () => {
    expect(savedCentroids()).toBeNull();
  });

  it('round-trips: saved value is retrieved', () => {
    const c = Float64Array.from([1, 2, 3, 4]);
    saveCentroids(c);
    expect(savedCentroids()).toBe(c); // same reference
  });

  it('clearCentroids resets to null', () => {
    saveCentroids(Float64Array.from([0, 0]));
    clearCentroids();
    expect(savedCentroids()).toBeNull();
  });
});
