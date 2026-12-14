/**
 * Unit tests for src/webview/atlas/showNeighbors.ts
 *
 * Tests:
 *  - showNeighbors: sets neighborState loading immediately, resolves with indices and distances
 *  - showNeighbors: superseded call is discarded (stale check)
 *  - showNeighbors: cleared call is discarded (neighborState null)
 *  - clearNeighbors: nulls neighborState and clears renderer
 *  - showNeighbors: row label derived from pinned card title/rowLabel/row
 *  - showNeighbors: loading=true when request is in flight, false after resolution
 *
 * We mock requestNeighbors and atlas.renderer to avoid real network calls.
 * We show each test fails without the change by asserting the new state shape.
 */

import { describe, expect, it, vi } from 'vitest';
import { showNeighbors, clearNeighbors } from '../src/webview/atlas/showNeighbors';

// ---------------------------------------------------------------------------
// Minimal atlas mock
// ---------------------------------------------------------------------------

function makeAtlas(overrides: Record<string, unknown> = {}) {
  return {
    phase: 'ready',
    neighborState: null as import('../src/webview/atlas/showNeighbors').NeighborState | null,
    pinnedCard: null as {
      preparedIdx: number;
      row: number;
      rowLabel?: string;
      title?: string;
    } | null,
    renderer: {
      setNeighborIndices: vi.fn(),
    },
    ...overrides,
  } as unknown as import('../src/webview/atlas.svelte').Atlas;
}

// ---------------------------------------------------------------------------
// Mock requestNeighbors
// ---------------------------------------------------------------------------

vi.mock('../src/webview/atlas/neighbors', () => ({
  requestNeighbors: vi.fn(),
}));

import { requestNeighbors } from '../src/webview/atlas/neighbors';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('showNeighbors', () => {
  it('sets neighborState.loading=true immediately before request resolves', async () => {
    const atlas = makeAtlas();
    let resolveNeighbors!: (r: { indices: number[]; distances: number[] }) => void;
    vi.mocked(requestNeighbors).mockReturnValueOnce(
      new Promise((r) => {
        resolveNeighbors = r;
      }),
    );

    const p = showNeighbors(atlas, 5, 10);
    // Loading state should be set synchronously (before await).
    expect(atlas.neighborState).not.toBeNull();
    expect(atlas.neighborState?.loading).toBe(true);
    expect(atlas.neighborState?.prepIdx).toBe(5);
    expect(atlas.neighborState?.k).toBe(10);

    // Now resolve the request.
    resolveNeighbors({ indices: [1, 2, 3], distances: [0.1, 0.2, 0.3] });
    await p;
    expect(atlas.neighborState?.loading).toBe(false);
    expect(atlas.neighborState?.indices).toEqual([1, 2, 3]);
    expect(atlas.neighborState?.distances).toEqual([0.1, 0.2, 0.3]);
  });

  it('calls renderer.setNeighborIndices with query row + neighbors', async () => {
    const atlas = makeAtlas();
    vi.mocked(requestNeighbors).mockResolvedValueOnce({
      indices: [7, 8, 9],
      distances: [0.5, 0.6, 0.7],
    });
    await showNeighbors(atlas, 3, 3);
    expect(atlas.renderer!.setNeighborIndices).toHaveBeenCalledWith([3, 7, 8, 9]);
  });

  it('discards a stale reply when prepIdx changed', async () => {
    const atlas = makeAtlas();
    let resolveFirst!: (r: { indices: number[]; distances: number[] }) => void;
    vi.mocked(requestNeighbors)
      .mockReturnValueOnce(
        new Promise((r) => {
          resolveFirst = r;
        }),
      )
      .mockResolvedValueOnce({ indices: [20], distances: [1.0] });

    // Start first request.
    const p1 = showNeighbors(atlas, 0, 5);
    // Start second request (overwrites neighborState.prepIdx = 1).
    const p2 = showNeighbors(atlas, 1, 5);
    await p2;
    // Now resolve first (stale).
    resolveFirst({ indices: [99], distances: [0.01] });
    await p1;
    // Should show the second request's result, not the stale first.
    expect(atlas.neighborState?.prepIdx).toBe(1);
    expect(atlas.neighborState?.indices).toEqual([20]);
  });

  it('discards reply when clearNeighbors was called before resolution', async () => {
    const atlas = makeAtlas();
    let resolveN!: (r: { indices: number[]; distances: number[] }) => void;
    vi.mocked(requestNeighbors).mockReturnValueOnce(
      new Promise((r) => {
        resolveN = r;
      }),
    );
    const p = showNeighbors(atlas, 2, 5);
    clearNeighbors(atlas);
    // neighborState is null now.
    resolveN({ indices: [10], distances: [0.1] });
    await p;
    // Should remain null.
    expect(atlas.neighborState).toBeNull();
  });

  it('uses card title as rowLabel when pinned card matches', async () => {
    const atlas = makeAtlas({
      pinnedCard: { preparedIdx: 5, row: 42, title: 'My Point' },
    });
    vi.mocked(requestNeighbors).mockResolvedValueOnce({ indices: [], distances: [] });
    await showNeighbors(atlas, 5, 10);
    expect(atlas.neighborState?.rowLabel).toBe('My Point');
  });

  it('uses card rowLabel as rowLabel when no title', async () => {
    const atlas = makeAtlas({
      pinnedCard: { preparedIdx: 5, row: 42, rowLabel: 'row-label' },
    });
    vi.mocked(requestNeighbors).mockResolvedValueOnce({ indices: [], distances: [] });
    await showNeighbors(atlas, 5, 10);
    expect(atlas.neighborState?.rowLabel).toBe('row-label');
  });

  it('falls back to string(row) when no title or rowLabel', async () => {
    const atlas = makeAtlas({
      pinnedCard: { preparedIdx: 5, row: 42 },
    });
    vi.mocked(requestNeighbors).mockResolvedValueOnce({ indices: [], distances: [] });
    await showNeighbors(atlas, 5, 10);
    expect(atlas.neighborState?.rowLabel).toBe('42');
  });

  it('falls back to string(prepIdx) when card is closed', async () => {
    const atlas = makeAtlas({ pinnedCard: null });
    vi.mocked(requestNeighbors).mockResolvedValueOnce({ indices: [], distances: [] });
    await showNeighbors(atlas, 7, 10);
    expect(atlas.neighborState?.rowLabel).toBe('7');
  });
});

describe('clearNeighbors', () => {
  it('nulls neighborState', () => {
    const atlas = makeAtlas();
    atlas.neighborState = {
      prepIdx: 1,
      k: 5,
      indices: [2],
      distances: [0.1],
      loading: false,
      rowLabel: '1',
    };
    clearNeighbors(atlas);
    expect(atlas.neighborState).toBeNull();
  });

  it('calls renderer.setNeighborIndices([]) to clear the highlight', () => {
    const atlas = makeAtlas();
    atlas.neighborState = {
      prepIdx: 1,
      k: 5,
      indices: [2],
      distances: [0.1],
      loading: false,
      rowLabel: '1',
    };
    clearNeighbors(atlas);
    expect(atlas.renderer!.setNeighborIndices).toHaveBeenCalledWith([]);
  });
});
