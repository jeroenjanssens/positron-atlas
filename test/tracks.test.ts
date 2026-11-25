/**
 * Tests for src/webview/atlas/tracks.ts (pure data-transform functions).
 *
 * Note: createPathLayer is not tested here because it instantiates a deck.gl
 * PathLayer whose GPU state cannot be verified in unit tests.
 *
 * Tests:
 *  - thinIndices: identity for n ≤ MAX_TRACKS, uniform sampling above
 *  - buildTrackPaths: 2D and 3D positions, colorBy='id', colorBy='time', fadingTail
 */
import { describe, expect, it } from 'vitest';
import { thinIndices, buildTrackPaths, MAX_TRACKS } from '../src/webview/atlas/tracks';

// ---------------------------------------------------------------------------
// thinIndices
// ---------------------------------------------------------------------------

describe('thinIndices', () => {
  it('returns an identity array [0..n-1] when n ≤ MAX_TRACKS', () => {
    for (const n of [0, 1, 100, MAX_TRACKS]) {
      const idx = thinIndices(n);
      expect(idx.length, `n=${n}`).toBe(n);
      for (let i = 0; i < n; i++) expect(idx[i]).toBe(i);
    }
  });

  it('returns exactly MAX_TRACKS elements when n > MAX_TRACKS', () => {
    const idx = thinIndices(MAX_TRACKS + 1000);
    expect(idx.length).toBe(MAX_TRACKS);
  });

  it('thinned indices are strictly non-decreasing and within range', () => {
    const n = MAX_TRACKS * 2;
    const idx = thinIndices(n);
    for (let i = 0; i < idx.length; i++) {
      expect(idx[i]).toBeGreaterThanOrEqual(0);
      expect(idx[i]).toBeLessThan(n);
      if (i > 0) expect(idx[i]).toBeGreaterThanOrEqual(idx[i - 1]);
    }
  });

  it('always includes track 0 when n > MAX_TRACKS', () => {
    const idx = thinIndices(MAX_TRACKS * 3);
    expect(idx[0]).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// buildTrackPaths — 2D colorBy='id'
// ---------------------------------------------------------------------------

describe('buildTrackPaths — 2D, colorBy=id', () => {
  function makeTwoTracks2D() {
    // Track 0: 3 points (0,1), (2,3), (4,5)
    // Track 1: 2 points (6,7), (8,9)
    const xy = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const starts = Uint32Array.from([0, 3]);
    const lengths = Uint32Array.from([3, 2]);
    // id colors: track 0 = [100,150,200,255], track 1 = [50,80,120,200]
    const idColors = [100, 150, 200, 255, 50, 80, 120, 200];
    const trackIdx = Uint32Array.from([0, 1]);
    return { xy, starts, lengths, idColors, trackIdx };
  }

  it('produces one TrackPath per track', () => {
    const { xy, starts, lengths, idColors, trackIdx } = makeTwoTracks2D();
    const paths = buildTrackPaths(xy, starts, lengths, idColors, 2, trackIdx);
    expect(paths.length).toBe(2);
  });

  it('track 0 has 3 2D points', () => {
    const { xy, starts, lengths, idColors, trackIdx } = makeTwoTracks2D();
    const paths = buildTrackPaths(xy, starts, lengths, idColors, 2, trackIdx);
    expect(paths[0].path.length).toBe(3);
    expect(paths[0].path[0]).toEqual([0, 1]);
    expect(paths[0].path[1]).toEqual([2, 3]);
    expect(paths[0].path[2]).toEqual([4, 5]);
  });

  it('track 1 has 2 2D points', () => {
    const { xy, starts, lengths, idColors, trackIdx } = makeTwoTracks2D();
    const paths = buildTrackPaths(xy, starts, lengths, idColors, 2, trackIdx);
    expect(paths[1].path.length).toBe(2);
    expect(paths[1].path[0]).toEqual([6, 7]);
    expect(paths[1].path[1]).toEqual([8, 9]);
  });

  it('assigns id color as a single RGBA tuple when no colorBy option', () => {
    const { xy, starts, lengths, idColors, trackIdx } = makeTwoTracks2D();
    const paths = buildTrackPaths(xy, starts, lengths, idColors, 2, trackIdx);
    // color should be a flat RGBA array, not an array of arrays
    expect(Array.isArray(paths[0].color)).toBe(true);
    expect((paths[0].color as number[]).length).toBe(4);
    expect(paths[0].color).toEqual([100, 150, 200, 255]);
    expect(paths[1].color).toEqual([50, 80, 120, 200]);
  });
});

// ---------------------------------------------------------------------------
// buildTrackPaths — 3D positions
// ---------------------------------------------------------------------------

describe('buildTrackPaths — 3D', () => {
  it('3D track has 3-element points [x,y,z]', () => {
    // 2 tracks, 2 points each
    const xy = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const starts = Uint32Array.from([0, 2]);
    const lengths = Uint32Array.from([2, 2]);
    const idColors = [255, 0, 0, 255, 0, 255, 0, 255];
    const trackIdx = Uint32Array.from([0, 1]);
    const paths = buildTrackPaths(xy, starts, lengths, idColors, 3, trackIdx);
    expect(paths[0].path[0]).toEqual([0, 1, 2]);
    expect(paths[0].path[1]).toEqual([3, 4, 5]);
    expect(paths[1].path[0]).toEqual([6, 7, 8]);
  });
});

// ---------------------------------------------------------------------------
// buildTrackPaths — colorBy='time'
// ---------------------------------------------------------------------------

describe('buildTrackPaths — colorBy=time', () => {
  it('per-vertex colors are RGBA arrays when colorBy=time', () => {
    const xy = new Float32Array([0, 0, 1, 1, 2, 2]); // 3 points, track 0
    const starts = Uint32Array.from([0]);
    const lengths = Uint32Array.from([3]);
    const idColors = [128, 128, 128, 255];
    const trackIdx = Uint32Array.from([0]);
    // 3 time values: 0, 0.5, 1 → 3 different colors
    const times = new Float32Array([0, 0.5, 1]);
    const paths = buildTrackPaths(xy, starts, lengths, idColors, 2, trackIdx, {
      colorBy: 'time',
      times,
    });
    // color should be an array of RGBA tuples
    expect(Array.isArray(paths[0].color)).toBe(true);
    const colors = paths[0].color as [number, number, number, number][];
    expect(colors.length).toBe(3);
    // Each entry is a 4-element tuple
    for (const c of colors) expect(c.length).toBe(4);
    // First and last colors differ (t=0 → blue, t=1 → yellow in viridis ramp)
    const [r0, , , ] = colors[0];
    const [rN, , , ] = colors[2];
    expect(r0).not.toBe(rN);
  });
});

// ---------------------------------------------------------------------------
// buildTrackPaths — fadingTail
// ---------------------------------------------------------------------------

describe('buildTrackPaths — fadingTail', () => {
  it('first vertex has ~10% alpha, last has full id alpha', () => {
    const xy = new Float32Array([0, 0, 1, 1, 2, 2, 3, 3]); // 4 points, 1 track
    const starts = Uint32Array.from([0]);
    const lengths = Uint32Array.from([4]);
    const idColors = [255, 0, 0, 200]; // alpha=200
    const trackIdx = Uint32Array.from([0]);
    const paths = buildTrackPaths(xy, starts, lengths, idColors, 2, trackIdx, {
      fadingTail: true,
    });
    const colors = paths[0].color as [number, number, number, number][];
    expect(colors.length).toBe(4);
    // Last vertex (newest) should have full alpha (200)
    expect(colors[3][3]).toBe(200);
    // First vertex (oldest) should have ~10% of 200 = ~20
    expect(colors[0][3]).toBeLessThan(50);
    expect(colors[0][3]).toBeGreaterThanOrEqual(0);
    // Alpha should be non-decreasing (oldest → newest)
    for (let i = 1; i < colors.length; i++) {
      expect(colors[i][3]).toBeGreaterThanOrEqual(colors[i - 1][3]);
    }
  });
});
