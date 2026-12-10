/**
 * Rendering: setView, render, fitView, plotBackground.
 */

import type { Atlas } from '../atlas.svelte';
import { lowerBound } from '../logic';
import { type Extent3D, fullExtent3D } from '../render/boxes';
import { bounds, bounds3D } from '../render/hitIndex';
import type { FilterAttribute, PointSet } from '../render/renderer';
import { buildHistFilterValues, buildRadii } from './colors';
import { clearCentroids } from './stableColors';
import { getLayer } from './layers';
import { memoByIdentity, stableSubarray } from './memo';
import { runSearch, searchColumn } from './search';
import { buildOverlayHistFilter, reapplyOverlaySearch } from './searchOverlay';
import { gatherU16, themeBackground } from './utils';
import { on3DViewChange } from './view3d';

// Memoize repeated gather calls by input identity.
// gatherU16 / gatherF32 create new typed arrays — cache when src and pos are unchanged.
const _memoGatherU16 = memoByIdentity(gatherU16);

/** Gather a Float32Array by anchorPos indices (animation filter). Module-level for memoization. */
function _gatherF32Impl(vals: Float32Array, pos: Uint32Array): Float32Array {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i++) out[i] = vals[pos[i]];
  return out;
}
// Memoize — when animateFilter and anchorPos are the same references, skip the O(n) gather.
const _memoGatherF32 = memoByIdentity(_gatherF32Impl);

// Memoize filterForCodes.  The pure function takes all closured-over inputs explicitly so
// that memoByIdentity can detect changes (new hidden-category Set = new reference = cache bust).
function _buildFilterAttribute(
  inputCodes: Uint16Array | null,
  histVals: Float32Array | null,
  animSlice: Float32Array | null,
  hidden: Set<number> | undefined,
  colorByCluster: boolean,
  clusterFallbackCodes: Uint16Array | null,
): FilterAttribute | null {
  const clusterCodes = colorByCluster && clusterFallbackCodes !== null ? (inputCodes ?? clusterFallbackCodes) : null;
  const activeCodes = clusterCodes ?? (hidden && hidden.size > 0 ? inputCodes : null);
  if (!activeCodes && !histVals && !animSlice) return null;
  const length = activeCodes ? activeCodes.length : histVals ? histVals.length : animSlice!.length;
  const out = new Float32Array(length).fill(1);
  if (activeCodes && hidden && hidden.size > 0 && !colorByCluster) {
    for (let i = 0; i < activeCodes.length; i++) {
      if (hidden.has(activeCodes[i])) out[i] = 0;
    }
  }
  if (histVals) {
    for (let i = 0; i < Math.min(out.length, histVals.length); i++) {
      if (histVals[i] < 0.5) out[i] = 0;
    }
  }
  if (animSlice) {
    for (let i = 0; i < Math.min(out.length, animSlice.length); i++) {
      if (animSlice[i] < 0.5) out[i] = 0;
    }
  }
  let passCount = 0;
  for (let i = 0; i < out.length; i++) if (out[i] > 0.5) passCount++;
  return { codes: activeCodes ?? new Uint16Array(length), hidden: new Set(), precomputed: out, passCount };
}
export const _memoFilterAttribute = memoByIdentity(_buildFilterAttribute);

// Last-call cache for _splitBySymbolCode.
// The split creates O(n×k) compact typed arrays — skip when no input has changed.
interface SplitCacheEntry {
  symAnchors: Uint16Array | null;
  symAll: Uint16Array | null;
  sets: PointSet[];
  filters: (FilterAttribute | null)[];
  outSets: PointSet[];
  outFilters: (FilterAttribute | null)[];
}
let _splitCacheEntry: SplitCacheEntry | null = null;

function _splitInputsMatch(
  entry: SplitCacheEntry,
  symAll: Uint16Array | null,
  symAnchors: Uint16Array | null,
  sets: PointSet[],
  filters: (FilterAttribute | null)[],
): boolean {
  if (entry.symAll !== symAll || entry.symAnchors !== symAnchors) return false;
  if (entry.sets.length !== sets.length) return false;
  for (let i = 0; i < sets.length; i++) {
    if (entry.sets[i].positions !== sets[i].positions) return false;
    if (entry.sets[i].colors !== sets[i].colors) return false;
    if (entry.sets[i].length !== sets[i].length) return false;
    const ef = entry.filters[i];
    const cf = filters[i];
    if (ef !== cf) {
      if (!ef || !cf) return false;
      if (ef.precomputed !== cf.precomputed) return false;
    }
  }
  return true;
}

/**
 * Depth fade strength for a view, including maps saved before the slider existed
 * (`depthFade: true` there means today's full fade, strength 1).
 */
export function depthFadeStrengthOf(
  view: Pick<import('./types').ViewOptions, 'depthFade' | 'depthFadeStrength'>,
): number {
  if (typeof view.depthFadeStrength === 'number') return Math.min(1, Math.max(0, view.depthFadeStrength));
  return view.depthFade ? 1 : 0;
}

export function setView(atlas: Atlas, v: Partial<import('./types').ViewOptions>): void {
  const cmapChanged = v.colormap !== undefined && v.colormap !== atlas.view.colormap;
  const paletteChanged = v.palette !== undefined && v.palette !== atlas.view.palette;
  const backgroundChanged = v.background !== undefined && v.background !== atlas.view.background;
  // glowChanged fields: GPU glow reacts via setStyle → render() automatically.
  // Changing any 3D overlay flag requires a full atlas.render() so that setDataBox()
  // is called with the updated values (renderer.setStyle only triggers renderer.render()
  // which re-uses the renderer's cached dataBoxShowGrid/dataBoxShowGizmo).
  const dataBoxChanged =
    v.show3DDataBox !== undefined || v.show3DFloorGrid !== undefined || v.show3DGizmo !== undefined;
  // 3D view options — apply directly to the renderer.
  const orthoChanged = v.orthographic3D !== undefined && v.orthographic3D !== atlas.view.orthographic3D;
  // depthFadeStrength: prefer the new numeric field; fall back to old boolean for migration.
  const depthFadeStrengthChanged =
    v.depthFadeStrength !== undefined || (v.depthFade !== undefined && v.depthFade !== atlas.view.depthFade);
  if (v.images !== undefined && v.images !== atlas.view.images) {
    atlas.tooltip = null;
  }
  // Migrate old boolean depthFade to depthFadeStrength.
  if (v.depthFade !== undefined && v.depthFadeStrength === undefined) {
    v = { ...v, depthFadeStrength: v.depthFade ? 1 : 0 };
  }
  atlas.view = { ...atlas.view, ...v };
  // Also mirror depthFadeStrength into the style.
  atlas.renderer?.setStyle({ ...atlas.view, depthFadeStrength: atlas.view.depthFadeStrength ?? 0 });
  if (orthoChanged) {
    atlas.renderer?.setOrtho3D(atlas.view.orthographic3D ?? false);
  }
  if (depthFadeStrengthChanged) {
    atlas.renderer?.setDepthFadeStrength(atlas.view.depthFadeStrength ?? 0);
  }
  if (paletteChanged || backgroundChanged) {
    atlas.mapColors = null;
    clearCentroids();
    if (atlas.phase === 'ready' || atlas.paused) {
      atlas.updateMapColors(false);
    }
  }
  if (backgroundChanged) {
    atlas.renderer?.setPlotBackground(plotBackground(atlas));
  }
  if (cmapChanged || paletteChanged || backgroundChanged) {
    atlas.recolor();
  }
  // glowChanged: setStyle already triggers render(); the GPU glow layer
  // rebuilds itself automatically — no separate version increment needed.
  if (dataBoxChanged && atlas.dims === 3 && (atlas.phase === 'ready' || atlas.paused)) {
    render(atlas);
  }
}

export function showingAll(atlas: Atlas): boolean {
  return (
    !!atlas.prepared?.needsProjection &&
    (atlas.projection === 'running' || atlas.projection === 'done') &&
    atlas.placedRows > 0
  );
}

export function render(atlas: Atlas): void {
  if (!atlas.renderer || !atlas.anchorXY || !atlas.colorsAnchors || !atlas.prepared) {
    return;
  }
  // Check base layer visibility.
  const baseLayer = getLayer(atlas.layers, 'base');
  if (baseLayer && !baseLayer.visible) {
    atlas.renderer.setPointSets([], []);
    atlas._renderTick++;
    return;
  }
  const baseLO = baseLayer ? baseLayer.opacity : 1;
  const baseLB = baseLayer ? baseLayer.blending : 'normal';

  const nA = atlas.prepared.nAnchors;
  let sets: import('../render/renderer').PointSet[];
  let filters: (FilterAttribute | null)[];

  /**
   * Build a combined (legend + histogram + animate) FilterAttribute for one point set.
   * Delegates to _memoFilterAttribute so the O(n) scan is skipped when all inputs
   * (codes, histVals, animSlice, hidden categories set, cluster state) are reference-identical.
   * @param codes   Category codes for this set (already gathered to this set's row order).
   * @param histVals Histogram filter values aligned with this set (or null).
   * @param animSlice Animate-window filter values aligned with this set (or null).
   */
  const filterForCodes = (
    codes: Uint16Array | null,
    histVals: Float32Array | null,
    animSlice: Float32Array | null = null,
  ): FilterAttribute | null => {
    const hidden =
      atlas.colorColumn !== null && !atlas.colorByCluster ? atlas.hiddenCategories.get(atlas.colorColumn) : undefined;
    const clusterFallback: Uint16Array | null = atlas.colorByCluster && atlas.cluster ? atlas.cluster.codes : null;
    // Use memoized implementation — same inputs → same FilterAttribute reference.
    return _memoFilterAttribute(codes, histVals, animSlice, hidden, atlas.colorByCluster, clusterFallback);
  };

  const nd = atlas.dims;
  const animateVals = atlas.animateFilter ?? null;

  if (showingAll(atlas) && atlas.allXY && atlas.colorsAll && atlas.anchorPos) {
    const placed = atlas.placedRows;
    const first = lowerBound(atlas.anchorPos, placed);
    const histAll = buildHistFilterValues(atlas, placed, 0);
    const histAnchors = buildHistFilterValues(atlas, nA - first, first);
    const radiiAll = buildRadii(atlas, placed, 0);
    const radiiAnchors = buildRadii(atlas, nA - first, first);
    // Animate filter slices: placed rows are indices 0..placed-1 (contiguous kept rows);
    // remaining anchors are at anchorPos[first..nA-1] in kept-row space.
    // stableSubarray returns the same view object for the same (src,start,end) triple,
    // so identity-memoized functions downstream see a cache hit on repeated renders.
    const animAll = animateVals ? stableSubarray(animateVals, 0, placed) : null;
    // _memoGatherF32 avoids re-gathering when animateFilter and anchorPos refs are unchanged.
    const _gatheredAnim = animateVals ? _memoGatherF32(animateVals, atlas.anchorPos) : null;
    const animAnchors = _gatheredAnim ? stableSubarray(_gatheredAnim, first, _gatheredAnim.length) : null;
    sets = [
      {
        id: 'all',
        layerId: 'base',
        positions: stableSubarray(atlas.allXY, 0, placed * nd),
        colors: stableSubarray(atlas.colorsAll, 0, placed * 4),
        length: placed,
        positionStride: nd,
        radii: radiiAll ?? undefined,
        layerOpacity: baseLO,
        layerBlending: baseLB,
      },
      {
        id: 'anchors',
        layerId: 'base',
        positions: stableSubarray(atlas.anchorXY, first * nd, atlas.anchorXY.length),
        colors: stableSubarray(atlas.colorsAnchors, first * 4, atlas.colorsAnchors.length),
        length: nA - first,
        positionStride: nd,
        radii: radiiAnchors ?? undefined,
        layerOpacity: baseLO,
        layerBlending: baseLB,
      },
    ];
    const colorValsAll = atlas.colorValues instanceof Uint16Array ? stableSubarray(atlas.colorValues, 0, placed) : null;
    const _gatheredU16 =
      atlas.colorValues instanceof Uint16Array ? _memoGatherU16(atlas.colorValues, atlas.anchorPos) : null;
    const colorValsAnchors = _gatheredU16 ? stableSubarray(_gatheredU16, first, _gatheredU16.length) : null;
    filters = [
      filterForCodes(colorValsAll, histAll, animAll),
      filterForCodes(colorValsAnchors, histAnchors, animAnchors),
    ];
  } else {
    const histAll = buildHistFilterValues(atlas, nA, 0);
    const radiiAnchors = buildRadii(atlas, nA, 0);
    // Animate filter: when needsProjection=true, anchors are at anchorPos[0..nA-1];
    // when needsProjection=false, nA === nKept so direct slice is correct.
    // _memoGatherF32 avoids re-gathering when inputs are the same references.
    const animAll = animateVals
      ? atlas.prepared.needsProjection && atlas.anchorPos
        ? _memoGatherF32(animateVals, atlas.anchorPos)
        : stableSubarray(animateVals, 0, nA)
      : null;
    sets = [
      {
        id: 'anchors',
        layerId: 'base',
        positions: atlas.anchorXY,
        colors: atlas.colorsAnchors,
        length: nA,
        positionStride: nd,
        radii: radiiAnchors ?? undefined,
        layerOpacity: baseLO,
        layerBlending: baseLB,
      },
    ];
    filters = [
      filterForCodes(
        atlas.colorValues instanceof Uint16Array
          ? atlas.prepared.needsProjection && atlas.anchorPos
            ? _memoGatherU16(atlas.colorValues, atlas.anchorPos)
            : atlas.colorValues
          : null,
        histAll,
        animAll,
      ),
    ];
  }
  // Split base PointSets by symbol code when symbolValuesAnchors is set.
  if (atlas.symbolValuesAnchors) {
    const split = _splitBySymbolCode(sets, filters, atlas);
    sets = split[0];
    filters = split[1];
  }

  // Append overlay point sets (one per visible point-overlay layer).
  for (const layer of atlas.layers) {
    if (layer.kind !== 'point-overlay' || !layer.visible) continue;
    const xy = atlas.overlayXY.get(layer.id);
    const colors = atlas.overlayColors.get(layer.id);
    const nKept = atlas.overlayNKept.get(layer.id) ?? 0;
    if (!xy || !colors || nKept === 0) continue;
    const nd = atlas.dims;
    const nFilled = atlas.overlayFilled.get(layer.id) ?? 0;
    if (nFilled === 0) continue;
    sets.push({
      id: `overlay-${layer.id}`,
      layerId: layer.id,
      positions: xy.subarray(0, nFilled * nd),
      colors: colors.subarray(0, nFilled * 4),
      length: nFilled,
      positionStride: nd,
      layerOpacity: layer.opacity,
      layerBlending: layer.blending,
      symbolCode: layer.symbol,
    });
    // Overlay histogram filter.
    filters.push(buildOverlayHistFilter(atlas, layer.id, nFilled));
  }

  atlas.renderer.setPointSets(sets, filters);
  // Re-apply grid per-panel colors whenever point data changes.
  if (atlas.grid.enabled) atlas.applyGridToRenderer();
  // Push annotations to renderer for the leader-lines deck.gl layer.
  atlas.renderer.setAnnotations(atlas.annotations);
  // Re-apply any active search highlight after the point sets change.
  if (atlas.searchMask && atlas.searchQuery && !atlas.searchLayerId) {
    const col = searchColumn(atlas);
    if (col !== null) runSearch(atlas, atlas.searchQuery, col);
  }
  // Re-apply overlay search mask aligned to current PointSets.
  if (atlas.searchLayerId) {
    reapplyOverlaySearch(atlas, sets);
  }
  atlas._renderTick++;
  // GPU glow is a deck.gl layer — it rebuilds when the render version changes.
  // In 3D mode, invalidate the screen-space hit index while layout data is
  // actively changing (projection is running or stale).  'done' and 'none' both
  // mean data is settled ('none' covers coords mode where no UMAP projection
  // is needed); in those states the existing screen positions remain valid and
  // on3DViewChange handles the camera-movement case.
  if (nd === 3 && (atlas.projection === 'running' || atlas.projection === 'stale')) atlas._3dScreenXY = null;
  // Settled but without a screen-space index (e.g. an anchors-only 3D layout that just
  // finished): build one, or hover and lasso don't work until the camera moves.
  else if (nd === 3 && atlas._3dScreenXY === null) on3DViewChange(atlas);

  // Update the 3D data bounding box / floor grid / gizmo.
  if (nd === 3) {
    const posXyz = showingAll(atlas) && atlas.allXY ? atlas.allXY : atlas.anchorXY;
    const nPts = showingAll(atlas) && atlas.allXY ? atlas.placedRows : nA;
    const showBox = atlas.view.show3DDataBox ?? false;
    const showGrid = atlas.view.show3DFloorGrid ?? false;
    const showGizmo = atlas.view.show3DGizmo ?? false;
    // The grid and the gizmo sit on the data extent too, so it is needed when any of them is shown.
    const extent3d: Extent3D | null = showBox || showGrid || showGizmo ? fullExtent3D(posXyz, nPts) : null;
    atlas.renderer.setDataBox(extent3d, showBox, showGrid, showGizmo);
  } else {
    // Clear 3D overlays when switching to 2D.
    atlas.renderer.setDataBox(null, false, false, false);
  }

  atlas.scheduleLabels();
  if (atlas.autoFit) {
    if (nd === 3) {
      // 3D: use bounds3D and let OrbitView handle fitting.
      atlas.renderer.fit3D(bounds3D(atlas.anchorXY, nA), false);
    } else {
      // Leave extra margin when around-labels are active so the ring of labels
      // lands outside the visible cloud (20 % on each side → cloud uses 60 % of viewport).
      const isAround = atlas.labels.labelStyle === 'around';
      atlas.renderer.fit(bounds(atlas.anchorXY, nA), false, atlas.legendWidth(), isAround ? 0.2 : 0);
      atlas.fittedZoom = atlas.renderer.fittedZoom; // Track for zoom-dependent fine labels
    }
    // Treat autoFit as "fit on the next render then stop" so that repeated render()
    // calls (e.g. from recolor, toggleCategory) don't keep resetting the camera.
    // Code that wants a re-fit (new UMAP result, fitView button) must re-set autoFit=true.
    atlas.autoFit = false;
  }
}

/**
 * Split base PointSets by per-point symbol code.
 *
 * Returns [newSets, newFilters] where each base PointSet is replaced by one sub-PointSet
 * per unique symbol code value (each sub-set has symbolCode set, positions/colors/radii
 * subsampled to those points, and filter values subsampled accordingly).
 * Non-base PointSets (overlays) are passed through unchanged.
 */
function _splitBySymbolCode(
  sets: PointSet[],
  filters: (FilterAttribute | null)[],
  atlas: Atlas,
): [PointSet[], (FilterAttribute | null)[]] {
  const symAll = atlas.symbolValues;
  const symAnchors = atlas.symbolValuesAnchors;
  if (!symAll && !symAnchors) return [sets, filters];

  // Skip the O(n×k) copy work when no input has changed since the last call.
  if (_splitCacheEntry && _splitInputsMatch(_splitCacheEntry, symAll, symAnchors, sets, filters)) {
    return [_splitCacheEntry.outSets, _splitCacheEntry.outFilters];
  }

  const newSets: PointSet[] = [];
  const newFilters: (FilterAttribute | null)[] = [];

  for (let si = 0; si < sets.length; si++) {
    const s = sets[si];
    // Only split base PointSets; overlays are handled separately.
    if (s.layerId !== 'base') {
      newSets.push(s);
      newFilters.push(filters[si]);
      continue;
    }
    // Determine which symbol codes array to use for this PointSet.
    const sym = s.id === 'all' ? (symAll ? stableSubarray(symAll, 0, s.length) : undefined) : symAnchors;
    if (!sym || sym.length !== s.length) {
      newSets.push(s);
      newFilters.push(filters[si]);
      continue;
    }
    const nd = s.positionStride ?? 2;
    const flt = filters[si];
    const precomputed = flt?.precomputed ?? null;

    // Count per unique code.
    const counts = new Map<number, number>();
    for (let i = 0; i < s.length; i++) {
      const c = sym[i];
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }

    // Build compact sub-arrays for each code.
    for (const [code, count] of counts) {
      const pos = new Float32Array(count * nd);
      const col = new Uint8Array(count * 4);
      const rad = s.radii ? new Float32Array(count) : undefined;
      const pre = precomputed ? new Float32Array(count) : undefined;
      let j = 0;
      for (let i = 0; i < s.length; i++) {
        if (sym[i] !== code) continue;
        for (let d = 0; d < nd; d++) pos[j * nd + d] = s.positions[i * nd + d];
        col[j * 4] = s.colors[i * 4];
        col[j * 4 + 1] = s.colors[i * 4 + 1];
        col[j * 4 + 2] = s.colors[i * 4 + 2];
        col[j * 4 + 3] = s.colors[i * 4 + 3];
        if (rad && s.radii) rad[j] = s.radii[i];
        if (pre && precomputed) pre[j] = precomputed[i];
        j++;
      }
      newSets.push({
        ...s,
        id: `${s.id}-sym${code}`,
        positions: pos,
        colors: col,
        length: count,
        radii: rad,
        symbolCode: code,
      });
      newFilters.push(pre ? { codes: new Uint16Array(count), hidden: new Set(), precomputed: pre } : null);
    }
  }
  // Store result for next call's identity check.
  _splitCacheEntry = { symAll, symAnchors, sets, filters, outSets: newSets, outFilters: newFilters };
  return [newSets, newFilters];
}

export function fitView(atlas: Atlas): void {
  if (atlas.anchorXY && atlas.prepared) {
    atlas.autoFit = true;
    if (atlas.dims === 3) {
      atlas.renderer?.fit3D(bounds3D(atlas.anchorXY, atlas.prepared.nAnchors), true);
    } else {
      const isAround = atlas.labels.labelStyle === 'around';
      atlas.renderer?.fit(
        bounds(atlas.anchorXY, atlas.prepared.nAnchors),
        true,
        atlas.legendWidth(),
        isAround ? 0.2 : 0,
      );
      if (atlas.renderer) atlas.fittedZoom = atlas.renderer.fittedZoom; // Track for zoom-dependent fine labels
    }
  }
}

/**
 * Re-fit the view when the around-labels mode changes.
 * Called from labels.ts when switching between 'around' and 'over'.
 * Respects userMoved (force = false).
 */
export function fitForLabelStyle(atlas: Atlas, isAround: boolean): void {
  if (atlas.anchorXY && atlas.prepared && atlas.renderer && atlas.dims === 2) {
    const padExtra = isAround ? 0.2 : 0;
    atlas.renderer.fit(bounds(atlas.anchorXY, atlas.prepared.nAnchors), false, atlas.legendWidth(), padExtra);
    atlas.fittedZoom = atlas.renderer.fittedZoom;
  }
}

export function legendWidth(_atlas: Atlas): number {
  const el = document.querySelector('.legend') as HTMLElement | null;
  return el ? el.offsetWidth + 20 : 0;
}

/** The effective plot background (the custom color, or the theme's editor background). */
export function plotBackground(atlas: Atlas): string {
  return atlas.view.background || themeBackground();
}

/** Set the 2D rotation angle (degrees, 0 = north-up), persist, and keep atlas in sync. */
export function setRotation2D(atlas: Atlas, angleDeg: number): void {
  atlas.renderer?.setRotation2D(angleDeg);
  atlas.rotation2D = angleDeg % 360;
  atlas.persist();
}
