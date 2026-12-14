/**
 * Color column encoding, map palette, legend data.
 * Also: size-by-column and histogram filter.
 */

import type { Atlas } from '../atlas.svelte';
import type { ColorMeta, FileRef, SizeMeta, HistogramData } from '../../shared/protocol';
import { encodeCategorical, encodeConstant, encodeNumeric, gatherRgba } from '../color/encode';
import { CATEGORICAL, CVD_SAFE, DEFAULT_POINT_COLOR, NOISE_COLOR, hexToRgb } from '../color/colormaps';
import { mapPalette } from '../color/mapPalette';
import { placeGroupLabels } from '../labels/place';
import { vscode } from '../vscode';
import { fetchTyped } from '../vscode';
import { gatherU16, contrastText } from './utils';
import { applySelectionFade } from './selection';
import { plotBackground } from './render';
import { memoByIdentity } from './memo';
import { saveCentroids as saveCentroidsForThreshold, clearCentroids } from './stableColors';
import { changeHiddenCategories } from './undo';

// Memoize the pure O(n) histogram-filter computation by input identity.
// When the raw values array, range, length, and offset are all the same as the previous call,
// the Float32Array from the last call is returned without scanning the array again.
const _histFilterCore = (vals: Float32Array, lo: number, hi: number, length: number, offset: number): Float32Array => {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const v = vals[offset + i];
    out[i] = Number.isNaN(v) ? 0 : v >= lo && v <= hi ? 1 : 0;
  }
  return out;
};
// Two independent memo slots: one for the offset=0 (all-rows) call site and one for the
// offset>0 (anchors) call site. A single slot would ping-pong between the two calls that
// happen each render in showingAll mode, causing every call to miss.
const _memoHistFilterAll = memoByIdentity(_histFilterCore); // used when offset === 0
const _memoHistFilterAnchors = memoByIdentity(_histFilterCore); // used when offset > 0
export function _memoHistFilterCore(
  vals: Float32Array,
  lo: number,
  hi: number,
  length: number,
  offset: number,
): Float32Array {
  return offset === 0
    ? _memoHistFilterAll(vals, lo, hi, length, offset)
    : _memoHistFilterAnchors(vals, lo, hi, length, offset);
}

// ---- Colour by cluster -------------------------------------------------------

/**
 * Enable or disable cluster colouring.  When enabled the colorColumn is unset so
 * the two paths do not conflict; when disabled a plain recolor restores the default.
 */
export function setColorByCluster(atlas: Atlas, on: boolean): void {
  atlas.colorByCluster = on;
  if (on) {
    // Suspend column-based colouring while cluster colours are active.
    atlas.colorColumn = null;
    atlas.colorMeta = null;
    atlas.colorValues = null;
    atlas.mapColors = null;
    clearCentroids();
    recolorByClusters(atlas);
  } else {
    atlas.clusterPalette = null;
    atlas.recolor();
  }
}

/**
 * Encode cluster codes into RGBA, with the map palette (or CVD-safe palette),
 * grey noise points, then render.  Call after clusters are refreshed.
 */
export function recolorByClusters(atlas: Atlas): void {
  if (!atlas.colorByCluster || !atlas.cluster || !atlas.prepared || !atlas.anchorPos) {
    return;
  }
  const { codes, k } = atlas.cluster; // k = noise code
  const n = atlas.nKept;
  const palette = buildClusterPalette(atlas, k);
  // Store as single source of truth for legend, labels, and outlines.
  atlas.clusterPalette = palette;
  // Pre-compute RGB triples once per palette entry to avoid k repeated hex parses per point.
  const paletteRgb = palette.map((h) => hexToRgb(h));
  // codes[i] < k → cluster colour; codes[i] >= k → noise grey
  atlas.colorsAll = new Uint8Array(n * 4);
  const noiseRgb = hexToRgb(NOISE_COLOR);
  for (let i = 0; i < n; i++) {
    const c = codes[i];
    const o = i * 4;
    if (c >= k) {
      atlas.colorsAll[o] = noiseRgb[0];
      atlas.colorsAll[o + 1] = noiseRgb[1];
      atlas.colorsAll[o + 2] = noiseRgb[2];
      atlas.colorsAll[o + 3] = 200;
    } else {
      const [r, g, b] = paletteRgb[c % palette.length];
      atlas.colorsAll[o] = r;
      atlas.colorsAll[o + 1] = g;
      atlas.colorsAll[o + 2] = b;
      atlas.colorsAll[o + 3] = 255;
    }
  }
  applySelectionFade(atlas, atlas.colorsAll);
  atlas.colorsAnchors = atlas.prepared.needsProjection ? gatherRgba(atlas.colorsAll, atlas.anchorPos) : atlas.colorsAll;
  // Colour the outlines by cluster colour (each cluster may have multiple rings).
  const outlines = clusterOutlines(atlas);
  if (outlines) {
    atlas.renderer?.setOutlines(outlines.rings, undefined, outlines.colors);
  }
  atlas.render();
}

/**
 * Cluster outlines with one colour per ring (the cluster's palette colour), when points are
 * coloured by cluster; null otherwise. Used here and by the label update, which redraws outlines.
 */
export function clusterOutlines(
  atlas: Atlas,
): { rings: [number, number][][]; colors: [number, number, number, number][] } | null {
  const clusterRings = atlas.cluster?.outlines;
  if (!atlas.colorByCluster || !clusterRings || !clusterRings.length) {
    return null;
  }
  const palette = atlas.clusterPalette?.length ? atlas.clusterPalette : buildClusterPalette(atlas, clusterRings.length);
  const rings: [number, number][][] = [];
  const colors: [number, number, number, number][] = [];
  for (let ci = 0; ci < clusterRings.length; ci++) {
    const [r, g, b] = hexToRgb(palette[ci % palette.length]);
    for (const ring of clusterRings[ci]) {
      rings.push(ring);
      colors.push([r, g, b, 255]);
    }
  }
  return { rings, colors };
}

/** Build k colors for clusters using the active palette setting. */
function buildClusterPalette(atlas: Atlas, k: number): string[] {
  if (atlas.view.palette === 'cvd') {
    return Array.from({ length: k }, (_, i) => CVD_SAFE[i % CVD_SAFE.length]);
  }
  if (atlas.view.palette === 'map' && atlas.anchorXY && atlas.cluster) {
    // Use the map palette: derive centers from cluster codes on the anchor layout.
    const { codesAnchors } = atlas.cluster;
    const xy = atlas.anchorXY;
    const nA = atlas.prepared!.nAnchors;
    const centers = new Float64Array(k * 2).fill(NaN);
    for (const l of placeGroupLabels(
      xy,
      codesAnchors,
      nA,
      Array.from({ length: k }, (_, i) => String(i)),
      { stride: atlas.dims },
    )) {
      if (l.group < k) {
        centers[2 * l.group] = l.x;
        centers[2 * l.group + 1] = l.y;
      }
    }
    const dark = contrastText(plotBackground(atlas))[0] > 128;
    return mapPalette(centers, xy, nA, { dark }, (i) => CATEGORICAL[i % CATEGORICAL.length]);
  }
  // Tableau fallback.
  return Array.from({ length: k }, (_, i) => CATEGORICAL[i % CATEGORICAL.length]);
}

// ---- Size by column ----------------------------------------------------------

export function setSizeColumn(atlas: Atlas, c: number | null): void {
  atlas.sizeColumn = c;
  atlas.sizeValues = null;
  if (c === null) {
    atlas.render();
  } else {
    atlas.requestSizes();
  }
}

export function requestSizes(atlas: Atlas): void {
  if (atlas.sizeColumn !== null && atlas.prepared) {
    vscode.post({ type: 'sizes', column: atlas.sizeColumn });
  }
}

export async function onSizes(atlas: Atlas, column: number, file: FileRef, _meta: SizeMeta): Promise<void> {
  if (column !== atlas.sizeColumn) return;
  const raw = (await fetchTyped(file.uri, 'f32')) as Float32Array;
  if (raw.length !== atlas.nKept) return; // stale
  // Square-root scale: radius = pointSize * sqrt(normalised(v))
  // Clamp raw to [q01, q99] from meta, then sqrt-normalise to [0.5, 1.5] * pointSize.
  atlas.sizeValues = raw;
  atlas.render();
}

// Cache size min/max per sizeValues reference — avoids O(n) scan on every render frame.
let _sizeMinMaxCache: { vals: Float32Array; min: number; max: number } | null = null;

/**
 * Compute per-point radii in pixels: sqrt scale, clamped to [0.5, 10] × pointSize/3.
 * Returns null when no size column is active.
 */
export function buildRadii(atlas: Atlas, length: number, offset = 0): Float32Array | null {
  if (!atlas.sizeValues || atlas.sizeColumn === null) return null;
  const vals = atlas.sizeValues;
  if (vals.length < offset + length) return null;
  // Reuse cached min/max when sizeValues has not changed.
  if (!_sizeMinMaxCache || _sizeMinMaxCache.vals !== vals) {
    let min = Infinity,
      max = -Infinity;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (!Number.isNaN(v) && isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    _sizeMinMaxCache = { vals, min, max };
  }
  const { min, max } = _sizeMinMaxCache;
  const span = max > min ? max - min : 1;
  const base = atlas.view.pointSize;
  const radii = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const v = vals[offset + i];
    const norm = Number.isNaN(v) ? 0 : Math.max(0, Math.min(1, (v - min) / span));
    // sqrt maps [0,1] → [0,1]; scale to [0.5, 1.5] × base/2 pixel radii
    radii[i] = Math.max(0.5, Math.sqrt(norm) * base);
  }
  return radii;
}

// ---- Histogram filter --------------------------------------------------------

export function setHistColumn(atlas: Atlas, c: number | null): void {
  if (c === null) {
    atlas.histFilter = null;
    atlas.histData = null;
    atlas.histRawValues = null;
    atlas.histRawColumn = null;
    atlas.render();
    return;
  }
  // Keep existing range if same column, else reset.
  if (atlas.histFilter?.column !== c) {
    atlas.histFilter = null;
  }
  // Trigger kernel histogram computation and raw value fetch.
  if (atlas.prepared) {
    vscode.post({ type: 'histogram', column: c, nBins: 50 });
    vscode.post({ type: 'histValues', column: c });
  }
}

export function requestHistogram(atlas: Atlas): void {
  const col = atlas.histFilter?.column;
  if (col !== undefined && col !== null && atlas.prepared) {
    vscode.post({ type: 'histogram', column: col, nBins: 50 });
    vscode.post({ type: 'histValues', column: col });
  }
}

export function onHistogram(atlas: Atlas, column: number, data: HistogramData): void {
  atlas.histData = data;
  // If no range is set yet, default to the full range.
  if (!atlas.histFilter || atlas.histFilter.column !== column) {
    const lo = data.edges[0];
    const hi = data.edges[data.edges.length - 1];
    atlas.histFilter = { column, range: [lo, hi] };
  }
  atlas.render();
}

export async function onHistValues(atlas: Atlas, column: number, file: FileRef): Promise<void> {
  if (atlas.histFilter?.column !== column && atlas.histRawColumn !== column) return;
  const raw = (await fetchTyped(file.uri, 'f32')) as Float32Array;
  if (raw.length !== atlas.nKept) return; // stale
  atlas.histRawValues = raw;
  atlas.histRawColumn = column;
  atlas.render();
}

export function setHistRange(atlas: Atlas, range: [number, number] | null): void {
  const before = atlas.histFilter;
  if (range === null || !atlas.histFilter) {
    atlas.histFilter = null;
  } else {
    atlas.histFilter = { ...atlas.histFilter, range };
  }
  const after = atlas.histFilter;
  atlas.render();
  atlas.recordHistory({
    label: range === null ? 'Clear histogram filter' : 'Set histogram range',
    undo: () => {
      atlas.histFilter = before;
      atlas.render();
    },
    redo: () => {
      atlas.histFilter = after;
      atlas.render();
    },
    coalesceKey: 'histRange',
  });
}

/**
 * Build a Float32Array of histogram filter values (1 = in brush range, 0 = outside) for a
 * point set, given the per-kept-row raw column values for the histogram column.
 * Returns null when no histogram filter is active or values not yet loaded.
 */
export function buildHistFilterValues(atlas: Atlas, length: number, offset = 0): Float32Array | null {
  if (!atlas.histFilter || !atlas.histData) return null;
  const { column, range } = atlas.histFilter;
  if (!atlas.histRawValues || atlas.histRawColumn !== column) return null;
  const vals = atlas.histRawValues;
  if (vals.length < offset + length) return null;
  const [lo, hi] = range;
  // Use memoized core — same vals/lo/hi/length/offset → same Float32Array reference.
  return _memoHistFilterCore(vals, lo, hi, length, offset);
}

export function setColorColumn(atlas: Atlas, c: number | null): void {
  atlas.colorColumn = c;
  atlas.forceCategorical = false;
  atlas.colorMeta = null;
  atlas.colorValues = null;
  atlas.mapColors = null;
  clearCentroids();
  if (c === null) {
    atlas.recolor();
  } else {
    atlas.requestColors();
  }
}

export function requestColors(atlas: Atlas): void {
  if (atlas.colorColumn !== null && atlas.prepared) {
    vscode.post({ type: 'colors', column: atlas.colorColumn, forceCategorical: atlas.forceCategorical });
  }
}

export async function onColors(atlas: Atlas, column: number, file: FileRef, meta: ColorMeta): Promise<void> {
  if (column !== atlas.colorColumn) {
    return;
  }
  const values = await fetchTyped(file.uri, file.dtype);
  if (values.length !== atlas.nKept) {
    return; // stale (from a previous prepare)
  }
  atlas.colorValues = values as Float32Array | Uint16Array;
  atlas.colorMeta = meta;
  if (meta.kind === 'numeric') {
    // Apply user's saved range mode: 'full' = [min, max]; default ('robust' or unset) = [q02, q98].
    atlas.colorRange =
      atlas.view.colorRangeMode === 'full'
        ? [meta.min ?? 0, meta.max ?? 1]
        : [meta.q02 ?? meta.min ?? 0, meta.q98 ?? meta.max ?? 1];
  } else {
    atlas.colorRange = null;
  }
  atlas.mapColors = null;
  clearCentroids();
  if (atlas.phase === 'ready') {
    atlas.updateMapColors(false);
  }
  atlas.recolor();
}

export function recolor(atlas: Atlas): void {
  if (!atlas.prepared || !atlas.anchorPos) {
    return;
  }
  const n = atlas.nKept;
  const meta = atlas.colorMeta;
  if (!atlas.colorValues || !meta) {
    atlas.colorsAll = encodeConstant(n, DEFAULT_POINT_COLOR);
  } else if (meta.kind === 'numeric') {
    const [lo, hi] = atlas.colorRange ?? [meta.min ?? 0, meta.max ?? 1];
    atlas.colorsAll = encodeNumeric(
      atlas.colorValues as Float32Array,
      lo,
      hi,
      atlas.view.colormap,
      atlas.colorsAll ?? undefined,
    );
  } else {
    atlas.colorsAll = encodeCategorical(
      atlas.colorValues as Uint16Array,
      meta.categories.length,
      atlas.colorsAll ?? undefined,
      (i) => atlas.categoryColor(i),
    );
  }
  applySelectionFade(atlas, atlas.colorsAll);
  atlas.colorsAnchors = atlas.prepared.needsProjection ? gatherRgba(atlas.colorsAll, atlas.anchorPos) : atlas.colorsAll;
  atlas.render();
}

/** Point color of category i of the color column (or cluster i when colorByCluster). */
export function categoryColor(atlas: Atlas, i: number): string {
  // Cluster colours are the single source of truth when colorByCluster is active.
  if (atlas.colorByCluster && atlas.clusterPalette && i < atlas.clusterPalette.length) {
    return atlas.clusterPalette[i];
  }
  // D4: map-following palette when a settled assignment exists for this color column.
  // - First run / no settled assignment (mapColors = null): use CATEGORICAL in category order,
  //   so colors are stable and predictable throughout the run.
  // - Later runs (mapColors set from a prior settle): keep those colors during the run,
  //   so the map does not flash to a different palette on every parameter change.
  if (atlas.view.palette === 'map' && atlas.mapColors && i < atlas.mapColors.length) {
    return atlas.mapColors[i];
  }
  return CATEGORICAL[i % CATEGORICAL.length];
}

/**
 * Recompute the map-following palette from the current layout (when it settles, not on every
 * animation frame, so colors stay put while the layout converges), then recolor if asked.
 *
 * Also saves the computed centroid positions to stableColors for the threshold check on the
 * next live re-anneal (D4).
 */
export function updateMapColors(atlas: Atlas, recolorFlag = true): void {
  const meta = atlas.colorMeta;
  if (
    atlas.view.palette !== 'map' ||
    meta?.kind !== 'categorical' ||
    !atlas.colorValues ||
    !atlas.prepared ||
    !atlas.anchorXY ||
    !atlas.anchorPos
  ) {
    return;
  }
  let xy: Float32Array;
  let codes: Uint16Array;
  let n: number;
  if (atlas.projection === 'done' && atlas.allXY) {
    [xy, codes, n] = [atlas.allXY, atlas.colorValues as Uint16Array, atlas.nKept];
  } else {
    const all = atlas.colorValues as Uint16Array;
    [xy, codes, n] = [
      atlas.anchorXY,
      atlas.prepared.needsProjection ? gatherU16(all, atlas.anchorPos) : all,
      atlas.prepared.nAnchors,
    ];
  }
  const k = meta.categories.length;
  const centers = new Float64Array(k * 2).fill(NaN);
  for (const l of placeGroupLabels(xy, codes, n, meta.categories, { stride: atlas.dims })) {
    centers[2 * l.group] = l.x;
    centers[2 * l.group + 1] = l.y;
  }
  const dark = contrastText(plotBackground(atlas))[0] > 128;
  atlas.mapColors = mapPalette(centers, xy, n, { dark }, (i) => CATEGORICAL[i % CATEGORICAL.length]);
  // Save centroids for the next live-run threshold check (D4).
  saveCentroidsForThreshold(centers);
  if (recolorFlag) {
    atlas.recolor();
  }
}

// ---- Legend toggles ---------------------------------------------------------

/**
 * Toggle visibility of a category in the current color column.
 * When solo=true (alt-click), isolate that category (hide all others).
 * When all are hidden after a solo, show all instead.
 */
/** The codes a categorical legend lists: each category, "other" (k) and "missing" (k + 1) when present. */
export function legendCodes(meta: { categories: string[]; otherCount?: number; nullCount?: number }): number[] {
  const k = meta.categories.length;
  const codes = Array.from({ length: k }, (_, i) => i);
  if (meta.otherCount) codes.push(k);
  if (meta.nullCount) codes.push(k + 1);
  return codes;
}

export function toggleCategory(atlas: Atlas, catIndex: number, solo: boolean): void {
  const col = atlas.colorColumn;
  if (col === null || !atlas.colorMeta || atlas.colorMeta.kind !== 'categorical') return;
  const k = atlas.colorMeta.categories.length;
  const existing = atlas.hiddenCategories.get(col) ?? new Set<number>();
  const before = new Map(atlas.hiddenCategories);

  // Legend entries: the k categories, then "other" (code k) and "missing" (code k + 1) when present.
  const entries = legendCodes(atlas.colorMeta);
  let next: Set<number>;
  if (solo) {
    // Alt-click / double-click: hide all except catIndex; if already isolating this one, show all.
    const others = entries.filter((c) => c !== catIndex);
    const allOthersHidden = others.every((c) => existing.has(c)) && !existing.has(catIndex);
    next = allOthersHidden ? new Set() : new Set(others);
  } else {
    // Regular click / Shift-click: toggle this category.
    next = new Set(existing);
    if (next.has(catIndex)) {
      next.delete(catIndex);
    } else {
      next.add(catIndex);
    }
  }

  const newMap = new Map(atlas.hiddenCategories);
  if (next.size === 0) {
    newMap.delete(col);
  } else {
    newMap.set(col, next);
  }
  atlas.hiddenCategories = newMap;
  atlas.render();

  const categoryName = catIndex < k ? atlas.colorMeta.categories[catIndex] : catIndex === k ? 'other' : 'missing';
  const isNowHidden = next.has(catIndex);
  const after = new Map(atlas.hiddenCategories);
  atlas.recordHistory({
    label: isNowHidden ? `Hide category "${categoryName}"` : `Show category "${categoryName}"`,
    undo: () => {
      atlas.hiddenCategories = new Map(before);
      atlas.render();
    },
    redo: () => {
      atlas.hiddenCategories = new Map(after);
      atlas.render();
    },
  });
}

// ---- Fly to category --------------------------------------------------------

/**
 * Compute the axis-aligned bounding box (world space) of all anchor points
 * whose category code equals catIndex.  Returns null when no matching points
 * are found or the data are not ready.
 *
 * Uses anchorXY (never allXY) so the result is always available during the
 * layout run, and gathering the codes is a simple array walk.
 */
export function categoryBounds(
  xy: Float32Array,
  codes: Uint16Array,
  n: number,
  catIndex: number,
): [number, number, number, number] | null {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    if (codes[i] !== catIndex) continue;
    const x = xy[2 * i],
      y = xy[2 * i + 1];
    if (Number.isNaN(x) || Number.isNaN(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!isFinite(minX)) return null;
  return [minX, minY, maxX, maxY];
}

/**
 * Fly the viewport to the bounding box of a legend category.
 * Uses the best available coordinate set: allXY when the projection is done,
 * otherwise anchorXY.
 * In 3D mode, uses fit3D so the z extent is included and points stay in view
 * regardless of camera orientation.
 */
export function flyToCategory(atlas: Atlas, catIndex: number): void {
  const meta = atlas.colorMeta;
  if (meta?.kind !== 'categorical' || !atlas.prepared || !atlas.anchorXY) return;

  let xy: Float32Array;
  let codes: Uint16Array;
  let n: number;
  const all = atlas.colorValues as Uint16Array;

  if (atlas.projection === 'done' && atlas.allXY) {
    xy = atlas.allXY;
    codes = all;
    n = atlas.nKept;
  } else {
    xy = atlas.anchorXY;
    codes = atlas.prepared.needsProjection && atlas.anchorPos ? gatherU16(all, atlas.anchorPos) : (all as Uint16Array);
    n = atlas.prepared.nAnchors;
  }

  if (atlas.dims === 3) {
    // 3D: categoryBounds uses stride-2 (2D only); compute 3D bounds manually.
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity;
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      if (codes[i] !== catIndex) continue;
      const x = xy[3 * i],
        y = xy[3 * i + 1],
        z = xy[3 * i + 2];
      if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    if (!isFinite(minX)) return;
    // Build a temporary 3-element stride-3 array so fitBounds can call bounds3D on it.
    // fitBounds chooses fit3D in 3D; pass a fake 2D bound for the 2D branch (unused).
    atlas.renderer?.fit3D([minX, minY, minZ, maxX, maxY, maxZ], true);
    return;
  }

  const b = categoryBounds(xy, codes, n, catIndex);
  if (!b) return;
  // Use fitBounds so the around-label padding is included if active.
  if (atlas.renderer) {
    atlas.renderer.fit(b, true, atlas.legendWidth(), atlas.labels.labelStyle === 'around' ? 0.2 : 0);
    atlas.fittedZoom = atlas.renderer.fittedZoom;
  }
}

/** Show all hidden categories for the current color column. */
export function showAllCategories(atlas: Atlas): void {
  const col = atlas.colorColumn;
  if (col === null) return;
  changeHiddenCategories(atlas, 'Show all categories', () => {
    const next = new Map(atlas.hiddenCategories);
    next.delete(col);
    atlas.hiddenCategories = next;
    atlas.render();
  });
}

/** Whether a given category index is hidden for the current color column. */
export function isCategoryHidden(atlas: Atlas, catIndex: number): boolean {
  if (atlas.colorColumn === null) return false;
  return atlas.hiddenCategories.get(atlas.colorColumn)?.has(catIndex) ?? false;
}
