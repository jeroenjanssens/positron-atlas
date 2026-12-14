/**
 * Search: search the title/chosen text column across all prepared rows.
 *
 * When the TextsStore is preloaded the search runs locally (no kernel round
 * trip).  Otherwise the host's `search` message path is used and the kernel
 * performs a vectorized case-insensitive substring (or regex) search.
 *
 * Results are cached by (column, query) so that repeated identical queries
 * do not trigger extra work.  Matches are highlighted on the renderer via
 * the two-pass search filter; non-matches are faded.  Pressing ↓/Enter steps
 * to the next match (animated fly-to + pinned card); ↑/Shift+Enter goes to
 * the previous match.  Escape clears everything.
 */

import type { Atlas } from '../atlas.svelte';
import type { FileRef } from '../../shared/protocol';
import { vscode } from '../vscode';
import { detectTitleColumn } from '../hover/texts';
import { lowerBound } from '../logic';

// ---- public helpers ------------------------------------------------------------------

/** Return the column index to search (title column or first text column). */
export function searchColumn(atlas: Atlas): number | null {
  const col = atlas.tooltipOpts.titleColumn;
  if (typeof col === 'number') return col;
  return detectTitleColumn(atlas.describe?.columns ?? []);
}

/**
 * O3: Prefetch the texts for the search column after the map is ready.
 *
 * Called once after `atlas.phase` transitions to `'ready'` (from umap.svelte.ts
 * or projection.svelte.ts).  Uses an idle callback so it runs after the map
 * renders, not during the phase transition.  No-op when:
 *   - texts are already loaded or requested;
 *   - no search column is known for this dataset;
 *   - the phase is not 'ready'.
 *
 * When the texts arrive before the first search, all subsequent searches run
 * locally (no kernel round trip), eliminating ~200 ms per search.
 */
export function prefetchTextsIfNeeded(atlas: Atlas): void {
  if (atlas.textsStore.requested_ || atlas.phase !== 'ready') return;
  const col = searchColumn(atlas);
  if (col === null) return;
  const schedule =
    typeof requestIdleCallback !== 'undefined'
      ? (cb: () => void) => requestIdleCallback(cb, { timeout: 2000 })
      : (cb: () => void) => setTimeout(cb, 100);
  schedule(() => {
    // Re-check: another call may have already posted the request.
    if (atlas.textsStore.requested_ || atlas.phase !== 'ready') return;
    const c = searchColumn(atlas);
    if (c === null) return;
    atlas.textsStore.markRequested(c);
    vscode.post({ type: 'texts', column: c, maxChars: 120 });
  });
}

// ---- module-level search-filter buffers (O(n) allocation avoided on repeated searches) ----

/** Persistent Float32Array for the single-set (anchors-only) search filter. Resized when needed. */
let _sfBuf: Float32Array | null = null;
/** Persistent Float32Array for the all-placed-rows set in the two-set path. Resized when needed. */
let _sfAllBuf: Float32Array | null = null;
/** Persistent Float32Array for the remaining-anchors set in the two-set path. Resized when needed. */
let _sfAnchorBuf: Float32Array | null = null;

/**
 * Run a search for `query` on `column`.  Called from the SearchBox debounce.
 * Clears the current highlight first; then either runs a local search
 * (TextsStore ready) or posts a kernel `search` message.
 */
export function runSearch(atlas: Atlas, query: string, column: number, regex = false): void {
  const q = query.trim();
  if (!q) {
    clearSearch(atlas);
    return;
  }

  const cacheKey = `${column}:${regex ? 're:' : ''}${q}`;
  const cached = atlas.searchCache.get(cacheKey);
  if (cached !== undefined) {
    _applyMask(atlas, cached, q, column);
    return;
  }

  const nKept = atlas.nKept;
  if (nKept === 0) return;

  // Only use local path when texts are loaded for the SAME column being searched.
  // If the user switches search column after a prefetch for a different column,
  // the stored texts would be wrong, so fall through to the kernel path.
  if (atlas.textsStore.ready && (atlas.textsStore.column === column || atlas.textsStore.column === -1)) {
    // Local search: iterate over the TextsStore without a kernel call.
    const mask = new Uint8Array(nKept);
    const qLower = q.toLowerCase();
    let matchPat: RegExp | null = null;
    if (regex) {
      try {
        matchPat = new RegExp(q, 'i');
      } catch {
        matchPat = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      }
    }
    let count = 0;
    for (let i = 0; i < nKept; i++) {
      const text = atlas.textsStore.get(i) ?? '';
      const hit = matchPat ? matchPat.test(text) : text.toLowerCase().includes(qLower);
      if (hit) {
        mask[i] = 1;
        count++;
      }
    }
    atlas.searchCache.set(cacheKey, mask);
    // Pass count directly: avoids an extra O(nKept) loop in _applyMask.
    _applyMask(atlas, mask, q, column, count);
    return;
  }

  // Kernel search: post the message and wait for 'searchResults'.
  // Also kick off texts loading in the background so future searches can run locally.
  if (!atlas.textsStore.requested_ && atlas.phase === 'ready') {
    atlas.textsStore.markRequested(column);
    vscode.post({ type: 'texts', column, maxChars: 120 });
  }
  atlas.searchPending = true;
  atlas.searchQuery = q;
  performance.mark('atlas-search-kernel-dispatch');
  vscode.post({ type: 'search', column, query: q, limit: 100_000, regex });
}

/**
 * Handle the host's `searchResults` message (kernel search path).
 */
export async function onSearchResults(
  atlas: Atlas,
  msg: { type: 'searchResults'; column: number; query: string; file: FileRef; count: number },
): Promise<void> {
  atlas.searchPending = false;
  if (atlas.searchQuery !== msg.query) return; // stale result
  try {
    performance.mark('atlas-search-fetch-start');
    const buf = await fetch(msg.file.uri).then((r) => r.arrayBuffer());
    performance.mark('atlas-search-fetch-end');
    performance.measure('atlas-search-fetch', 'atlas-search-fetch-start', 'atlas-search-fetch-end');

    performance.mark('atlas-search-mask-start');
    const indices = new Uint32Array(buf);
    const nKept = atlas.nKept;
    const mask = new Uint8Array(nKept);
    // Build the mask from the index list; count is known from indices.length,
    // avoiding an O(nKept) pass in _applyMask.
    let count = 0;
    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k];
      if (idx < nKept) {
        mask[idx] = 1;
        count++;
      }
    }
    performance.mark('atlas-search-mask-end');
    performance.measure('atlas-search-mask', 'atlas-search-mask-start', 'atlas-search-mask-end');

    const cacheKey = `${msg.column}::${msg.query}`;
    atlas.searchCache.set(cacheKey, mask);
    _applyMask(atlas, mask, msg.query, msg.column, count);
  } catch {
    atlas.searchMask = null;
    atlas.searchMatchCount = 0;
    atlas.renderer?.setSearch(null);
  }
}

/**
 * Handle the host's `searchEmpty` message (no matches from kernel).
 */
export function onSearchEmpty(atlas: Atlas, msg: { type: 'searchEmpty'; column: number; query: string }): void {
  atlas.searchPending = false;
  if (atlas.searchQuery !== msg.query) return;
  _applyMask(atlas, new Uint8Array(atlas.nKept), msg.query, msg.column);
}

/** Clear the search state and restore normal rendering. */
export function clearSearch(atlas: Atlas): void {
  atlas.searchQuery = '';
  atlas.searchMask = null;
  atlas.searchMatchCount = 0;
  atlas.searchPending = false;
  atlas.searchCurrentIndex = -1;
  atlas.searchMatchIndices = null;
  atlas.renderer?.setSearch(null);
}

// ---- J1: step through results ------------------------------------------------

/**
 * Collect the prepared-row indices that match the current search mask.
 * The result is sorted by x-then-y world position for a consistent traversal
 * order that feels spatial. Cached in atlas.searchMatchIndices.
 */
function matchIndices(atlas: Atlas): number[] {
  if (atlas.searchMatchIndices) return atlas.searchMatchIndices;
  const mask = atlas.searchMask;
  if (!mask) return [];
  const indices: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) indices.push(i);
  }
  // Sort by x position for spatial traversal (optional but predictable).
  const xy = atlas.projection === 'done' && atlas.allXY ? atlas.allXY : atlas.anchorXY;
  if (xy) {
    const d = atlas.dims;
    indices.sort((a, b) => {
      const ax = a * d < xy.length ? xy[a * d] : 0;
      const bx = b * d < xy.length ? xy[b * d] : 0;
      return ax - bx;
    });
  }
  atlas.searchMatchIndices = indices;
  return indices;
}

/**
 * Get the world-space (x, y, z) of a prepared-row index.
 * z is 0 in 2D mode. Returns null when no layout is available yet.
 */
function prepIdxWorldXYZ(atlas: Atlas, prepIdx: number): [number, number, number] | null {
  const xy = atlas.projection === 'done' && atlas.allXY ? atlas.allXY : atlas.anchorXY;
  if (!xy) return null;
  const d = atlas.dims;

  if (atlas.allXY && atlas.projection === 'done') {
    // All rows placed: index directly.
    if (prepIdx * d + 1 < xy.length) {
      return [xy[prepIdx * d], xy[prepIdx * d + 1], d === 3 ? xy[prepIdx * d + 2] : 0];
    }
  } else if (atlas.anchorXY && atlas.anchorPos) {
    // Need to find the anchor for this prepared row.
    const nA = atlas.prepared?.nAnchors ?? 0;
    for (let j = 0; j < nA; j++) {
      if (atlas.anchorPos[j] === prepIdx) {
        return [atlas.anchorXY[j * d], atlas.anchorXY[j * d + 1], d === 3 ? atlas.anchorXY[j * d + 2] : 0];
      }
    }
    // Not an anchor – not positioned yet.
    return null;
  } else if (atlas.anchorXY) {
    // No anchorPos: prepared-row === anchor index.
    if (prepIdx * d + 1 < xy.length) {
      return [xy[prepIdx * d], xy[prepIdx * d + 1], d === 3 ? xy[prepIdx * d + 2] : 0];
    }
  }
  return null;
}

/**
 * Open a pinned card for a given prepared-row index.
 * Sets an instant card (title from texts store, position at canvas center)
 * and posts a rows request so the full values fill in asynchronously.
 */
function openCardForPrepIdx(atlas: Atlas, prepIdx: number): void {
  if (!atlas.renderer) return;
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
  // Request the full row so the card fills in.
  const seq = ++atlas.hoverRowsSeq;
  atlas.hoverInflight = seq;
  vscode.post({ type: 'rows', seq, indices: [prepIdx] });
}

/**
 * Step to the next (direction = 1) or previous (direction = -1) search match.
 * Flies to it (animated, ~600 ms, ease-out) and opens its pinned card.
 * Wraps around at the end/start of the match list.
 * No-op when there are no matches or no layout.
 */
export function stepToNextMatch(atlas: Atlas, direction: 1 | -1): void {
  const indices = matchIndices(atlas);
  if (indices.length === 0) return;

  let next = atlas.searchCurrentIndex + direction;
  if (next >= indices.length) next = 0;
  if (next < 0) next = indices.length - 1;
  atlas.searchCurrentIndex = next;

  const prepIdx = indices[next];
  const pos = prepIdxWorldXYZ(atlas, prepIdx);
  if (pos) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    atlas.renderer?.flyToPoint(pos[0], pos[1], 600, reduced, pos[2]);
  }
  openCardForPrepIdx(atlas, prepIdx);
}

/**
 * Returns search summary suitable for a filter chip or other UI.
 *   { query, matches, current }  — current is 1-based (0 when not stepped into)
 */
export function searchSummary(atlas: Atlas): { query: string; matches: number; current: number } {
  return {
    query: atlas.searchQuery,
    matches: atlas.searchMatchCount,
    current: atlas.searchCurrentIndex >= 0 ? atlas.searchCurrentIndex + 1 : 0,
  };
}

/**
 * Zoom the view to the bounding box of the matched points.
 * No-op when there are no matches or no layout yet.
 * In 3D mode, uses fit3D so the z extent and current camera angle are both
 * taken into account; the whole bounding sphere is guaranteed to be in view.
 */
export function zoomToSearchMatches(atlas: Atlas): void {
  const mask = atlas.searchMask;
  if (!mask || !atlas.renderer || !atlas.anchorXY || !atlas.prepared) return;

  const xy = atlas.allXY ?? atlas.anchorXY;
  const nPts = atlas.allXY ? atlas.placedRows : atlas.prepared.nAnchors;

  // Collect matched positions (track z for 3D mode).
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  let found = false;

  const d = atlas.dims;
  if (atlas.allXY && atlas.placedRows > 0) {
    // Placed rows: prepared-row i → allXY[d*i … d*i+2].
    for (let i = 0; i < atlas.placedRows && i < mask.length; i++) {
      if (mask[i]) {
        const x = atlas.allXY[d * i];
        const y = atlas.allXY[d * i + 1];
        const z = d === 3 ? atlas.allXY[d * i + 2] : 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        found = true;
      }
    }
  } else if (atlas.anchorXY && atlas.anchorPos) {
    // Anchors only: anchor j has prepared-row atlas.anchorPos[j].
    for (let j = 0; j < atlas.prepared.nAnchors; j++) {
      const prepIdx = atlas.anchorPos[j];
      if (prepIdx < mask.length && mask[prepIdx]) {
        const x = atlas.anchorXY[d * j];
        const y = atlas.anchorXY[d * j + 1];
        const z = d === 3 ? atlas.anchorXY[d * j + 2] : 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        found = true;
      }
    }
  } else if (atlas.anchorXY) {
    // No anchorPos (all rows are anchors): prepared-row i = anchor i.
    for (let i = 0; i < nPts && i < mask.length; i++) {
      if (mask[i]) {
        const x = xy[d * i];
        const y = xy[d * i + 1];
        const z = d === 3 ? xy[d * i + 2] : 0;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        found = true;
      }
    }
  }

  if (!found) return;

  if (d === 3) {
    // In 3D, fit3D places the camera to show the full bounding sphere, so
    // points are always in view regardless of camera orientation.
    const pad = Math.max((maxX - minX) * 0.1, (maxY - minY) * 0.1, (maxZ - minZ) * 0.1, 0.1);
    atlas.renderer.fit3D([minX - pad, minY - pad, minZ - pad, maxX + pad, maxY + pad, maxZ + pad], true);
  } else {
    // Add a small padding.
    const pad = Math.max((maxX - minX) * 0.1, (maxY - minY) * 0.1, 0.1);
    atlas.renderer.fit([minX - pad, minY - pad, maxX + pad, maxY + pad], true, atlas.legendWidth());
  }
}

// ---- internal helpers ----------------------------------------------------------------

/**
 * Build per-set search filter arrays and push them to the renderer.
 * Reuses persistent module-level Float32Array buffers (resized only when the
 * point count changes) to avoid GC pressure on each search.
 *
 * Mirrors the set construction in atlas/render.ts:
 *   showingAll → two sets [all-placed, remaining-anchors]
 *   otherwise  → one set [anchors]
 */
function _buildSearchFilters(atlas: Atlas, mask: Uint8Array): (Float32Array | null)[] {
  if (!atlas.prepared) return [];
  const hasAll = !!atlas.allXY && !!atlas.anchorPos && atlas.placedRows > 0 && atlas.prepared.needsProjection;

  if (hasAll) {
    const placed = atlas.placedRows;
    const nA = atlas.prepared.nAnchors;
    const first = lowerBound(atlas.anchorPos!, placed);
    const nRemaining = nA - first;

    // Reuse persistent buffers; resize only when size changes.
    if (!_sfAllBuf || _sfAllBuf.length !== placed) _sfAllBuf = new Float32Array(placed);
    else _sfAllBuf.fill(0);
    if (!_sfAnchorBuf || _sfAnchorBuf.length !== nRemaining) _sfAnchorBuf = new Float32Array(nRemaining);
    else _sfAnchorBuf.fill(0);

    for (let i = 0; i < placed; i++) _sfAllBuf[i] = i < mask.length && mask[i] ? 1 : 0;

    for (let j = 0; j < nRemaining; j++) {
      const prepIdx = atlas.anchorPos![first + j];
      _sfAnchorBuf[j] = prepIdx < mask.length && mask[prepIdx] ? 1 : 0;
    }

    return [_sfAllBuf, _sfAnchorBuf];
  } else {
    const nA = atlas.prepared.nAnchors;

    // Reuse persistent buffer; resize only when nAnchors changes.
    if (!_sfBuf || _sfBuf.length !== nA) _sfBuf = new Float32Array(nA);
    else _sfBuf.fill(0);

    if (atlas.prepared.needsProjection && atlas.anchorPos) {
      for (let j = 0; j < nA; j++) {
        const prepIdx = atlas.anchorPos[j];
        _sfBuf[j] = prepIdx < mask.length && mask[prepIdx] ? 1 : 0;
      }
    } else {
      // No projection needed: prepared-row i === anchor i.
      for (let i = 0; i < nA; i++) _sfBuf[i] = i < mask.length && mask[i] ? 1 : 0;
    }
    return [_sfBuf];
  }
}

/**
 * Apply a search result mask to the atlas and push it to the renderer.
 *
 * @param knownCount  Optional pre-computed match count; when provided the
 *                    O(nKept) counting loop is skipped.
 */
function _applyMask(atlas: Atlas, mask: Uint8Array, query: string, _column: number, knownCount?: number): void {
  const before = atlas.searchMask;
  const beforeQ = atlas.searchQuery;
  atlas.searchQuery = query;
  atlas.searchMask = mask;
  if (knownCount !== undefined) {
    atlas.searchMatchCount = knownCount;
  } else {
    // Fallback: count from the mask (O(nKept)); used only for cached results
    // where the count was not recorded at build time.
    atlas.searchMatchCount = 0;
    for (const v of mask) if (v) atlas.searchMatchCount++;
  }
  // Reset step index whenever the results change (new query or new data).
  atlas.searchCurrentIndex = -1;
  atlas.searchMatchIndices = null;

  if (atlas.searchMatchCount === 0 || !atlas.prepared) {
    atlas.renderer?.setSearch(null);
  } else {
    performance.mark('atlas-search-filter-start');
    const sf = _buildSearchFilters(atlas, mask);
    performance.mark('atlas-search-filter-end');
    performance.measure('atlas-search-filter', 'atlas-search-filter-start', 'atlas-search-filter-end');

    performance.mark('atlas-search-render-start');
    atlas.renderer?.setSearch(sf);
    performance.mark('atlas-search-render-end');
    performance.measure('atlas-search-render', 'atlas-search-render-start', 'atlas-search-render-end');
  }

  // Record undo step so Cmd/Ctrl+Z can restore the previous search highlight.
  atlas.recordHistory({
    label: `Search "${query}"`,
    undo: () => {
      if (before) _applyMask(atlas, before, beforeQ, _column);
      else clearSearch(atlas);
    },
    redo: () => _applyMask(atlas, mask, query, _column),
    coalesceKey: 'search',
  });
}

/**
 * High-level search entry point: looks up the search column, clears on empty
 * query, and delegates to runSearch / clearSearch.
 */
export function search(atlas: Atlas, query: string, regex = false): void {
  const col = searchColumn(atlas);
  if (!query.trim()) {
    clearSearch(atlas);
    return;
  }
  if (col === null) return;
  runSearch(atlas, query, col, regex);
}
