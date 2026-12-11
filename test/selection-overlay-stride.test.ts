/**
 * Tests for extractOverlayXY (selection.ts) — stride-correctness for 2D and 3D overlays.
 *
 * Covers the latent bug at selection.ts where the overlay XY buffer was always
 * sliced as `nFilled * 2`, which is correct for nd=2 but wrong for nd=3.
 * The fix introduces extractOverlayXY that handles arbitrary stride.
 */

import { describe, expect, it } from 'vitest';
import { extractOverlayXY } from '../src/webview/atlas/selection';

// ---------------------------------------------------------------------------
// extractOverlayXY — 2D case (stride 2)
// ---------------------------------------------------------------------------

describe('extractOverlayXY — stride 2 (2D overlay)', () => {
  it('returns a subarray view, not a copy', () => {
    const buf = new Float32Array([1, 2, 3, 4, 5, 6]); // 3 points, nd=2
    const result = extractOverlayXY(buf, 3, 2);
    // Should be the same underlying buffer (subarray, not copy)
    expect(result.buffer).toBe(buf.buffer);
    expect(result.length).toBe(6);
  });

  it('returns only the filled portion', () => {
    const buf = new Float32Array([1, 2, 3, 4, 99, 99]); // 3 allocated, 2 filled
    const result = extractOverlayXY(buf, 2, 2);
    expect(Array.from(result)).toEqual([1, 2, 3, 4]);
  });

  it('contains correct XY values', () => {
    const buf = new Float32Array([10, 20, 30, 40]);
    const result = extractOverlayXY(buf, 2, 2);
    expect(result[0]).toBe(10); // x0
    expect(result[1]).toBe(20); // y0
    expect(result[2]).toBe(30); // x1
    expect(result[3]).toBe(40); // y1
  });
});

// ---------------------------------------------------------------------------
// extractOverlayXY — 3D case (stride 3)
// ---------------------------------------------------------------------------

describe('extractOverlayXY — stride 3 (3D overlay)', () => {
  it('allocates a new array (copy, not view)', () => {
    // 3 points: [x0,y0,z0, x1,y1,z1, x2,y2,z2]
    const buf = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const result = extractOverlayXY(buf, 3, 3);
    // Different buffer (not a subarray)
    expect(result.buffer).not.toBe(buf.buffer);
    expect(result.length).toBe(6); // 3 points × 2 (XY only)
  });

  it('extracts only X and Y, discarding Z', () => {
    // Points: (1,2,99), (3,4,99), (5,6,99)  — Z=99 must not appear
    const buf = new Float32Array([1, 2, 99, 3, 4, 99, 5, 6, 99]);
    const result = extractOverlayXY(buf, 3, 3);
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('extracts XY for the filled portion only', () => {
    // 4 allocated (nd=3, total 12 floats), only 2 filled
    const buf = new Float32Array([10, 20, 30, 40, 50, 60, 0, 0, 0, 0, 0, 0]);
    const result = extractOverlayXY(buf, 2, 3);
    expect(result.length).toBe(4);
    expect(Array.from(result)).toEqual([10, 20, 40, 50]);
  });

  /**
   * This test demonstrates the OLD bug: using `ovXY.subarray(0, nFilled * 2)`
   * on a stride-3 buffer mixes x, y, z values into the XY output.
   *
   * With the data [x0=1, y0=2, z0=99, x1=3, y1=4, z1=99]:
   *   old: subarray(0, 4) → [1, 2, 99, 3]  (z0=99 appears as y0 of point 1!)
   *   new: extractOverlayXY(buf, 2, 3) → [1, 2, 3, 4]  (correct)
   */
  it('old stride-2 slice would produce wrong values for nd=3 data', () => {
    const buf = new Float32Array([1, 2, 99, 3, 4, 99]);
    // Simulate the OLD behavior: slice as if stride were 2
    const oldSlice = Array.from(buf.subarray(0, 2 * 2)); // [1, 2, 99, 3] — WRONG
    expect(oldSlice).toEqual([1, 2, 99, 3]); // z0=99 appears as y-coordinate of point 1!

    // New behavior: correct XY extraction
    const newSlice = Array.from(extractOverlayXY(buf, 2, 3));
    expect(newSlice).toEqual([1, 2, 3, 4]); // correct: x0,y0,x1,y1
  });
});
