/**
 * Selection: lasso, set/clear/invert/compare/frame.
 */

import type { Atlas } from '../atlas.svelte';
import {
  asByteMask,
  combineSelection,
  countSelected,
  fadeUnselected,
  invertSelection as invertSel,
  packBits,
  pointsInPolygon,
  LassoCellIndex,
  type ByteMask,
  type BitMask,
  type SelectMode,
} from '../select/lasso';
import { vscode } from '../vscode';
import { toHex } from '../logic';
import { hexToRgb } from '../color/colormaps';
import { plotBackground } from './render';
import { notifySelectionChanged } from './api';

/** Build a packed-bits (BitMask) for overlay points inside a world-space polygon. */
function overlayPointsInPolygon(xy: Float32Array, nFilled: number, poly: Float64Array): BitMask {
  const hits = pointsInPolygon(xy, nFilled, poly);
  const nBytes = Math.ceil(nFilled / 8);
  const mask = new Uint8Array(nBytes);
  for (const idx of hits) {
    mask[idx >> 3] |= 1 << (idx & 7);
  }
  return asByteMask(mask) as unknown as BitMask;
}

/**
 * Extract the XY (first two floats per point) from an nd-stride overlay buffer.
 *
 * When nd === 2 returns a subarray view (no copy); when nd > 2 (e.g. a 3D overlay)
 * it copies out the first two components so that pointsInPolygon (stride-2) sees
 * correctly interleaved XY data.
 *
 * Exported for unit tests.
 */
export function extractOverlayXY(ovXY: Float32Array, nFilled: number, nd: number): Float32Array {
  if (nd <= 2) return ovXY.subarray(0, nFilled * 2);
  const xy = new Float32Array(nFilled * 2);
  for (let i = 0; i < nFilled; i++) {
    xy[2 * i] = ovXY[nd * i];
    xy[2 * i + 1] = ovXY[nd * i + 1];
  }
  return xy;
}

/**
 * Select the points inside a lasso drawn on the plot (CSS pixels relative to the plot).
 * Before all rows are placed, only the anchors on screen can be selected.
 */
export function applyLasso(atlas: Atlas, screen: [number, number][], mode: SelectMode): void {
  if (!atlas.renderer || !atlas.prepared || !atlas.anchorXY || !atlas.anchorPos || screen.length < 3) {
    return;
  }
  // D1: When showPoints is off, lasso selects nothing (points are not interactable).
  if (atlas.view.showPoints === false) return;
  const beforeMask = atlas.selection ? new Uint8Array(atlas.selection) : null;
  const beforeOnAnchors = atlas.selectionOnAnchors;

  // T4: In 3D mode, lasso operates in screen space; use the projected screen XY.
  if (atlas.dims === 3 && atlas._3dScreenXY) {
    const poly = new Float64Array(screen.length * 2);
    screen.forEach(([x, y], i) => {
      poly[2 * i] = x;
      poly[2 * i + 1] = y;
    });
    const n = atlas.nKept;
    // Pre-filter through a grid cell index to avoid O(n) PiP on most points.
    const idx3d = new LassoCellIndex(atlas._3dScreenXY, n);
    // _3dScreenXY has [sx0, sy0, sx1, sy1, ...] for all nKept points.
    const hits = pointsInPolygon(atlas._3dScreenXY, n, poly, idx3d);
    const next = combineSelection(atlas.selection, hits, n, mode);
    atlas.selectionOnAnchors = false;
    setSelection(atlas, next);
  } else {
    const poly = new Float64Array(screen.length * 2);
    screen.forEach(([x, y], i) => {
      const [wx, wy] = atlas.renderer!.unproject(x, y);
      poly[2 * i] = wx;
      poly[2 * i + 1] = wy;
    });
    const n = atlas.nKept;
    let hits: Uint32Array;
    const onAnchors = !!atlas.prepared.needsProjection && !(atlas.projection === 'done' && atlas.allXY);
    if (!onAnchors) {
      const xyForLasso = atlas.prepared.needsProjection ? atlas.allXY! : atlas.anchorXY;
      // Build a cell index from the point set used for the lasso.
      const lassoCellIdx = new LassoCellIndex(xyForLasso, n);
      hits = pointsInPolygon(xyForLasso, n, poly, lassoCellIdx);
    } else {
      // Cell index over anchor positions only.
      const nA = atlas.prepared.nAnchors;
      const anchorIdx = new LassoCellIndex(atlas.anchorXY, nA);
      const local = pointsInPolygon(atlas.anchorXY, nA, poly, anchorIdx);
      hits = new Uint32Array(local.length);
      for (let i = 0; i < local.length; i++) hits[i] = atlas.anchorPos[local[i]];
    }
    const next = combineSelection(atlas.selection, hits, n, mode);
    atlas.selectionOnAnchors = next
      ? mode === 'replace' || !atlas.selection
        ? onAnchors
        : atlas.selectionOnAnchors || onAnchors
      : false;
    setSelection(atlas, next);
  }

  const afterMask = atlas.selection ? new Uint8Array(atlas.selection) : null;
  const afterOnAnchors = atlas.selectionOnAnchors;
  const modeLabels: Record<SelectMode, string> = {
    replace: 'Select points (lasso)',
    add: 'Add to selection (lasso)',
    remove: 'Remove from selection (lasso)',
    intersect: 'Intersect selection (lasso)',
  };

  // Also select overlay rows that fall within the lasso polygon (2D only).
  if (atlas.dims === 2) {
    const polyWorld = new Float64Array(screen.length * 2);
    screen.forEach(([x, y], i) => {
      const [wx, wy] = atlas.renderer!.unproject(x, y);
      polyWorld[2 * i] = wx;
      polyWorld[2 * i + 1] = wy;
    });
    const prevOverlaySelection = new Map(atlas.overlaySelection);
    for (const layer of atlas.layers) {
      if (layer.kind !== 'point-overlay' || !layer.visible) continue;
      const ovXY = atlas.overlayXY.get(layer.id);
      const nFilled = atlas.overlayFilled.get(layer.id) ?? 0;
      if (!ovXY || nFilled === 0) continue;
      // Derive the actual stride from the buffer size; a 3D overlay has nd=3.
      const nKept = atlas.overlayNKept.get(layer.id) ?? nFilled;
      const nd = nKept > 0 ? Math.round(ovXY.length / nKept) : 2;
      const xyForLasso = extractOverlayXY(ovXY, nFilled, nd);
      const newMask = overlayPointsInPolygon(xyForLasso, nFilled, polyWorld);
      const hasAny = newMask.some((b) => b !== 0);
      if (mode === 'replace') {
        if (hasAny) atlas.overlaySelection.set(layer.id, newMask);
        else atlas.overlaySelection.delete(layer.id);
      } else if (mode === 'add') {
        if (hasAny) {
          const existing = atlas.overlaySelection.get(layer.id);
          if (existing) {
            const merged = new Uint8Array(Math.max(existing.length, newMask.length));
            merged.set(existing);
            for (let i = 0; i < newMask.length; i++) merged[i] |= newMask[i];
            atlas.overlaySelection.set(layer.id, merged);
          } else {
            atlas.overlaySelection.set(layer.id, newMask);
          }
        }
      } else if (mode === 'remove') {
        const existing = atlas.overlaySelection.get(layer.id);
        if (existing) {
          const cleared = new Uint8Array(existing.length);
          for (let i = 0; i < existing.length; i++) cleared[i] = existing[i] & ~newMask[i];
          if (cleared.some((b) => b !== 0)) atlas.overlaySelection.set(layer.id, cleared);
          else atlas.overlaySelection.delete(layer.id);
        }
      }
    }
    const afterOverlaySelection = new Map(atlas.overlaySelection);
    atlas.recordHistory({
      label: modeLabels[mode] ?? 'Lasso selection',
      undo: () => {
        atlas.selectionOnAnchors = beforeOnAnchors;
        setSelection(atlas, beforeMask ? new Uint8Array(beforeMask) : null);
        atlas.overlaySelection = new Map(prevOverlaySelection);
      },
      redo: () => {
        atlas.selectionOnAnchors = afterOnAnchors;
        setSelection(atlas, afterMask ? new Uint8Array(afterMask) : null);
        atlas.overlaySelection = new Map(afterOverlaySelection);
      },
    });
  } else {
    atlas.recordHistory({
      label: modeLabels[mode] ?? 'Lasso selection',
      undo: () => {
        atlas.selectionOnAnchors = beforeOnAnchors;
        setSelection(atlas, beforeMask ? new Uint8Array(beforeMask) : null);
      },
      redo: () => {
        atlas.selectionOnAnchors = afterOnAnchors;
        setSelection(atlas, afterMask ? new Uint8Array(afterMask) : null);
      },
    });
  }
}

/**
 * Set the current selection mask (byte-per-row format: 0 = not selected, 1 = selected).
 * Accepts Uint8Array for backward compatibility with the Atlas.setSelection delegation;
 * internally typed as ByteMask on atlas.selection.
 */
export function setSelection(atlas: Atlas, mask: ByteMask | Uint8Array | null): void {
  atlas.selection = mask as ByteMask | null;
  atlas.selectedCount = mask ? countSelected(mask) : 0;
  if (!mask) {
    atlas.selectionOnAnchors = false;
    atlas.overlaySelection.clear(); // Clear overlay selections when base selection is cleared
  }
  atlas.comparison = null;
  atlas.comparing = false;
  atlas.compareSeq++;
  atlas.recolor();
  // Notify Python handle: push selection mask via comm.
  notifySelectionChanged(atlas);
}

export function clearSelection(atlas: Atlas): void {
  if (!atlas.selection) return;
  const beforeMask = asByteMask(new Uint8Array(atlas.selection));
  const beforeOnAnchors = atlas.selectionOnAnchors;
  setSelection(atlas, null);
  atlas.recordHistory({
    label: 'Clear selection',
    undo: () => {
      atlas.selectionOnAnchors = beforeOnAnchors;
      setSelection(atlas, asByteMask(new Uint8Array(beforeMask)));
    },
    redo: () => {
      setSelection(atlas, null);
    },
  });
}

export function invertSelection(atlas: Atlas): void {
  if (!atlas.prepared || !atlas.anchorPos) return;
  const beforeMask = atlas.selection ? asByteMask(new Uint8Array(atlas.selection)) : null;
  const beforeOnAnchors = atlas.selectionOnAnchors;
  const scope = atlas.selectionOnAnchors ? atlas.anchorPos : undefined;
  setSelection(atlas, invertSel(atlas.selection, atlas.nKept, scope));
  const afterMask = atlas.selection ? asByteMask(new Uint8Array(atlas.selection)) : null;
  atlas.recordHistory({
    label: 'Invert selection',
    undo: () => {
      atlas.selectionOnAnchors = beforeOnAnchors;
      setSelection(atlas, beforeMask ? asByteMask(new Uint8Array(beforeMask)) : null);
    },
    redo: () => {
      setSelection(atlas, afterMask ? asByteMask(new Uint8Array(afterMask)) : null);
    },
  });
}

export function compareSelection(atlas: Atlas): void {
  if (!atlas.selection) return;
  atlas.comparing = true;
  atlas.comparison = null;
  atlas.comparisonLabel = 'selection vs all rows';
  vscode.post({ type: 'compareSelection', seq: ++atlas.compareSeq, mask: packBits(atlas.selection) });
}

export function selectionToFrame(atlas: Atlas): void {
  if (!atlas.selection) return;
  // Include overlay row selections when present.
  // overlaySelection stores packed-bit masks (BitMask) but Map<string, Uint8Array> is not
  // narrowed to BitMask; cast to asByteMask to satisfy packBits signature while preserving
  // existing wire-format behavior.
  const overlayMasks: { layerId: string; variable: string; mask: BitMask }[] = [];
  for (const [layerId, mask] of atlas.overlaySelection) {
    if (!mask.some((b) => b !== 0)) continue;
    const layer = atlas.layers.find((l) => l.id === layerId);
    if (!layer) continue;
    overlayMasks.push({ layerId, variable: layer.sourceName ?? layer.name, mask: packBits(asByteMask(mask)) });
  }
  vscode.post({
    type: 'selectionFrame',
    mask: packBits(atlas.selection),
    overlayMasks: overlayMasks.length > 0 ? overlayMasks : undefined,
  });
}

/**
 * Open one row (the pinned card's) in Positron's Data Explorer: Atlas creates a one-row
 * DataFrame, `<variable>_row`, the same way as "New DataFrame from selection". Positron's API
 * can't scroll an open Data Explorer to a row, so this is the closest to "go to row".
 */
export function rowToFrame(atlas: Atlas, keptIdx: number): void {
  const n = atlas.nKept;
  if (!(keptIdx >= 0 && keptIdx < n)) return;
  const mask = asByteMask(new Uint8Array(n));
  mask[keptIdx] = 1;
  const base = `${atlas.variable}_row`;
  vscode.post({
    type: 'selectionFrame',
    mask: packBits(mask),
    baseName: /^[A-Za-z_][A-Za-z0-9_]*$/.test(base) ? base : undefined,
  });
}

/**
 * Extract the prepared-row indices of all selected rows from the selection mask.
 *
 * NOTE: atlas.selection is a byte-per-row array (0 = not selected, 1 = selected),
 * matching the internal format used by combineSelection/countSelected.  It is NOT a
 * packed bitmask (packed bitmasks only appear in the ToHost 'selectionChanged' message
 * after going through packBits).
 */
export function getSelectedPrepIndices(selection: ByteMask, nKept: number): Uint32Array {
  let count = 0;
  for (let i = 0; i < nKept; i++) {
    if (selection[i]) count++;
  }
  const out = new Uint32Array(count);
  let j = 0;
  for (let i = 0; i < nKept; i++) {
    if (selection[i]) out[j++] = i;
  }
  return out;
}

/**
 * Fly to a prepared-row index and open its pinned card.
 * Follows the same pattern as stepToNextMatch in search.ts.
 */
export function flyToPrepIdx(atlas: Atlas, prepIdx: number): void {
  if (!atlas.renderer) return;
  const xy = atlas.projection === 'done' && atlas.allXY ? atlas.allXY : atlas.anchorXY;
  if (!xy) return;
  const d = atlas.dims;
  let wx: number,
    wy: number,
    wz = 0;
  if (atlas.allXY && atlas.projection === 'done') {
    if (prepIdx * d + 1 >= xy.length) return;
    wx = xy[prepIdx * d];
    wy = xy[prepIdx * d + 1];
    wz = d === 3 ? xy[prepIdx * d + 2] : 0;
  } else if (atlas.anchorXY && atlas.anchorPos) {
    // Find the anchor for this prepared row.
    const nA = atlas.prepared?.nAnchors ?? 0;
    let found = false;
    wx = 0;
    wy = 0;
    for (let j = 0; j < nA; j++) {
      if (atlas.anchorPos[j] === prepIdx) {
        wx = atlas.anchorXY[j * d];
        wy = atlas.anchorXY[j * d + 1];
        wz = d === 3 ? atlas.anchorXY[j * d + 2] : 0;
        found = true;
        break;
      }
    }
    if (!found) return;
  } else {
    return;
  }
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  atlas.renderer.flyToPoint(wx, wy, 600, reduced, wz);
  // Open pinned card.
  const keepIdx = atlas.hit?.map(prepIdx) ?? prepIdx;
  const title = atlas.textsStore.ready ? (atlas.textsStore.get(prepIdx) ?? undefined) : undefined;
  const { width: w, height: h } = atlas.renderer.canvasSize;
  atlas.pinnedCard = {
    x: w / 2,
    y: h / 2,
    row: keepIdx,
    rowLabel: '…',
    values: [],
    title,
    preparedIdx: prepIdx,
    layerId: 'base',
  };
  atlas.renderer.setHoverRing(prepIdx, prepIdx);
  const seq = ++atlas.hoverRowsSeq;
  atlas.hoverInflight = seq;
  vscode.post({ type: 'rows', seq, indices: [prepIdx] });
}

/**
 * Update the live lasso bounding-box overlay from screen-space polygon vertices.
 * Pass null to remove it. Called by LassoLayer.svelte on every pointer move.
 */
export function setLassoBounds(atlas: Atlas, screenPoly: [number, number][] | null): void {
  if (!atlas.renderer) return;
  if (!screenPoly || screenPoly.length < 2) {
    atlas.renderer.setLassoBounds(null);
    return;
  }
  // Convert screen vertices to world coordinates and compute axis-aligned bounding box.
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [sx, sy] of screenPoly) {
    const [wx, wy] = atlas.renderer.unproject(sx, sy);
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
  }
  atlas.renderer.setLassoBounds(isFinite(minX) ? [minX, minY, maxX, maxY] : null);
}

/** Recolor with selection fade. Called by recolor() in colors.ts. */
export function applySelectionFade(atlas: Atlas, colorsAll: Uint8Array): void {
  const n = atlas.nKept;
  if (atlas.selection && atlas.selection.length === n) {
    fadeUnselected(colorsAll, atlas.selection, hexToRgb(toHex(plotBackground(atlas))));
  }
}
