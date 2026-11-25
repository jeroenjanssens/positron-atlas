/**
 * Tests for src/webview/atlas/utils.ts (pure utility functions).
 *
 * Note: fontFamily() and themeBackground() require a live DOM / CSS engine
 * and are not tested here. probeWebGpu() requires a browser GPU API.
 *
 * Tests:
 *  - gatherU16: basic gathering
 *  - contrastText: dark background → light text; light background → dark text
 *  - labelTextColor: interpolation result is between the two input colors
 *  - dominantNames: majority (≥80%), minority (<80%), empty group, out-of-range codes
 */
import { describe, expect, it } from 'vitest';
import { gatherU16, contrastText, labelTextColor, dominantNames } from '../src/webview/atlas/utils';

// ---------------------------------------------------------------------------
// gatherU16
// ---------------------------------------------------------------------------

describe('gatherU16', () => {
  it('gathers values at the given indices', () => {
    const values = Uint16Array.from([10, 20, 30, 40, 50]);
    const idx = Uint32Array.from([0, 2, 4]);
    const out = gatherU16(values, idx);
    expect([...out]).toEqual([10, 30, 50]);
  });

  it('allows duplicate indices', () => {
    const values = Uint16Array.from([7, 8, 9]);
    const idx = Uint32Array.from([1, 1, 2]);
    expect([...gatherU16(values, idx)]).toEqual([8, 8, 9]);
  });

  it('returns an empty array for empty idx', () => {
    const values = Uint16Array.from([1, 2, 3]);
    expect(gatherU16(values, new Uint32Array(0)).length).toBe(0);
  });

  it('output length equals idx length', () => {
    const values = Uint16Array.from([0, 1, 2, 3, 4, 5]);
    const idx = Uint32Array.from([0, 3, 5, 1]);
    expect(gatherU16(values, idx).length).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// contrastText
// ---------------------------------------------------------------------------

describe('contrastText', () => {
  it('dark background (#000000) → light text (near-white)', () => {
    const [r, g, b, a] = contrastText('#000000');
    expect(r).toBeGreaterThan(200);
    expect(g).toBeGreaterThan(200);
    expect(b).toBeGreaterThan(200);
    expect(a).toBe(255);
  });

  it('light background (#ffffff) → dark text (near-black)', () => {
    const [r, g, b, a] = contrastText('#ffffff');
    expect(r).toBeLessThan(50);
    expect(g).toBeLessThan(50);
    expect(b).toBeLessThan(50);
    expect(a).toBe(255);
  });

  it('medium-dark background (#1e1e1e) → light text', () => {
    const [r] = contrastText('#1e1e1e');
    expect(r).toBeGreaterThan(100);
  });

  it('medium-light background (#cccccc) → dark text', () => {
    const [r] = contrastText('#cccccc');
    expect(r).toBeLessThan(100);
  });
});

// ---------------------------------------------------------------------------
// labelTextColor
// ---------------------------------------------------------------------------

describe('labelTextColor', () => {
  it('blends 40% toward the plain text color by default', () => {
    // rgb = [0, 0, 0], plain = [100, 100, 100, 255] → t=0.4 → [40, 40, 40, 255]
    const result = labelTextColor([0, 0, 0], [100, 100, 100, 255]);
    expect(result[0]).toBeCloseTo(40, 0);
    expect(result[1]).toBeCloseTo(40, 0);
    expect(result[2]).toBeCloseTo(40, 0);
    expect(result[3]).toBe(255);
  });

  it('t=0 returns pure rgb color', () => {
    const result = labelTextColor([200, 100, 50], [0, 0, 0, 255], 0);
    expect(result[0]).toBe(200);
    expect(result[1]).toBe(100);
    expect(result[2]).toBe(50);
  });

  it('t=1 returns pure plain color', () => {
    const result = labelTextColor([200, 100, 50], [10, 20, 30, 255], 1);
    expect(result[0]).toBe(10);
    expect(result[1]).toBe(20);
    expect(result[2]).toBe(30);
  });

  it('always returns alpha 255', () => {
    const result = labelTextColor([128, 64, 32], [255, 255, 255, 128]);
    expect(result[3]).toBe(255);
  });
});

// ---------------------------------------------------------------------------
// dominantNames
// ---------------------------------------------------------------------------

describe('dominantNames', () => {
  it('uses the category name when it covers ≥80% of the group', () => {
    // 10 points, all in group 0, all with category 'alpha'
    const groups = Uint16Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const values = Uint16Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const names = dominantNames(groups, 1, values, ['alpha']);
    expect(names[0]).toBe('alpha');
  });

  it('appends percentage when dominant category is <80%', () => {
    // group 0: 7 'A' + 3 'B' = 70% A
    const groups = Uint16Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const values = Uint16Array.from([0, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
    const names = dominantNames(groups, 1, values, ['A', 'B']);
    expect(names[0]).toMatch(/A/);
    expect(names[0]).toMatch(/70%/);
  });

  it('shows Cluster N+1 when no group members', () => {
    // 2 groups, all points in group 0
    const groups = Uint16Array.from([0, 0, 0]);
    const values = Uint16Array.from([0, 0, 0]);
    const names = dominantNames(groups, 2, values, ['A', 'B']);
    expect(names[0]).toBe('A');
    expect(names[1]).toBe('Cluster 2'); // group 1 has no members
  });

  it('replaces empty-string category with (empty)', () => {
    // group 0 entirely composed of '' category
    const groups = Uint16Array.from([0, 0, 0, 0, 0]);
    const values = Uint16Array.from([0, 0, 0, 0, 0]);
    const names = dominantNames(groups, 1, values, ['']);
    expect(names[0]).toBe('(empty)');
  });

  it('ignores points with group codes >= k', () => {
    // 5 points, groups: 0, 0, 65535, 65535, 65535 — out-of-range are ignored
    const groups = Uint16Array.from([0, 0, 65535, 65535, 65535]);
    const values = Uint16Array.from([0, 0, 1, 1, 1]); // out-of-range points have cat 1
    const names = dominantNames(groups, 1, values, ['X', 'Y']);
    // group 0 has 2 'X' out of 2 → 100% → just 'X'
    expect(names[0]).toBe('X');
  });

  it('handles multiple groups independently', () => {
    // group 0: all 'A'; group 1: 2 'A' + 8 'B' (80% B)
    const groups = Uint16Array.from([0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    const values = Uint16Array.from([0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
    const names = dominantNames(groups, 2, values, ['A', 'B']);
    expect(names[0]).toBe('A');
    expect(names[1]).toBe('B'); // 8/10 = 80% → just 'B'
  });
});
