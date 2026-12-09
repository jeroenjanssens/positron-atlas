import { describe, expect, it } from 'vitest';
import { categoryBounds } from '../src/webview/atlas/colors';

describe('categoryBounds', () => {
  it('returns bounds of matching points', () => {
    // 4 points: indices 0,1,2,3; codes: 0,1,0,1
    const xy = Float32Array.from([1, 2, 10, 20, 3, 4, 100, 200]);
    const codes = Uint16Array.from([0, 1, 0, 1]);
    const b0 = categoryBounds(xy, codes, 4, 0);
    expect(b0).toEqual([1, 2, 3, 4]);
    const b1 = categoryBounds(xy, codes, 4, 1);
    expect(b1).toEqual([10, 20, 100, 200]);
  });

  it('returns null when no matching points exist', () => {
    const xy = Float32Array.from([1, 2, 3, 4]);
    const codes = Uint16Array.from([0, 0]);
    expect(categoryBounds(xy, codes, 2, 5)).toBeNull();
  });

  it('returns null for a single-point category (minX === maxX)', () => {
    const xy = Float32Array.from([5, 7]);
    const codes = Uint16Array.from([0]);
    // Single point: bounds should be [5,7,5,7] (not null)
    expect(categoryBounds(xy, codes, 1, 0)).toEqual([5, 7, 5, 7]);
  });

  it('skips NaN coordinates', () => {
    const xy = Float32Array.from([NaN, NaN, 2, 3, 4, 5]);
    const codes = Uint16Array.from([0, 0, 0]);
    expect(categoryBounds(xy, codes, 3, 0)).toEqual([2, 3, 4, 5]);
  });

  it('returns null when all coordinates are NaN', () => {
    const xy = Float32Array.from([NaN, NaN]);
    const codes = Uint16Array.from([0]);
    expect(categoryBounds(xy, codes, 1, 0)).toBeNull();
  });
});
