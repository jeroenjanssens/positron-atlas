/** Nearest rows on the map (the rows panel's "Map" neighbor toggle). */
import { describe, expect, it } from 'vitest';
import { mapNeighbors, nearestByPosition } from '../src/webview/atlas/mapNeighbors';
import type { Atlas } from '../src/webview/atlas.svelte';

// Five points on a line (2D): x = 0, 1, 3, 6, 10.
const line = new Float32Array([0, 0, 1, 0, 3, 0, 6, 0, 10, 0]);

describe('nearestByPosition', () => {
  it('returns the k nearest positions, nearest first, without the query', () => {
    // Rows 0 and 3 are both at distance 3: ties keep row order.
    expect(nearestByPosition(line, 2, 5, 2, 3)).toEqual({ indices: [1, 0, 3], distances: [2, 3, 3] });
  });
  it('caps k at n - 1 and handles bad queries', () => {
    expect(nearestByPosition(line, 2, 5, 0, 99).indices).toEqual([1, 2, 3, 4]);
    expect(nearestByPosition(line, 2, 5, 7, 3).indices).toEqual([]);
  });
  it('skips rows that have no position yet (NaN)', () => {
    const xy = new Float32Array([0, 0, Number.NaN, Number.NaN, 2, 0]);
    expect(nearestByPosition(xy, 2, 3, 0, 2).indices).toEqual([2]);
  });
  it('uses all coordinates in 3D', () => {
    const xyz = new Float32Array([0, 0, 0, 0, 0, 5, 1, 1, 0]);
    expect(nearestByPosition(xyz, 3, 3, 0, 1).indices).toEqual([2]);
  });
});

describe('mapNeighbors', () => {
  it('searches all rows once placement is done', () => {
    const atlas = { dims: 2, allXY: line, projection: 'done', anchorXY: null, anchorPos: null } as unknown as Atlas;
    expect(mapNeighbors(atlas, 3, 2).indices).toEqual([2, 4]);
  });
  it('before placement, searches the anchors and maps them back to prepared rows', () => {
    // Anchors are prepared rows 10, 20, 30 at x = 0, 1, 5.
    const atlas = {
      dims: 2,
      allXY: null,
      projection: 'running',
      anchorXY: new Float32Array([0, 0, 1, 0, 5, 0]),
      anchorPos: new Uint32Array([10, 20, 30]),
    } as unknown as Atlas;
    expect(mapNeighbors(atlas, 10, 2)).toEqual({ indices: [20, 30], distances: [1, 5] });
    expect(mapNeighbors(atlas, 99, 2).indices).toEqual([]); // not an anchor: no position yet
  });
});
