/**
 * Stable "Follows the map" colors (D4).
 *
 * On UMAP settle:
 *  1. Compute the new map palette.
 *  2. For live re-anneals, skip reassignment when the layout barely moved
 *     (centroid shift below THRESHOLD, normalized to the layout extent).
 *  3. Cross-fade the map canvas from the current colors to the new ones over
 *     300 ms (skipped when prefers-reduced-motion: reduce is set).
 *
 * Owned by Stream H. Only colors.ts and umap.svelte.ts call into this module.
 */

import type { Atlas } from '../atlas.svelte';
import { CATEGORICAL } from '../color/colormaps';
import { deltaEOklab, hexToOklch, mapPalette, MIN_DELTA_E } from '../color/mapPalette';
import { placeGroupLabels } from '../labels/place';
import { contrastText, gatherU16 } from './utils';
import { plotBackground } from './render';

// ---- Threshold ---------------------------------------------------------------

/**
 * Maximum normalized centroid shift below which a live re-anneal does not
 * reshuffle the map palette.  Expressed as a fraction of the layout's larger
 * extent (width or height in world units).
 */
export const CENTROID_SHIFT_THRESHOLD = 0.05;

/**
 * Compute the weighted-average centroid shift between two runs, normalized to
 * the layout's bounding-box extent.  Returns a value in [0, ∞); 0 means no
 * change.
 *
 * @param oldCenters  k×2 flat array from the previous settle (NaN = missing).
 * @param newCenters  k×2 flat array from the new settle (NaN = missing).
 * @param xy          2D point coordinates (n × 2 flat).
 * @param n           Number of points (may be nAnchors or nKept).
 * @returns Normalized shift, or Infinity when no reference extent is available.
 */
export function centroidShift(
  oldCenters: Float64Array,
  newCenters: Float64Array,
  xy: Float32Array,
  n: number,
): number {
  if (oldCenters.length !== newCenters.length || n === 0) return Infinity;
  const k = oldCenters.length / 2;

  // Compute the layout bounding-box extent for normalization.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = xy[2 * i];
    const y = xy[2 * i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const extent = Math.max(maxX - minX, maxY - minY);
  if (!Number.isFinite(extent) || extent === 0) return Infinity;

  let totalShift = 0;
  let count = 0;
  for (let g = 0; g < k; g++) {
    const ox = oldCenters[2 * g];
    const oy = oldCenters[2 * g + 1];
    const nx = newCenters[2 * g];
    const ny = newCenters[2 * g + 1];
    if (!Number.isFinite(ox) || !Number.isFinite(nx)) continue;
    totalShift += Math.hypot(nx - ox, ny - oy) / extent;
    count++;
  }
  return count === 0 ? Infinity : totalShift / count;
}

// ---- Minimum-ΔE guard -------------------------------------------------------

/**
 * Returns true when every pair in the hex palette has OKLab ΔE ≥ MIN_DELTA_E.
 * Returns false (force reassignment) if any pair is too close, so that a live
 * re-anneal that barely moves centroids does not silently keep a colliding palette.
 */
function paletteIsDistinct(colors: string[]): boolean {
  for (let i = 0; i < colors.length; i++) {
    const [l1, c1, h1] = hexToOklch(colors[i]);
    for (let j = i + 1; j < colors.length; j++) {
      const [l2, c2, h2] = hexToOklch(colors[j]);
      if (deltaEOklab(l1, c1, h1, l2, c2, h2) < MIN_DELTA_E) return false;
    }
  }
  return true;
}

// ---- Centroid storage for threshold check ------------------------------------

/** Centroid positions saved at the last palette-assignment settle. */
let _prevCenters: Float64Array | null = null;

/** Save centroid positions after a successful palette assignment. */
export function saveCentroids(centers: Float64Array): void {
  _prevCenters = centers;
}

/** Retrieve the centroid positions from the last settle, or null. */
export function savedCentroids(): Float64Array | null {
  return _prevCenters;
}

/** Clear saved centroids (called when data is re-prepared). */
export function clearCentroids(): void {
  _prevCenters = null;
}

// ---- Centroid computation ----------------------------------------------------

/**
 * Compute per-category centroid positions from the current layout.
 * Uses allXY (full placement) when available; otherwise anchorXY.
 * Returns a k×2 Float64Array (NaN where a category has no points).
 */
export function computeCentroids(atlas: Atlas): Float64Array | null {
  const meta = atlas.colorMeta;
  if (
    meta?.kind !== 'categorical' ||
    !atlas.colorValues ||
    !atlas.prepared ||
    !atlas.anchorXY
  ) {
    return null;
  }
  let xy: Float32Array;
  let codes: Uint16Array;
  let n: number;
  if (atlas.projection === 'done' && atlas.allXY) {
    xy = atlas.allXY;
    codes = atlas.colorValues as Uint16Array;
    n = atlas.nKept;
  } else {
    xy = atlas.anchorXY;
    const all = atlas.colorValues as Uint16Array;
    codes = atlas.prepared.needsProjection && atlas.anchorPos ? gatherU16(all, atlas.anchorPos) : all;
    n = atlas.prepared.nAnchors;
  }
  const k = meta.categories.length;
  const centers = new Float64Array(k * 2).fill(NaN);
  for (const l of placeGroupLabels(xy, codes, n, meta.categories, { stride: atlas.dims })) {
    if (l.group < k) {
      centers[2 * l.group] = l.x;
      centers[2 * l.group + 1] = l.y;
    }
  }
  return centers;
}

// ---- Map palette assignment --------------------------------------------------

/**
 * Compute the map-following palette from given centroid positions.
 * Returns a hex-color array of length k (k = centers.length / 2).
 */
export function assignMapPalette(
  atlas: Atlas,
  centers: Float64Array,
  xy: Float32Array,
  n: number,
): string[] {
  const dark = contrastText(plotBackground(atlas))[0] > 128;
  return mapPalette(centers, xy, n, { dark }, (i) => CATEGORICAL[i % CATEGORICAL.length]);
}

// ---- Cross-fade --------------------------------------------------------------

/** Active cross-fade state. Module-level (one fade at a time). */
let _fadeFrom: Uint8Array | null = null;
let _fadeTo: Uint8Array | null = null;
let _fadeFromAnchors: Uint8Array | null = null;
let _fadeToAnchors: Uint8Array | null = null;
let _fadeStart = 0;
let _fadeDuration = 300;
let _fadeAtlas: Atlas | null = null;
let _fadeRafId = 0;

/** True while a cross-fade animation is running. */
export function isCrossFadeActive(): boolean {
  return _fadeAtlas !== null;
}

/** Cancel any running cross-fade immediately (snap to target). */
export function cancelCrossFade(): void {
  if (_fadeAtlas && _fadeTo) {
    _fadeAtlas.colorsAll = _fadeTo;
    _fadeAtlas.colorsAnchors = _fadeToAnchors ?? _fadeTo;
    _fadeAtlas.render();
  }
  _fadeFrom = null;
  _fadeTo = null;
  _fadeFromAnchors = null;
  _fadeToAnchors = null;
  _fadeAtlas = null;
  if (_fadeRafId) {
    cancelAnimationFrame(_fadeRafId);
    _fadeRafId = 0;
  }
}

/** Returns true when prefers-reduced-motion: reduce is set. */
function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

// O4: persistent blend buffers, resized only when point count changes.
// At 1M rows (4 bytes/point) each is 4 MB; allocating them 60× per second of
// cross-fade (18 frames × 2 calls) would produce ~1.4 GB/s of GC pressure.
let _blendBufAll: Uint8Array | null = null;
let _blendBufAnchors: Uint8Array | null = null;

/** Interpolate two Uint8Arrays component-wise at factor t (0=from, 1=to).
 * Writes into a persistent buffer (resized only when length changes) to avoid
 * per-frame allocation. */
function blendColors(from: Uint8Array, to: Uint8Array, t: number, isAnchors = false): Uint8Array {
  const n = Math.min(from.length, to.length);
  let buf = isAnchors ? _blendBufAnchors : _blendBufAll;
  if (!buf || buf.length !== n) {
    buf = new Uint8Array(n);
    if (isAnchors) _blendBufAnchors = buf;
    else _blendBufAll = buf;
  }
  for (let i = 0; i < n; i++) {
    buf[i] = Math.round(from[i] + t * (to[i] - from[i]));
  }
  return buf;
}

function tickFade(): void {
  if (!_fadeAtlas || !_fadeFrom || !_fadeTo) return;
  const elapsed = performance.now() - _fadeStart;
  const t = Math.min(1, elapsed / _fadeDuration);

  // Test-harness trace hook: record per-frame color for a specific point index.
  // Activated when the page sets `window.__fadeTracePoint` to a valid index.
  // biome-ignore lint/suspicious/noExplicitAny: window extension for test-harness trace hook; __fadeTracePoint is not in TypeScript lib DOM types
  const traceWin = typeof window !== 'undefined' ? (window as any) : null;
  const tracePt: number | null | undefined = traceWin?.__fadeTracePoint;
  if (traceWin && tracePt != null && tracePt >= 0 && _fadeAtlas.colorsAll) {
    const o = tracePt * 4;
    const ca = _fadeAtlas.colorsAll;
    if (!traceWin.__fadeTrace) traceWin.__fadeTrace = [];
    traceWin.__fadeTrace.push([Math.round(elapsed), ca[o], ca[o + 1], ca[o + 2]]);
  }

  if (t >= 1) {
    // Snap to target.
    _fadeAtlas.colorsAll = _fadeTo;
    _fadeAtlas.colorsAnchors = _fadeToAnchors ?? _fadeTo;
    _fadeAtlas.render();
    _fadeFrom = null;
    _fadeTo = null;
    _fadeFromAnchors = null;
    _fadeToAnchors = null;
    _fadeAtlas = null;
    _fadeRafId = 0;
    return;
  }

  _fadeAtlas.colorsAll = blendColors(_fadeFrom, _fadeTo, t, false);
  if (_fadeFromAnchors && _fadeToAnchors) {
    _fadeAtlas.colorsAnchors = blendColors(_fadeFromAnchors, _fadeToAnchors, t, true);
  } else {
    _fadeAtlas.colorsAnchors = _fadeAtlas.colorsAll;
  }
  _fadeAtlas.render();
  _fadeRafId = requestAnimationFrame(tickFade);
}

/**
 * Start a cross-fade from fromColors/fromAnchors to toColors/toAnchors over
 * `duration` ms.  `atlas.colorsAll` will be overwritten on each animation frame.
 */
function startCrossFade(
  atlas: Atlas,
  fromColors: Uint8Array,
  toColors: Uint8Array,
  fromAnchors: Uint8Array | null,
  toAnchors: Uint8Array | null,
  duration: number,
): void {
  // Cancel any in-progress fade.
  if (_fadeAtlas) cancelCrossFade();

  _fadeFrom = fromColors;
  _fadeTo = toColors;
  _fadeFromAnchors = fromAnchors;
  _fadeToAnchors = toAnchors;
  _fadeStart = performance.now();
  _fadeDuration = duration;
  _fadeAtlas = atlas;

  // Set atlas to the from-colors first so the first rendered frame shows
  // the pre-settle colors while the rAF loop picks up.
  atlas.colorsAll = fromColors;
  atlas.colorsAnchors = fromAnchors ?? fromColors;
  atlas.render();

  _fadeRafId = requestAnimationFrame(tickFade);
}

// ---- Public entry point -------------------------------------------------------

/**
 * Called from the UMAP `done` handler in umap.svelte.ts.
 *
 * - Checks whether the layout changed enough to reassign the palette
 *   (threshold test for live re-anneals).
 * - Assigns the new map palette.
 * - Cross-fades the map from the previous colors to the new ones (300 ms,
 *   or instant when prefers-reduced-motion is set).
 *
 * This function MUST be called after `atlas.phase = 'ready'` is set, so that
 * `categoryColor` picks up `mapColors` for the target recolor.
 */
export function settleColors(atlas: Atlas): void {
  // Cancel any running fade from a prior settle.
  if (_fadeAtlas) cancelCrossFade();

  const meta = atlas.colorMeta;
  if (
    atlas.view.palette !== 'map' ||
    meta?.kind !== 'categorical' ||
    !atlas.colorValues ||
    !atlas.prepared ||
    !atlas.anchorXY
  ) {
    // Not in map-palette mode: just recolor without fading.
    atlas.recolor();
    return;
  }

  // 1. Capture the current (pre-settle) colors.
  const fromColors = atlas.colorsAll?.slice() ?? null;
  const fromAnchors = atlas.colorsAnchors?.slice() ?? null;

  // 2. Compute new centroids.
  const newCenters = computeCentroids(atlas);
  if (!newCenters) {
    atlas.recolor();
    return;
  }

  // 3. Threshold check for live re-anneals.
  if (atlas.liveRun && _prevCenters) {
    const xy = atlas.projection === 'done' && atlas.allXY ? atlas.allXY : atlas.anchorXY!;
    const n =
      atlas.projection === 'done' && atlas.allXY ? atlas.nKept : atlas.prepared.nAnchors;
    const shift = centroidShift(_prevCenters, newCenters, xy, n);
    if (shift < CENTROID_SHIFT_THRESHOLD) {
      // Layout barely moved; keep existing colors — UNLESS the current palette
      // has colliding colors (ΔE < MIN_DELTA_E).  A prior run may have set a
      // bad palette (e.g., from an initial anchors-only layout before UMAP ran),
      // and we must not freeze that in place indefinitely.
      const currentColors = atlas.mapColors;
      if (currentColors && paletteIsDistinct(currentColors)) {
        atlas.recolor();
        return;
      }
      // Fall through to reassign — palette is colliding.
    }
  }

  // 4. Assign the new palette.
  const xy = atlas.projection === 'done' && atlas.allXY ? atlas.allXY : atlas.anchorXY!;
  const n =
    atlas.projection === 'done' && atlas.allXY ? atlas.nKept : atlas.prepared.nAnchors;
  atlas.mapColors = assignMapPalette(atlas, newCenters, xy, n);
  _prevCenters = newCenters;

  // 5. Build the target colors (recolor now uses the new mapColors).
  atlas.recolor();
  const toColors = atlas.colorsAll?.slice() ?? null;
  const toAnchors = atlas.colorsAnchors?.slice() ?? null;

  // 6. Skip fade if colors didn't change or we have nothing to fade from.
  if (!fromColors || !toColors) return;
  if (fromColors.length !== toColors.length) return;
  let same = true;
  for (let i = 0; i < fromColors.length; i += 4) {
    if (
      fromColors[i] !== toColors[i] ||
      fromColors[i + 1] !== toColors[i + 1] ||
      fromColors[i + 2] !== toColors[i + 2]
    ) {
      same = false;
      break;
    }
  }
  if (same) return;

  // 7. Cross-fade.
  const duration = prefersReducedMotion() ? 0 : 300;
  if (duration === 0) return; // target already applied by step 5

  startCrossFade(atlas, fromColors, toColors, fromAnchors, toAnchors, duration);
}
