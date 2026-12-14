/**
 * Label placement: label source, label codes, updateLabels.
 * Implements typography options, draggable labels, multi-level labels, highlighted badge labels,
 * and labels around the map with leader lines.
 */

import { clusterOutlines } from './colors';
import type { Atlas } from '../atlas.svelte';
import type { ColorMeta, FileRef, LabelOptions } from '../../shared/protocol';
import { vscode, fetchTyped } from '../vscode';
import { collisionPriorities, labelSizes, placeGroupLabels, type GroupLabel, type PlaceOptions } from '../labels/place';
import { hexToRgb } from '../color/colormaps';
import { toHex } from '../logic';
import { gatherU16, contrastText, labelTextColor, fontFamily as editorFontFamily } from './utils';
import { fitForLabelStyle } from './render';
import { MAX_LABELS, LABEL_INTERVAL_MS } from './types';
import { ensureFont } from '../fonts';
import type { MapLabel } from '../render/renderer';
import { buildAroundLabelGroups } from '../labels/around';
import { groupExtents2D, groupExtents3D, type Box2D, type Box3D, type Extent2D, type Extent3D } from '../render/boxes';

// ---------------------------------------------------------------------------
// Coarse label placement cache
//
// placeGroupLabels is O(n) with a k×grid histogram pass.  It is called on
// every view-state change (60 Hz while panning) even though the positions are
// in world space and do not depend on the camera.  The result is cached by the
// identity of its inputs.  On a cache hit only the zoom-dependent parts
// (fineAlpha, collision priorities) are recomputed.
// ---------------------------------------------------------------------------

interface PlacementEntry {
  xy: Float32Array;
  codes: ArrayLike<number>;
  n: number;
  names: string[];
  optsKey: string;
  placed: GroupLabel[];
  groupWorldZ: Map<string, number> | null;
}

interface ColorEntry {
  codes: ArrayLike<number>;
  rgba: ArrayLike<number>;
  k: number;
  result: ([number, number, number] | null)[];
}

// Module-level caches (Atlas is a singleton in the browser).
let _mainEntry: PlacementEntry | null = null;
let _fineEntry: PlacementEntry | null = null;
let _colorEntry: ColorEntry | null = null;
// WeakMap-based cache for groupWorldZ: keyed by (xy identity, codes identity).
// Independent of _mainEntry so cache hits persist across any _mainEntry replacement.
const _groupWorldZCache = new WeakMap<Float32Array, WeakMap<object, Map<string, number>>>();
// Single-slot cache for groupExtents3D: xy + codes identity + k.
// groupExtents3D is O(n) at 1M points (~600 ms); calling it every updateLabels would
// dominate the label hot path. Cache it independently of _mainEntry.
const _extents3DCache = new WeakMap<Float32Array, WeakMap<object, (import('../render/boxes').Extent3D | null)[]>>();

// rAF id for the ready-phase label update throttle.
let _labelRafId: number | undefined;

function placementOptsKey(opts: PlaceOptions, dims: 2 | 3): string {
  return `${opts.mode ?? 'peak'}|${opts.maxPerGroup ?? 3}|${opts.minShare ?? 0.1}|${opts.maxLabels ?? 0}|${dims}`;
}

function entryMatches(
  e: PlacementEntry,
  xy: Float32Array,
  codes: ArrayLike<number>,
  n: number,
  names: string[],
  key: string,
): boolean {
  return e.xy === xy && e.codes === codes && e.n === n && e.names === names && e.optsKey === key;
}

/** Cached placeGroupLabels — returns the previous result when inputs are identical.
 * Exported so vitest can test the cache logic without going through updateLabels. */
export function cachedPlace(
  xy: Float32Array,
  codes: ArrayLike<number>,
  n: number,
  names: string[],
  opts: PlaceOptions,
  dims: 2 | 3,
  isFine: boolean,
): GroupLabel[] {
  const key = placementOptsKey(opts, dims);
  const entry = isFine ? _fineEntry : _mainEntry;
  if (entry && entryMatches(entry, xy, codes, n, names, key)) return entry.placed;
  performance.mark('atlas-placeGroupLabels-start');
  const placed = placeGroupLabels(xy, codes, n, names, { ...opts, stride: dims });
  performance.mark('atlas-placeGroupLabels-end');
  performance.measure('atlas-placeGroupLabels', 'atlas-placeGroupLabels-start', 'atlas-placeGroupLabels-end');
  const newEntry: PlacementEntry = { xy, codes, n, names, optsKey: key, placed, groupWorldZ: null };
  if (isFine) _fineEntry = newEntry;
  else _mainEntry = newEntry;
  return placed;
}

/**
 * Compute groupWorldZ (mean Z per group) with caching.
 * Uses a WeakMap keyed by (xy identity, codes identity) so the result survives
 * across _mainEntry replacements and is computed at most once per unique combination.
 * Exported for testing.
 */
export function _cachedGroupWorldZ(
  xy: Float32Array,
  codes: ArrayLike<number>,
  n: number,
  names: string[],
): Map<string, number> {
  let byXY = _groupWorldZCache.get(xy);
  if (!byXY) {
    byXY = new WeakMap();
    _groupWorldZCache.set(xy, byXY);
  }
  const cached = byXY.get(codes as object);
  if (cached !== undefined) return cached;
  const result = computeGroupWorldZ(xy, codes, n, names);
  byXY.set(codes as object, result);
  return result;
}

function computeGroupWorldZ(
  xy: Float32Array,
  codes: ArrayLike<number>,
  n: number,
  names: string[],
): Map<string, number> {
  const sumZ: Record<string, number> = {};
  const cntZ: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const code = codes[i];
    if (code < 0 || code >= names.length) continue;
    const z = xy[i * 3 + 2];
    if (!isFinite(z)) continue;
    const name = names[code];
    sumZ[name] = (sumZ[name] ?? 0) + z;
    cntZ[name] = (cntZ[name] ?? 0) + 1;
  }
  return new Map(Object.keys(sumZ).map((name) => [name, sumZ[name] / cntZ[name]]));
}

/**
 * Cached groupExtents3D — avoids the O(n) pass when (xy, codes) are unchanged.
 * Uses the same WeakMap pattern as _cachedGroupWorldZ.
 * Exported for testing.
 */
export function _cachedGroupExtents3D(
  xy: Float32Array,
  codes: ArrayLike<number>,
  k: number,
): (import('../render/boxes').Extent3D | null)[] {
  let byXY = _extents3DCache.get(xy);
  if (!byXY) {
    byXY = new WeakMap();
    _extents3DCache.set(xy, byXY);
  }
  const cached = byXY.get(codes as object);
  if (cached !== undefined) return cached;
  performance.mark('atlas-groupExtents3D-start');
  const result = groupExtents3D(xy, codes as Uint16Array, k);
  performance.mark('atlas-groupExtents3D-end');
  performance.measure('atlas-groupExtents3D', 'atlas-groupExtents3D-start', 'atlas-groupExtents3D-end');
  byXY.set(codes as object, result);
  return result;
}

/** Cached groupMeanColors — avoids repeating the O(n) pass when inputs are unchanged. */
function cachedGroupMeanColors(
  codes: ArrayLike<number>,
  rgba: ArrayLike<number>,
  k: number,
): ([number, number, number] | null)[] {
  if (_colorEntry && _colorEntry.codes === codes && _colorEntry.rgba === rgba && _colorEntry.k === k) {
    return _colorEntry.result;
  }
  const result = groupMeanColors(codes, rgba, k);
  _colorEntry = { codes, rgba, k, result };
  return result;
}

/**
 * Invalidate all placement caches.  Call after any change that makes the
 * cached positions stale (normally handled automatically via input-identity
 * comparison, but useful in tests).
 */
export function invalidateLabelCache(): void {
  _mainEntry = null;
  _fineEntry = null;
  _colorEntry = null;
}

// ---------------------------------------------------------------------------
// Weight range helpers
// ---------------------------------------------------------------------------

/**
 * Per-label font weight interpolated from minWeight (smallest group) to maxWeight (largest group),
 * proportional to the square root of the count. Only 3 distinct buckets are exposed to deck.gl
 * since each TextLayer weight generates a separate glyph atlas.
 *
 * Exported so vitest can test it.
 */
export function weightRange(counts: number[], minWeight: number, maxWeight: number): number[] {
  if (counts.length === 0) return [];
  if (minWeight === maxWeight) return counts.map(() => minWeight);
  const top = Math.sqrt(Math.max(...counts, 0));
  if (top <= 0) return counts.map(() => minWeight);
  // Quantize into 3 buckets to limit the number of TextLayers.
  const buckets = [minWeight, Math.round((minWeight + maxWeight) / 2 / 100) * 100, maxWeight];
  return counts.map((c) => {
    const t = Math.sqrt(Math.max(0, c)) / top;
    const idx = t < 0.33 ? 0 : t < 0.67 ? 1 : 2;
    return buckets[idx];
  });
}

// ---------------------------------------------------------------------------
// Drag offset helpers
// ---------------------------------------------------------------------------

/**
 * Match stored drag offsets (keyed by group name) to new group names after reclustering.
 * Exact name matches are retained; unmatched names are dropped.
 */
export function matchDragOffsets(
  offsets: Record<string, [number, number]> | undefined,
  newNames: string[],
): Record<string, [number, number]> {
  if (!offsets) return {};
  const result: Record<string, [number, number]> = {};
  for (const name of newNames) {
    if (offsets[name]) result[name] = offsets[name];
  }
  return result;
}

/** Set or clear the drag offset for a label. Called from atlas methods.
 *  Offsets are in map coordinates (world units). */
export function setDragOffset(atlas: Atlas, key: string, offset: [number, number] | null): void {
  const existing = atlas.labels.dragOffsets ?? {};
  if (offset === null) {
    const next = { ...existing };
    delete next[key];
    atlas.labels = { ...atlas.labels, dragOffsets: next, dragOffsetsVersion: 'v2map' };
  } else {
    atlas.labels = { ...atlas.labels, dragOffsets: { ...existing, [key]: offset }, dragOffsetsVersion: 'v2map' };
  }
  atlas.persist();
  updateLabels(atlas);
}

/** Clear all drag offsets. Called from "Reset all label positions" button. */
export function resetAllDragOffsets(atlas: Atlas): void {
  atlas.labels = { ...atlas.labels, dragOffsets: {}, dragOffsetsVersion: 'v2map' };
  atlas.persist();
  updateLabels(atlas);
}

/**
 * Freeze the current around-label layout.
 * Stores the current on-screen around-label positions as absolute world coordinates.
 * After freezing, the labels don't move with the auto-computed ring; they behave like dragged labels.
 * @param aroundLabelGroups – the current computed around-label data from atlas.aroundLabelGroups
 * @param projectWorld – the renderer's projectWorld function (inverse: unproject is passed separately)
 * @param unproject – the renderer's unproject function
 */
export function freezeAroundLayout(atlas: Atlas, screenPositions: Record<string, [number, number]>): void {
  if (Object.keys(screenPositions).length === 0) return;
  const renderer = atlas.renderer;
  if (!renderer) return;
  const frozen: Record<string, [number, number]> = {};
  for (const [key, [sx, sy]] of Object.entries(screenPositions)) {
    const world = renderer.unproject(sx, sy);
    frozen[key] = world;
  }
  atlas.labels = { ...atlas.labels, frozenAroundLayout: frozen };
  atlas.persist();
}

/**
 * Freeze around-labels at current positions, or set a pending flag so the
 * overlay passes real positions on its next render tick.
 */
export function freezeAroundLayoutMaybeDeferred(
  atlas: Atlas,
  screenPositions?: Record<string, [number, number]>,
): void {
  if (screenPositions) {
    freezeAroundLayout(atlas, screenPositions);
  } else {
    atlas._pendingFreezeAroundLayout = true;
  }
}

/** Clear the frozen around-label layout. */
export function thawAroundLayout(atlas: Atlas): void {
  atlas.labels = { ...atlas.labels, frozenAroundLayout: undefined };
  atlas.persist();
}

// ---------------------------------------------------------------------------
// Fine-column codes
// ---------------------------------------------------------------------------

/** Fetch and store label codes for the secondary (fine) column. */
export function requestFineLabelCodes(atlas: Atlas): void {
  const fc = atlas.labels.fineColumn;
  if (fc !== null && fc !== undefined && !atlas.labels.clusters && atlas.prepared) {
    vscode.post({ type: 'labelCodes', column: fc, maxCategories: MAX_LABELS, purpose: 'labels' });
  }
}

// ---------------------------------------------------------------------------
// Source / options setters
// ---------------------------------------------------------------------------

export function setLabelSource(atlas: Atlas, source: number | 'clusters' | null): void {
  const clusters = source === 'clusters';
  atlas.labels = { ...atlas.labels, column: typeof source === 'number' ? source : null, clusters };
  atlas.labelCount = 0;
  atlas.renderer?.setLabels([]);
  atlas.renderer?.setOutlines([]);
  atlas.labelMeta = null;
  atlas.labelCodes = null;
  atlas.labelCodesAnchors = null;
  atlas.fineLabelCodes = null;
  atlas.fineLabelCodesAnchors = null;
  atlas.fineLabelMeta = null;
  if (typeof source === 'number') {
    requestLabelCodes(atlas);
  } else if (clusters) {
    atlas.refreshClusters();
  }
  updateLabels(atlas);
}

export function setLabelColumn(atlas: Atlas, c: number | null): void {
  setLabelSource(atlas, c);
}

/**
 * Label option keys that are purely display-only (do not trigger kernel requests or
 * cluster recomputation that is hard to undo).  Changes to these keys are recorded
 * in the undo history.
 */
const UNDOABLE_LABEL_OPTION_KEYS = new Set<keyof LabelOptions>([
  'minSize',
  'maxSize',
  'fontFamily',
  'fontWeight',
  'minFontWeight',
  'maxFontWeight',
  'haloWidth',
  'haloColor',
  'lineSpacing',
  'wrapWidth',
  'textCase',
  'colorText',
  'outlines',
  'outlineStyle',
  'labelStyle',
  'leaderStyle',
  'leaderColor',
  'leaderWidth',
  'highlightGroups',
  'detail',
  'multiLevel',
  'placement',
  'maxPerGroup',
  'minRegionShare',
  'maxLabels',
]);

/** The placement options for placeGroupLabels from the label settings. */
function placeOptions(o: LabelOptions, dims: 2 | 3): PlaceOptions {
  return {
    mode: o.placement ?? 'peak',
    maxPerGroup: o.maxPerGroup,
    minShare: o.minRegionShare,
    maxLabels: o.maxLabels,
    stride: dims,
  };
}

export function setLabelOptions(atlas: Atlas, o: Partial<LabelOptions>): void {
  const prev = atlas.labels;

  // Decide whether to record history before applying the change.
  const changedKeys = (Object.keys(o) as (keyof LabelOptions)[]).filter(
    (k) => (o as unknown as Record<string, unknown>)[k] !== (prev as unknown as Record<string, unknown>)[k],
  );
  const isUndoable = changedKeys.length > 0 && changedKeys.every((k) => UNDOABLE_LABEL_OPTION_KEYS.has(k));
  const beforeLabels = isUndoable ? { ...prev } : null;

  atlas.labels = { ...atlas.labels, ...o };
  if (atlas.labels.clusters && o.detail !== undefined && o.detail !== prev.detail) {
    atlas.refreshClusters();
  } else if (atlas.labels.clusters && o.multiLevel !== undefined && o.multiLevel !== prev.multiLevel) {
    atlas.refreshClusters();
  } else if (atlas.labels.clusters && o.nameBy !== undefined && o.nameBy !== prev.nameBy) {
    atlas.nameClusters();
  } else if (!atlas.labels.clusters && o.fineColumn !== undefined && o.fineColumn !== prev.fineColumn) {
    requestFineLabelCodes(atlas);
  }
  updateLabels(atlas);

  if (isUndoable && beforeLabels) {
    const afterLabels = { ...atlas.labels };
    const firstKey = changedKeys[0]!;
    atlas.recordHistory({
      label: labelOptionHistoryLabel(firstKey, changedKeys),
      undo: () => {
        atlas.labels = beforeLabels;
        updateLabels(atlas);
      },
      redo: () => {
        atlas.labels = afterLabels;
        updateLabels(atlas);
      },
      coalesceKey: `labelOptions:${changedKeys.sort().join(',')}`,
    });
  }
}

function labelOptionHistoryLabel(firstKey: keyof LabelOptions, keys: (keyof LabelOptions)[]): string {
  if (keys.length > 1) return 'Change label options';
  const map: Partial<Record<keyof LabelOptions, string>> = {
    minSize: 'Change smallest label size',
    maxSize: 'Change largest label size',
    fontFamily: 'Change label font',
    fontWeight: 'Change label font weight',
    minFontWeight: 'Change label min font weight',
    maxFontWeight: 'Change label max font weight',
    haloWidth: 'Change label halo width',
    haloColor: 'Change label halo color',
    lineSpacing: 'Change label line spacing',
    wrapWidth: 'Change label wrap width',
    textCase: 'Change label case',
    colorText: 'Change colored labels',
    outlines: 'Toggle cluster outlines',
    labelStyle: 'Change label style',
    leaderStyle: 'Change leader style',
    leaderColor: 'Change leader color',
    leaderWidth: 'Change leader width',
    highlightGroups: 'Change highlighted labels',
    detail: 'Change cluster detail',
    multiLevel: 'Toggle multi-level labels',
  };
  return map[firstKey] ?? 'Change label options';
}

export function requestLabelCodes(atlas: Atlas): void {
  if (atlas.labels.column !== null && !atlas.labels.clusters && atlas.prepared) {
    vscode.post({ type: 'labelCodes', column: atlas.labels.column, maxCategories: MAX_LABELS });
  }
}

export async function onLabelCodes(
  atlas: Atlas,
  column: number,
  file: FileRef,
  meta: ColorMeta,
  purpose: 'labels' | 'names',
): Promise<void> {
  if (meta.kind !== 'categorical') {
    return;
  }
  const wanted =
    purpose === 'names'
      ? atlas.labels.clusters && atlas.labels.nameBy === column
      : !atlas.labels.clusters && (column === atlas.labels.column || column === atlas.labels.fineColumn);
  if (!wanted) {
    return;
  }
  const codes = (await fetchTyped(file.uri, 'u16')) as Uint16Array;
  if (codes.length !== atlas.nKept || !atlas.anchorPos) {
    return; // stale
  }
  if (purpose === 'names') {
    if (atlas.labels.clusters && atlas.labels.nameBy === column) {
      atlas.nameSource = { column, codes, meta };
      atlas.nameClusters();
      updateLabels(atlas);
    }
    return;
  }
  if (atlas.labels.clusters) return;

  const isFine = column === atlas.labels.fineColumn && column !== atlas.labels.column;
  if (isFine) {
    atlas.fineLabelCodes = codes;
    atlas.fineLabelCodesAnchors = atlas.prepared?.needsProjection ? gatherU16(codes, atlas.anchorPos) : codes;
    atlas.fineLabelMeta = meta;
  } else if (column === atlas.labels.column) {
    atlas.labelCodes = codes;
    atlas.labelCodesAnchors = atlas.prepared?.needsProjection ? gatherU16(codes, atlas.anchorPos) : codes;
    atlas.labelMeta = meta;
  }
  updateLabels(atlas);
}

/** Recompute labels now, or soon (throttled) while the layout animates. */
export function scheduleLabels(atlas: Atlas): void {
  if (atlas.labels.column === null && !atlas.labels.clusters && atlas.labelCount === 0) {
    return;
  }
  if (atlas.phase === 'ready') {
    // Throttle view-change label updates with rAF so we run at most once per
    // rendered frame instead of once per viewState event (which can fire multiple
    // times per frame during a pan/zoom gesture).  updateLabels is cheap on a
    // cache hit so this mainly reduces call overhead when cached.
    if (_labelRafId === undefined) {
      _labelRafId = requestAnimationFrame(() => {
        _labelRafId = undefined;
        updateLabels(atlas);
      });
    }
    return;
  }
  const wait = atlas.labelAt + LABEL_INTERVAL_MS - performance.now();
  if (atlas.phase !== 'embedding' || wait <= 0) {
    updateLabels(atlas);
  } else if (atlas.labelTimer === undefined) {
    atlas.labelTimer = setTimeout(() => updateLabels(atlas), wait);
  }
}

// ---------------------------------------------------------------------------
// labelGroups: returns the main group codes/names for the current label mode
// ---------------------------------------------------------------------------

function labelGroups(atlas: Atlas): { all: Uint16Array; anchors: Uint16Array; names: string[] } | null {
  if (atlas.labels.clusters) {
    const c = atlas.cluster;
    return c && atlas.clusterNames.length === c.k
      ? { all: c.codes, anchors: c.codesAnchors, names: atlas.clusterNames }
      : null;
  }
  if (atlas.labels.column !== null && atlas.labelMeta && atlas.labelCodes && atlas.labelCodesAnchors) {
    return { all: atlas.labelCodes, anchors: atlas.labelCodesAnchors, names: atlas.labelMeta.categories };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Font resolution
// ---------------------------------------------------------------------------

function resolvedFontFamily(atlas: Atlas): string {
  const ff = atlas.labels.fontFamily;
  return ff && ff !== '' ? ff : editorFontFamily();
}

/** Ensure the configured font is loaded before we render labels. */
async function ensureLabelFont(atlas: Atlas): Promise<void> {
  const ff = atlas.labels.fontFamily;
  if (!ff || ff === '') return; // editor font is already available
  try {
    const weight = atlas.labels.fontWeight ?? 600;
    const minW = atlas.labels.minFontWeight ?? weight;
    const maxW = atlas.labels.maxFontWeight ?? weight;
    const weights = Array.from(new Set([minW, Math.round((minW + maxW) / 2 / 100) * 100, maxW, weight])).filter(
      (w) => w >= 100 && w <= 900,
    );
    await ensureFont(ff, weights);
  } catch {
    // Font unavailable: fall back to editor font silently.
  }
}

// ---------------------------------------------------------------------------
// Box overlay helpers
// ---------------------------------------------------------------------------

/**
 * Decide whether to show hull outlines or bounding-box overlays and apply them.
 * - In 3D: always boxes (hulls are 2D-only).
 * - 2D + outlineStyle='box': boxes.
 * - 2D + outlineStyle='hull' (default): hull polygons (cluster mode only).
 */
function applyOutlinesOrBoxes(
  atlas: Atlas,
  opts: LabelOptions,
  groups: { all: Uint16Array; anchors: Uint16Array; names: string[] },
  plain: [number, number, number, number],
): void {
  if (!atlas.renderer) return;
  const showBoundaries = opts.outlines && atlas.phase !== 'embedding';
  const useBox = atlas.dims === 3 || (opts.outlineStyle ?? 'hull') === 'box';

  if (!showBoundaries) {
    atlas.renderer.setOutlines([]);
    atlas.renderer.setBoxes([], []);
    return;
  }

  if (useBox) {
    atlas.renderer.setOutlines([]);
    applyGroupBoxes(atlas, groups, plain, true);
    return;
  }

  // Hull outlines (cluster mode 2D only).
  atlas.renderer.setBoxes([], []);
  if (opts.clusters && atlas.cluster) {
    const coloured = clusterOutlines(atlas);
    if (coloured) {
      atlas.renderer.setOutlines(coloured.rings, undefined, coloured.colors);
    } else {
      atlas.renderer.setOutlines(atlas.cluster.outlines.flat(), [plain[0], plain[1], plain[2]] as [
        number,
        number,
        number,
      ]);
    }
  } else {
    atlas.renderer.setOutlines([]);
  }
}

/**
 * Compute and push group bounding-box overlays when outlineStyle === 'box' or dims === 3.
 * Returns the per-group RGBA colours (same order as names) for use by the caller.
 */
function applyGroupBoxes(
  atlas: Atlas,
  groups: { all: Uint16Array; anchors: Uint16Array; names: string[] },
  plain: [number, number, number, number],
  showBoxes: boolean,
): void {
  if (!atlas.renderer || !atlas.anchorXY || !atlas.prepared) return;

  if (!showBoxes) {
    atlas.renderer.setBoxes([], []);
    return;
  }

  const k = groups.names.length;
  const is3D = atlas.dims === 3;
  const nd = is3D ? 3 : 2;

  // Choose the best available position data.
  const xy = (atlas.projection === 'done' || atlas.prepared.coordsMode) && atlas.allXY ? atlas.allXY : atlas.anchorXY;
  const codes = (atlas.projection === 'done' || atlas.prepared.coordsMode) && atlas.allXY ? groups.all : groups.anchors;

  // Per-group RGBA colour.
  const groupColors: [number, number, number, number][] = groups.names.map((_, i) => {
    if (atlas.clusterPalette && atlas.labels.clusters) {
      const hex = atlas.clusterPalette[i % atlas.clusterPalette.length] ?? '#888888';
      const [r, g, b] = hexToRgb(hex);
      return [r, g, b, 180];
    }
    if (
      atlas.colorMeta?.kind === 'categorical' &&
      atlas.colorColumn !== null &&
      atlas.labels.column === atlas.colorColumn
    ) {
      const [r, g, b] = hexToRgb(atlas.categoryColor(i));
      return [r, g, b, 180];
    }
    return [plain[0], plain[1], plain[2], 150];
  });

  // Selection box (shown in accent blue when any points are selected).
  const selectionBox2D: Box2D[] = [];
  const selectionBox3D: Box3D[] = [];
  const selMask = atlas.selection;
  if (selMask && atlas.selectedCount > 0 && xy.length >= 2) {
    const selColor: [number, number, number, number] = [80, 160, 240, 220];
    if (is3D) {
      let minX = Infinity,
        minY = Infinity,
        minZ = Infinity;
      let maxX = -Infinity,
        maxY = -Infinity,
        maxZ = -Infinity;
      const nAll = selMask.length * 8;
      for (let i = 0; i < nAll; i++) {
        if (selMask[i >> 3] & (1 << (i & 7))) {
          const x = xy[3 * i],
            y = xy[3 * i + 1],
            z = xy[3 * i + 2];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
      if (isFinite(minX)) {
        selectionBox3D.push({
          extent: [minX, minY, minZ, maxX, maxY, maxZ] as Extent3D,
          color: selColor,
          label: `Selection (${atlas.selectedCount.toLocaleString()})`,
        });
      }
    } else {
      let minX = Infinity,
        minY = Infinity;
      let maxX = -Infinity,
        maxY = -Infinity;
      const nAll = selMask.length * 8;
      for (let i = 0; i < nAll; i++) {
        if (selMask[i >> 3] & (1 << (i & 7))) {
          const x = xy[2 * i],
            y = xy[2 * i + 1];
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      if (isFinite(minX)) {
        selectionBox2D.push({
          extent: [minX, minY, maxX, maxY] as Extent2D,
          color: selColor,
          label: `Selection (${atlas.selectedCount.toLocaleString()})`,
        });
      }
    }
  }

  if (is3D) {
    const extents = _cachedGroupExtents3D(xy, codes, k);
    const boxes: Box3D[] = extents.flatMap((ext, i) =>
      ext ? [{ extent: ext, color: groupColors[i] as [number, number, number, number], label: groups.names[i] }] : [],
    );
    atlas.renderer.setBoxes([], [...boxes, ...selectionBox3D]);
  } else {
    const stride: 2 | 3 = nd === 3 ? 3 : 2;
    const extents = groupExtents2D(xy, codes, k, stride as 2 | 3);
    const boxes: Box2D[] = extents.flatMap((ext, i) =>
      ext ? [{ extent: ext, color: groupColors[i] as [number, number, number, number], label: groups.names[i] }] : [],
    );
    atlas.renderer.setBoxes([...boxes, ...selectionBox2D], []);
  }
}

// ---------------------------------------------------------------------------
// J2: label-search filter hook
// ---------------------------------------------------------------------------

/**
 * When atlas.searchFilterLabels is on and a search mask is active, keep only
 * labels whose group has at least one matching point.
 *
 * @param atlas     - atlas state
 * @param labels    - full label array built by updateLabels
 * @param codes     - Uint16Array of group codes per point (same length as the mask)
 * @param nPoints   - number of points in the codes array
 * @param names     - group names indexed by code
 */
export function applyLabelSearchFilter(
  atlas: Atlas,
  labels: MapLabel[],
  codes: Uint16Array,
  nPoints: number,
  names: string[],
  anchorPos?: Uint32Array | null,
): MapLabel[] {
  if (!atlas.searchFilterLabels || !atlas.searchMask || labels.length === 0) return labels;
  const mask = atlas.searchMask;
  const matchedGroups = new Set<number>();
  for (let i = 0; i < nPoints; i++) {
    // When codes is anchor-indexed, map through anchorPos to get the prepared-row index.
    const maskIdx = anchorPos ? anchorPos[i] : i;
    if (maskIdx < mask.length && mask[maskIdx]) matchedGroups.add(codes[i]);
  }
  if (matchedGroups.size === 0) return [];
  const nameToIdx = new Map(names.map((n, i) => [n, i]));
  return labels.filter((label) => {
    if (!label.key) return true;
    // key may be "GroupName #2" for regions; extract the base name.
    const baseName = label.key.replace(/ #\d+$/, '');
    const idx = nameToIdx.get(baseName);
    return idx !== undefined ? matchedGroups.has(idx) : true;
  });
}

// ---------------------------------------------------------------------------
// updateLabels: main placement + render call
// ---------------------------------------------------------------------------

/** Place the labels on the points currently shown and hand them to the renderer. */
export function updateLabels(atlas: Atlas): void {
  clearTimeout(atlas.labelTimer);
  atlas.labelTimer = undefined;
  atlas.labelAt = performance.now();
  performance.mark('atlas-updateLabels-start');
  if (!atlas.renderer) {
    performance.mark('atlas-updateLabels-end');
    return;
  }
  const groups = labelGroups(atlas);
  if (!groups || !atlas.prepared || !atlas.anchorXY) {
    if (atlas.labels.column === null && !atlas.labels.clusters) {
      atlas.labelCount = 0;
      atlas.renderer.setLabels([]);
      atlas.renderer.setOutlines([]);
      atlas.renderer.setBoxes([], []);
    }
    performance.mark('atlas-updateLabels-end');
    return;
  }

  const opts = atlas.labels;
  const background = atlas.plotBackground();
  const plain = contrastText(background);
  const cm = atlas.colorMeta;
  const colorIndex =
    !opts.clusters && opts.colorText && opts.column === atlas.colorColumn && cm?.kind === 'categorical'
      ? new Map(cm.categories.map((c, i) => [c, i]))
      : null;

  // ---- Place main (coarse) labels (cached by input identity) ----
  const pOpts = placeOptions(opts, atlas.dims);
  const [mainXY, mainCodes, mainN] =
    atlas.projection === 'done' && atlas.allXY
      ? [atlas.allXY, groups.all, atlas.nKept]
      : [atlas.anchorXY, groups.anchors, atlas.prepared.nAnchors];
  const placed = cachedPlace(mainXY, mainCodes, mainN, groups.names, pOpts, atlas.dims, false);

  const counts = placed.map((l) => l.count);
  const sizes = labelSizes(counts, opts.minSize, opts.maxSize);
  const weights = weightRange(
    counts,
    opts.minFontWeight ?? opts.fontWeight ?? 600,
    opts.maxFontWeight ?? opts.fontWeight ?? 600,
  );

  // ---- Place fine labels (cached) ----
  let finePlaced: GroupLabel[] = [];
  let fineSizes: number[] = [];
  let fineWeights: number[] = [];

  if (opts.clusters && opts.multiLevel && atlas.clusterFine) {
    // Fine cluster labels from the second (finer) clustering.
    const fc = atlas.clusterFine;
    const fineNames = atlas.clusterFineNames;
    if (fineNames.length === fc.k) {
      const [fxy, fcodes, fn] =
        atlas.projection === 'done' && atlas.allXY
          ? [atlas.allXY, fc.codes, atlas.nKept]
          : [atlas.anchorXY, fc.codesAnchors, atlas.prepared.nAnchors];
      finePlaced = cachedPlace(fxy, fcodes, fn, fineNames, { stride: atlas.dims }, atlas.dims, true);
      const fineCounts = finePlaced.map((l) => l.count);
      fineSizes = labelSizes(fineCounts, Math.max(6, opts.minSize - 2), opts.minSize + 4);
      fineWeights = weightRange(fineCounts, opts.minFontWeight ?? 400, opts.fontWeight ?? 600);
    }
  } else if (
    !opts.clusters &&
    opts.fineColumn !== null &&
    opts.fineColumn !== undefined &&
    atlas.fineLabelMeta &&
    atlas.fineLabelCodes &&
    atlas.fineLabelCodesAnchors
  ) {
    // Fine column labels.
    const [fxy, fcodes, fn] =
      atlas.projection === 'done' && atlas.allXY
        ? [atlas.allXY, atlas.fineLabelCodes, atlas.nKept]
        : [atlas.anchorXY, atlas.fineLabelCodesAnchors, atlas.prepared.nAnchors];
    finePlaced = cachedPlace(fxy, fcodes, fn, atlas.fineLabelMeta.categories, { stride: atlas.dims }, atlas.dims, true);
    const fineCounts = finePlaced.map((l) => l.count);
    fineSizes = labelSizes(fineCounts, Math.max(6, opts.minSize - 2), opts.minSize + 4);
    fineWeights = weightRange(fineCounts, opts.minFontWeight ?? 400, opts.fontWeight ?? 600);
  }

  // ---- Collision priorities with levels for multi-level labels ----
  const allCounts = [...counts, ...finePlaced.map((l) => l.count)];
  const allLevels = [...counts.map(() => 1), ...finePlaced.map(() => 0)]; // coarse = level 1 (wins), fine = level 0
  const allPriorities = finePlaced.length > 0 ? collisionPriorities(allCounts, allLevels) : collisionPriorities(counts);

  // ---- Drag offsets (map-coordinate offsets) ----
  const dragOffsets = opts.dragOffsets ?? {};

  // ---- 3D worldZ per group (cached) ----
  // Mean Z of each group's points for depth-correct drag; only computed in 3D mode.
  let groupWorldZ: Map<string, number> | null = null;
  if (atlas.dims === 3) {
    groupWorldZ = _cachedGroupWorldZ(mainXY, mainCodes, mainN, groups.names);
  }

  // ---- Zoom-dependent fine label opacity ----
  // Fine labels fade in between fittedZoom+1 and fittedZoom+1.5.
  // At the overview zoom, fine labels are invisible; they appear as the user zooms in.
  let fineAlpha = 1; // 0=invisible, 1=fully visible
  if (finePlaced.length > 0) {
    const fz = atlas.fittedZoom; // atlas.fittedZoom is preserved (harness-accessible)
    const cz = atlas.renderer.currentZoom();
    if (Number.isFinite(fz)) {
      const delta = cz - (fz + 1.0); // positive once zoomed in past threshold
      fineAlpha = Math.min(1, Math.max(0, delta / 0.5)); // fade over 0.5 zoom levels
    }
  }

  // ---- Highlight groups (cached mean colors) ----
  const highlightSet = new Set(opts.highlightGroups ?? []);
  // Badge fill for groups without a category colour (e.g. automatic clusters): the mean colour
  // of the group's points, darkened until white text on it is readable.
  const groupColor =
    highlightSet.size > 0 && atlas.colorsAnchors
      ? cachedGroupMeanColors(groups.anchors, atlas.colorsAnchors, groups.names.length)
      : null;

  // ---- Apply text case ----
  const applyCase = (text: string): string => (opts.textCase === 'upper' ? text.toUpperCase() : text);

  // ---- Around mode ----
  // When labelStyle === 'around', build world-space group data for the AroundLabelsOverlay
  // and skip the deck.gl TextLayer.  Fine labels are not shown in around mode.
  const isAround = opts.labelStyle === 'around';
  const wasAround = atlas.aroundLabelGroups !== null;

  if (isAround) {
    // Per-label cluster hex color (for leader lines colored like the cluster).
    const clusterColors: (string | null)[] = placed.map((l) => {
      const ci = colorIndex?.get(l.text);
      if (ci !== undefined) return atlas.categoryColor(ci);
      const gi = groups.names.indexOf(l.text);
      if (atlas.labels.clusters && atlas.clusterPalette && gi >= 0) {
        return atlas.clusterPalette[gi] ?? null;
      }
      return null;
    });
    const rawColors: [number, number, number, number][] = placed.map((l) => {
      const ci = colorIndex?.get(l.text);
      return ci !== undefined ? labelTextColor(hexToRgb(atlas.categoryColor(ci)), plain) : plain;
    });
    const rawBadges: ([number, number, number, number] | undefined)[] = placed.map((l) => {
      const rawText = l.text === '' ? '(empty)' : l.text;
      const isHighlighted = highlightSet.has(rawText) || highlightSet.has(l.text);
      if (!isHighlighted) return undefined;
      const ci = colorIndex?.get(l.text);
      const gi = groups.names.indexOf(l.text);
      return ci !== undefined
        ? ([...readableBadge(hexToRgb(atlas.categoryColor(ci))), 230] as [number, number, number, number])
        : groupColor && gi >= 0 && groupColor[gi]
          ? ([...readableBadge(groupColor[gi]!), 230] as [number, number, number, number])
          : ([...readableBadge([110, 110, 110]), 230] as [number, number, number, number]);
    });
    atlas.aroundLabelGroups = buildAroundLabelGroups(
      placed,
      sizes,
      rawColors,
      clusterColors,
      weights,
      allPriorities.slice(0, placed.length),
      rawBadges,
      applyCase,
    );
    atlas.labelCount = placed.length;

    // Clear deck.gl labels (around mode uses the HTML overlay instead).
    atlas.renderer.setLabels([], undefined);

    // Re-fit with extra margin when first switching to around mode so the ring of
    // labels lands outside the visible cloud (respects userMoved via force=false).
    if (!wasAround) fitForLabelStyle(atlas, true);

    // Show outlines / boxes as normal.
    applyOutlinesOrBoxes(atlas, opts, groups, plain);
    return;
  }

  // ---- 'over' mode: clear around labels if switching back ----
  if (atlas.aroundLabelGroups !== null) {
    atlas.aroundLabelGroups = null;
    // Restore normal fit (no extra margin) when leaving around mode.
    fitForLabelStyle(atlas, false);
  }

  // ---- Build MapLabel array ----
  const out: MapLabel[] = [];

  for (let i = 0; i < placed.length; i++) {
    const l = placed[i];
    const rawText = l.text === '' ? '(empty)' : l.text;
    const text = applyCase(rawText);
    const ci = colorIndex?.get(l.text);
    const baseColor = ci !== undefined ? labelTextColor(hexToRgb(atlas.categoryColor(ci)), plain) : plain;

    // Apply drag offset (offset is in map/world coordinates, applied directly). Repeated
    // labels ('regions' placement) each have their own key ("A", "A #2", …).
    const key = l.region === 0 ? rawText : `${rawText} #${l.region + 1}`;
    const offset = dragOffsets[key] ?? (l.region === 0 ? dragOffsets[l.text] : undefined);
    const position: [number, number] = offset ? [l.x + offset[0], l.y + offset[1]] : [l.x, l.y];

    const isHighlighted = highlightSet.has(rawText) || highlightSet.has(l.text);
    const gi = groups.names.indexOf(l.text);
    const badge: [number, number, number, number] | undefined = !isHighlighted
      ? undefined
      : ci !== undefined
        ? [...readableBadge(hexToRgb(atlas.categoryColor(ci))), 230]
        : groupColor && gi >= 0 && groupColor[gi]
          ? [...readableBadge(groupColor[gi]!), 230]
          : [...readableBadge([110, 110, 110]), 230];

    out.push({
      text,
      position,
      size: sizes[i],
      color: isHighlighted ? [255, 255, 255, 255] : baseColor,
      priority: allPriorities[i],
      weight: weights[i],
      badge,
      key,
      worldZ: l.z ?? groupWorldZ?.get(rawText),
    });
  }

  // ---- Add fine labels ----
  // Skip entirely when alpha is 0 (at overview zoom, avoids polluting collision budget).
  if (fineAlpha > 0) {
    const fineA = Math.round(255 * fineAlpha);
    for (let i = 0; i < finePlaced.length; i++) {
      const l = finePlaced[i];
      const rawText = l.text === '' ? '(empty)' : l.text;
      const text = applyCase(rawText);
      const offset = dragOffsets[rawText];
      const position: [number, number] = offset ? [l.x + offset[0], l.y + offset[1]] : [l.x, l.y];

      const isHighlighted = highlightSet.has(rawText);
      const baseColor: [number, number, number, number] = [plain[0], plain[1], plain[2], fineA];
      out.push({
        text,
        position,
        size: fineSizes[i],
        color: isHighlighted ? [255, 255, 255, fineA] : baseColor,
        priority: allPriorities[counts.length + i],
        weight: fineWeights[i],
        badge: isHighlighted
          ? ([...plain.slice(0, 3), Math.round(200 * fineAlpha)] as [number, number, number, number])
          : undefined,
        key: rawText,
      });
    }
  }

  // ---- J2: label-search filter hook ----
  // When atlas.searchFilterLabels is on and there is an active search mask,
  // keep only labels whose group contains at least one matching point.
  // In anchor mode, mainCodes is anchor-indexed so we pass anchorPos to map to prepared-row indices.
  const isAnchorMode = !(atlas.projection === 'done' && atlas.allXY);
  const labelsToRender = applyLabelSearchFilter(
    atlas,
    out,
    mainCodes,
    mainN,
    groups.names,
    isAnchorMode ? atlas.anchorPos : null,
  );

  atlas.labelCount = labelsToRender.length;

  // ---- Halo color ----
  const haloColor =
    opts.haloColor && opts.haloColor !== ''
      ? ([...hexToRgb(opts.haloColor), 220] as [number, number, number, number])
      : ([...hexToRgb(toHex(background)), 220] as [number, number, number, number]);

  const labelStyle = {
    outline: haloColor,
    fontFamily: resolvedFontFamily(atlas),
    fontWeight: opts.fontWeight ?? 600,
    haloWidth: opts.haloWidth ?? 10,
    lineHeight: opts.lineSpacing ?? 0.95,
    maxWidth: opts.wrapWidth ?? 9,
    // 'common' scales text with zoom; 'pixels' keeps size constant.
    sizeUnits: (opts.scaleTextWithZoom ? 'common' : 'pixels') as 'pixels' | 'common',
  };

  // Font must be loaded before deck.gl rasterizes glyphs; ensureFont is async so we
  // set labels immediately with whatever is loaded, then re-render after the font loads.
  atlas.renderer.setLabels(labelsToRender, labelStyle);

  applyOutlinesOrBoxes(atlas, opts, groups, plain);

  performance.mark('atlas-updateLabels-end');
  performance.measure('atlas-updateLabels', 'atlas-updateLabels-start', 'atlas-updateLabels-end');

  // Async font load: re-render once the font is ready.
  void ensureLabelFont(atlas).then(() => {
    if (atlas.renderer) {
      atlas.renderer.setLabels(labelsToRender, { ...labelStyle, fontFamily: resolvedFontFamily(atlas) });
    }
  });
}

/** Mean RGB of the points in each group (codes per point, RGBA colours per point); null for empty groups. */
export function groupMeanColors(
  codes: ArrayLike<number>,
  rgba: ArrayLike<number>,
  k: number,
): ([number, number, number] | null)[] {
  const sum = new Float64Array(k * 3);
  const n = new Uint32Array(k);
  const m = Math.min(codes.length, Math.floor(rgba.length / 4));
  for (let i = 0; i < m; i++) {
    const c = codes[i];
    if (c >= k) continue; // noise / other
    sum[3 * c] += rgba[4 * i];
    sum[3 * c + 1] += rgba[4 * i + 1];
    sum[3 * c + 2] += rgba[4 * i + 2];
    n[c]++;
  }
  return Array.from({ length: k }, (_, c) =>
    n[c]
      ? ([sum[3 * c] / n[c], sum[3 * c + 1] / n[c], sum[3 * c + 2] / n[c]].map(Math.round) as [number, number, number])
      : null,
  );
}

/** Darken a colour until white text on it reaches a contrast ratio of at least 3:1. */
export function readableBadge(rgb: [number, number, number]): [number, number, number] {
  const lum = (c: number[]) => {
    const f = (v: number) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  let c = [...rgb];
  for (let i = 0; i < 20 && 1.05 / (lum(c) + 0.05) < 3; i++) c = c.map((v) => v * 0.85);
  return c.map(Math.round) as [number, number, number];
}
