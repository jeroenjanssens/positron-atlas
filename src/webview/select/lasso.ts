// Lasso selection: which points fall inside a polygon, and how selections combine.

// Re-export the shared mask brands so callers import from one place.
export type { ByteMask, BitMask } from '../../shared/protocol';

export type SelectMode = 'replace' | 'add' | 'remove' | 'intersect';

// ---- Mask cast helpers --------------------------------------------------------

import type { ByteMask, BitMask } from '../../shared/protocol';

/** Cast a plain Uint8Array to ByteMask (use only when the layout is guaranteed correct). */
export function asByteMask(arr: Uint8Array): ByteMask {
  return arr as unknown as ByteMask;
}

/** Cast a plain Uint8Array to BitMask (use only when the layout is guaranteed correct). */
export function asBitMask(arr: Uint8Array): BitMask {
  return arr as unknown as BitMask;
}

/** Even-odd rule point-in-polygon test (polygon as interleaved x, y). */
export function pointInPolygon(x: number, y: number, poly: Float64Array | number[]): boolean {
  let inside = false;
  const m = poly.length / 2;
  for (let i = 0, j = m - 1; i < m; j = i++) {
    const xi = poly[2 * i];
    const yi = poly[2 * i + 1];
    const xj = poly[2 * j];
    const yj = poly[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Indices (0..n-1) of the points of `xy` inside the polygon (world coordinates).
 * Pre-filters through the HitIndex cells that overlap the polygon's bounding box, so the
 * point-in-polygon test only runs on candidates instead of all n points.  Falls back to the
 * bbox-then-PiP scan when no index is provided.
 */
export function pointsInPolygon(
  xy: Float32Array,
  n: number,
  poly: Float64Array | number[],
  cellIndex?: LassoCellIndex,
): Uint32Array {
  if (poly.length < 6) return new Uint32Array(0);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    minX = Math.min(minX, poly[i]);
    maxX = Math.max(maxX, poly[i]);
    minY = Math.min(minY, poly[i + 1]);
    maxY = Math.max(maxY, poly[i + 1]);
  }
  const hits: number[] = [];
  if (cellIndex) {
    // Iterate only the grid cells that overlap the polygon bbox.
    for (const i of cellIndex.candidatesInBbox(minX, minY, maxX, maxY)) {
      const x = xy[2 * i];
      const y = xy[2 * i + 1];
      if (pointInPolygon(x, y, poly)) hits.push(i);
    }
  } else {
    for (let i = 0; i < n; i++) {
      const x = xy[2 * i];
      const y = xy[2 * i + 1];
      if (!(x >= minX && x <= maxX && y >= minY && y <= maxY)) continue; // also skips NaN
      if (pointInPolygon(x, y, poly)) hits.push(i);
    }
  }
  return Uint32Array.from(hits);
}

/**
 * A lightweight uniform-grid index over 2D points that answers "which point indices fall
 * in this axis-aligned bounding box?" in O(cells_hit × avg_density) rather than O(n).
 *
 * Built once per lasso gesture from the current anchorXY; cheap for typical dataset sizes
 * (the caller decides when to build it).
 */
export class LassoCellIndex {
  private readonly order: Uint32Array;
  private readonly start: Int32Array;
  private readonly minX: number;
  private readonly minY: number;
  private readonly cell: number;
  private readonly gw: number;
  private readonly gh: number;

  constructor(xy: Float32Array, n: number) {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = xy[2 * i],
        y = xy[2 * i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!isFinite(minX)) {
      minX = minY = 0;
      maxX = maxY = 1;
    }
    const w = Math.max(maxX - minX, 1e-9);
    const h = Math.max(maxY - minY, 1e-9);
    // Target ~4 points per cell on average.
    const cell = Math.sqrt((w * h) / Math.max(1, n / 4)) || 1;
    this.gw = Math.max(1, Math.min(2048, Math.ceil(w / cell)));
    this.gh = Math.max(1, Math.min(2048, Math.ceil(h / cell)));
    this.cell = Math.max(w / this.gw, h / this.gh);
    this.minX = minX;
    this.minY = minY;
    const cells = this.gw * this.gh;
    const counts = new Int32Array(cells + 1);
    const cellOf = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const c = this._cellIdx(xy[2 * i], xy[2 * i + 1]);
      cellOf[i] = c;
      counts[c + 1]++;
    }
    for (let c = 0; c < cells; c++) counts[c + 1] += counts[c];
    this.start = counts;
    const fill = counts.slice(0, cells);
    this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.order[fill[cellOf[i]]++] = i;
  }

  private _cellIdx(x: number, y: number): number {
    const cx = Math.min(this.gw - 1, Math.max(0, Math.floor((x - this.minX) / this.cell)));
    const cy = Math.min(this.gh - 1, Math.max(0, Math.floor((y - this.minY) / this.cell)));
    return cy * this.gw + cx;
  }

  /** Yield point indices that lie in cells overlapping the given bounding box. */
  *candidatesInBbox(x0: number, y0: number, x1: number, y1: number): Iterable<number> {
    const cx0 = Math.max(0, Math.floor((x0 - this.minX) / this.cell));
    const cy0 = Math.max(0, Math.floor((y0 - this.minY) / this.cell));
    const cx1 = Math.min(this.gw - 1, Math.floor((x1 - this.minX) / this.cell));
    const cy1 = Math.min(this.gh - 1, Math.floor((y1 - this.minY) / this.cell));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const c = cy * this.gw + cx;
        for (let k = this.start[c]; k < this.start[c + 1]; k++) {
          yield this.order[k];
        }
      }
    }
  }
}

/**
 * Combine a selection mask (1 = selected, length n) with newly hit row indices. Returns a new
 * mask, or null when nothing is selected.
 */
export function combineSelection(
  prev: ByteMask | null,
  hits: Uint32Array,
  n: number,
  mode: SelectMode,
): ByteMask | null {
  if (mode === 'intersect') {
    if (!prev) return null;
    const hitSet = new Uint8Array(n);
    for (const i of hits) if (i < n) hitSet[i] = 1;
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = prev[i] && hitSet[i] ? 1 : 0;
    return countSelected(out) > 0 ? asByteMask(out) : null;
  }
  const out = mode === 'replace' || !prev ? new Uint8Array(n) : prev.slice();
  if (mode === 'remove') {
    if (!prev) return null;
    for (const i of hits) out[i] = 0;
  } else {
    for (const i of hits) out[i] = 1;
  }
  return countSelected(out) > 0 ? asByteMask(out) : null;
}

export function countSelected(mask: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < mask.length; i++) c += mask[i];
  return c;
}

/** Invert a selection within `scope` (indices that can be selected; all rows when undefined). */
export function invertSelection(mask: ByteMask | null, n: number, scope?: Uint32Array): ByteMask | null {
  const out = new Uint8Array(n);
  if (scope) {
    for (const i of scope) out[i] = mask && mask[i] ? 0 : 1;
  } else {
    for (let i = 0; i < n; i++) out[i] = mask && mask[i] ? 0 : 1;
  }
  return countSelected(out) > 0 ? asByteMask(out) : null;
}

/**
 * Pack a ByteMask (1 byte per row) into a BitMask (1 bit per row, LSB-first).
 * Equivalent to numpy.packbits(mask, bitorder="little").
 */
export function packBits(mask: ByteMask): BitMask {
  const out = new Uint8Array(Math.ceil(mask.length / 8));
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) out[i >> 3] |= 1 << (i & 7);
  }
  return asBitMask(out);
}

/**
 * Unpack a BitMask (1 bit per row, LSB-first) into a ByteMask (1 byte per row).
 * Equivalent to numpy.unpackbits(bits, count=n, bitorder="little").
 */
export function unpackBits(bits: BitMask, n: number): ByteMask {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = (bits[i >> 3] >> (i & 7)) & 1;
  }
  return asByteMask(out);
}

/**
 * Fade the colors of unselected points: mix them 75% toward the background and lower their alpha,
 * so the selection stands out in its own colors (in place).
 */
export function fadeUnselected(rgba: Uint8Array, mask: ByteMask, background: [number, number, number]): void {
  const n = Math.min(mask.length, rgba.length / 4);
  for (let i = 0; i < n; i++) {
    if (mask[i]) continue;
    const o = 4 * i;
    rgba[o] = Math.round(rgba[o] * 0.25 + background[0] * 0.75);
    rgba[o + 1] = Math.round(rgba[o + 1] * 0.25 + background[1] * 0.75);
    rgba[o + 2] = Math.round(rgba[o + 2] * 0.25 + background[2] * 0.75);
    rgba[o + 3] = Math.round(rgba[o + 3] * 0.5);
  }
}
