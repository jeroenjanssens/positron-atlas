/**
 * Nearest rows on the map: the "Map" choice of the rows panel's neighbor toggle.
 *
 * The default ("Features") asks the kernel for the nearest rows in the prepared feature space.
 * "Map" measures the distance between map positions instead (2D or 3D world coordinates), so
 * the list matches what looks close on screen. It runs here, in the panel: an exact search over
 * every positioned row, no kernel round trip.
 */
import type { Atlas } from '../atlas.svelte';
import type { NeighborsResult } from './neighbors';

/**
 * The k positions nearest to position `query` (Euclidean), nearest first, excluding `query`.
 *
 * `xy` holds `n` positions with `nd` coordinates each. Returns position indices and distances.
 */
export function nearestByPosition(
  xy: ArrayLike<number>,
  nd: number,
  n: number,
  query: number,
  k: number,
): { indices: number[]; distances: number[] } {
  const kk = Math.max(0, Math.min(k, n - 1));
  if (kk === 0 || query < 0 || query >= n) return { indices: [], distances: [] };
  const q = Array.from({ length: nd }, (_, j) => xy[query * nd + j]);
  // Keep the best kk in a list sorted by squared distance (kk is small: tens to hundreds).
  const bestIdx: number[] = [];
  const bestSq: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === query) continue;
    let sq = 0;
    for (let j = 0; j < nd; j++) {
      const d = xy[i * nd + j] - q[j];
      sq += d * d;
    }
    if (!Number.isFinite(sq)) continue; // not positioned yet
    if (bestSq.length === kk && sq >= bestSq[kk - 1]) continue;
    let pos = bestSq.length;
    while (pos > 0 && bestSq[pos - 1] > sq) pos--;
    bestSq.splice(pos, 0, sq);
    bestIdx.splice(pos, 0, i);
    if (bestSq.length > kk) {
      bestSq.pop();
      bestIdx.pop();
    }
  }
  return { indices: bestIdx, distances: bestSq.map(Math.sqrt) };
}

/**
 * The k rows nearest to prepared row `prepIdx` on the map, as prepared-row indices.
 *
 * Uses every row once placement is done; before that only the anchors are positioned, so only
 * they are searched (and the query must be one of them).
 */
export function mapNeighbors(atlas: Atlas, prepIdx: number, k: number): NeighborsResult {
  const nd = atlas.dims;
  if (atlas.allXY && atlas.projection === 'done') {
    const n = Math.floor(atlas.allXY.length / nd);
    return nearestByPosition(atlas.allXY, nd, n, prepIdx, k);
  }
  const axy = atlas.anchorXY;
  if (!axy) return { indices: [], distances: [] };
  const n = Math.floor(axy.length / nd);
  const pos = atlas.anchorPos;
  // Anchor j is prepared row pos[j]; without anchorPos every row is an anchor.
  const query = pos ? pos.indexOf(prepIdx) : prepIdx;
  const r = nearestByPosition(axy, nd, n, query, k);
  return { indices: pos ? r.indices.map((j) => pos[j]) : r.indices, distances: r.distances };
}
