/**
 * Show Neighbors — state and logic for the "Show neighbors" action on the
 * pinned hover card.
 *
 * Usage:
 *   showNeighbors(atlas, prepIdx, k)   — fires the request, sets neighborState
 *   clearNeighbors(atlas)              — clears the highlight and the rows list
 *
 * The neighbor highlight is distinct from the selection highlight: it uses teal
 * rings drawn by buildNeighborRingLayers in the renderer. Works in 2D and 3D
 * because findPointPosition in the renderer handles both.
 *
 * In 3D the rows panel keeps its "Available in 2D." stub so the canvas size is
 * stable across dimension switches. The highlight still draws in 3D.
 *
 * The pinned row appears at the top of the rows-panel list with distance 0.
 *
 * Esc order:  cheat sheet → card → selection → neighbors → other filters.
 * Unpinning the card keeps the neighbor highlight and list until ✕ or Esc.
 */

import type { Atlas } from '../atlas.svelte';
import { requestNeighbors } from './neighbors';

// ---- Exported types ----------------------------------------------------------

/** The current neighbor-highlight state, stored on atlas.neighborState. */
export interface NeighborState {
  /** Prepared-row index of the query point. */
  prepIdx: number;
  /** k requested. */
  k: number;
  /** k nearest-neighbor prepared-row indices, sorted ascending by distance. */
  indices: number[];
  /** Corresponding distances. */
  distances: number[];
  /** True while the request is in flight. */
  loading: boolean;
  /** Row label used by the filter chip (title, row label, or string(prepIdx)). */
  rowLabel: string;
}

// ---- Public API --------------------------------------------------------------

/**
 * Request and display the k nearest neighbors of `prepIdx`.
 * Sets `atlas.neighborState` immediately with loading=true, then updates it
 * when the reply arrives. Stale replies from superseded calls are discarded.
 */
export async function showNeighbors(atlas: Atlas, prepIdx: number, k: number): Promise<void> {
  // Derive the row label from the pinned card (if still open and matches).
  const card = atlas.pinnedCard;
  let rowLabel: string;
  if (card && card.preparedIdx === prepIdx) {
    rowLabel = card.title ?? (card.rowLabel != null ? String(card.rowLabel) : String(card.row));
  } else {
    rowLabel = String(prepIdx);
  }

  // Set loading state immediately so the chip and rows panel react.
  atlas.neighborState = {
    prepIdx,
    k,
    indices: [],
    distances: [],
    loading: true,
    rowLabel,
  };

  try {
    const result = await requestNeighbors(atlas, prepIdx, k);
    // Discard if superseded or cleared.
    if (!atlas.neighborState || atlas.neighborState.prepIdx !== prepIdx || atlas.neighborState.k !== k) return;
    atlas.neighborState = {
      prepIdx,
      k,
      indices: result.indices,
      distances: result.distances,
      loading: false,
      rowLabel,
    };
    // Highlight: query row + all neighbor rows.
    atlas.renderer?.setNeighborIndices([prepIdx, ...result.indices]);
  } catch {
    if (!atlas.neighborState || atlas.neighborState.prepIdx !== prepIdx) return;
    atlas.neighborState = null;
    atlas.renderer?.setNeighborIndices([]);
  }
}

/**
 * Clear the neighbor highlight, list and chip.
 */
export function clearNeighbors(atlas: Atlas): void {
  atlas.neighborState = null;
  atlas.renderer?.setNeighborIndices([]);
}
