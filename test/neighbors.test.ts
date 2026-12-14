/**
 * Tests for src/webview/atlas/neighbors.ts
 *
 * Covers:
 *  - requestNeighbors resolves with indices/distances on ok:true reply
 *  - requestNeighbors rejects on ok:false reply
 *  - requestNeighbors rejects on timeout
 *  - requestSortRows resolves on ok:true reply
 *  - requestSortRows rejects on ok:false reply
 *  - requestSortRows rejects on timeout
 *  - clearPendingNeighbors rejects all in-flight promises
 *  - Stale (unknown seq) messages are silently ignored
 *  - Short-circuit (atlas not ready) returns empty sentinel
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/webview/vscode', () => ({ vscode: { post: vi.fn() } }));

import { vscode } from '../src/webview/vscode';
import {
  NEIGHBORS_TIMEOUT_MS,
  clearPendingNeighbors,
  onNeighborsResult,
  onSortRowsResult,
  requestNeighbors,
  requestSortRows,
} from '../src/webview/atlas/neighbors';
import type { Atlas } from '../src/webview/atlas.svelte';

// Minimal atlas stub — only the fields neighbors.ts touches.
function makeAtlas(ready = true): Atlas {
  return {
    phase: ready ? 'ready' : 'idle',
    neighborsSeq: 0,
    sortRowsSeq: 0,
  } as unknown as Atlas;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(vscode.post).mockClear();
  // Reset any stale pending state from a previous test.
  clearPendingNeighbors();
});

afterEach(() => {
  vi.useRealTimers();
  clearPendingNeighbors();
});

// ---- requestNeighbors --------------------------------------------------------

describe('requestNeighbors', () => {
  it('resolves with indices and distances on ok:true reply', async () => {
    const atlas = makeAtlas();
    const p = requestNeighbors(atlas, 0, 5);
    const seq = atlas.neighborsSeq;

    onNeighborsResult(atlas, {
      type: 'neighborsResult',
      seq,
      ok: true,
      indices: [1, 2, 3],
      distances: [0.1, 0.2, 0.3],
    });

    const result = await p;
    expect(result).toEqual({ indices: [1, 2, 3], distances: [0.1, 0.2, 0.3] });
  });

  it('posts a neighbors message with the correct seq', () => {
    const atlas = makeAtlas();
    // Attach a no-op catch so the eventual rejection on cleanup is not unhandled.
    requestNeighbors(atlas, 7, 10).catch(() => undefined);
    expect(vscode.post).toHaveBeenCalledWith({ type: 'neighbors', seq: atlas.neighborsSeq, row: 7, k: 10 });
  });

  it('rejects on ok:false reply', async () => {
    const atlas = makeAtlas();
    const p = requestNeighbors(atlas, 0, 5);
    const seq = atlas.neighborsSeq;

    onNeighborsResult(atlas, { type: 'neighborsResult', seq, ok: false, error: 'kernel error' });

    await expect(p).rejects.toThrow('kernel error');
  });

  it('rejects after timeout', async () => {
    const atlas = makeAtlas();
    const p = requestNeighbors(atlas, 0, 5);

    vi.advanceTimersByTime(NEIGHBORS_TIMEOUT_MS + 1);

    await expect(p).rejects.toThrow(/timed out/);
  });

  it('resolves immediately with empty arrays when atlas is not ready', async () => {
    const atlas = makeAtlas(false);
    const result = await requestNeighbors(atlas, 0, 5);
    expect(result).toEqual({ indices: [], distances: [] });
    expect(vscode.post).not.toHaveBeenCalled();
  });

  it('ignores stale (unknown seq) reply', async () => {
    const atlas = makeAtlas();
    const p = requestNeighbors(atlas, 0, 5);
    const seq = atlas.neighborsSeq;

    // Reply with wrong seq — should be ignored.
    onNeighborsResult(atlas, { type: 'neighborsResult', seq: seq + 99, ok: true, indices: [], distances: [] });

    // Real reply.
    onNeighborsResult(atlas, { type: 'neighborsResult', seq, ok: true, indices: [0], distances: [0.0] });

    const result = await p;
    expect(result.indices).toEqual([0]);
  });
});

// ---- requestSortRows ---------------------------------------------------------

describe('requestSortRows', () => {
  it('resolves with file and total on ok:true reply', async () => {
    const atlas = makeAtlas();
    const p = requestSortRows(atlas, 'all', 2, false);
    const seq = atlas.sortRowsSeq;

    onSortRowsResult(atlas, {
      type: 'sortRowsResult',
      seq,
      ok: true,
      file: { uri: '/job/x/sorted_abc.u32', dtype: 'u32', shape: [42] },
      total: 42,
    });

    const result = await p;
    expect(result.total).toBe(42);
    expect(result.file.uri).toContain('sorted_abc.u32');
  });

  it('posts a sortRows message with the correct seq', () => {
    const atlas = makeAtlas();
    // Attach a no-op catch so the eventual rejection on cleanup is not unhandled.
    requestSortRows(atlas, 'all', 3, true).catch(() => undefined);
    expect(vscode.post).toHaveBeenCalledWith({
      type: 'sortRows',
      seq: atlas.sortRowsSeq,
      indicesFile: 'all',
      column: 3,
      descending: true,
    });
  });

  it('rejects on ok:false reply', async () => {
    const atlas = makeAtlas();
    const p = requestSortRows(atlas, 'all', 0);
    const seq = atlas.sortRowsSeq;

    onSortRowsResult(atlas, { type: 'sortRowsResult', seq, ok: false, error: 'sort failed' });

    await expect(p).rejects.toThrow('sort failed');
  });

  it('rejects after timeout', async () => {
    const atlas = makeAtlas();
    const p = requestSortRows(atlas, 'all', 0);

    vi.advanceTimersByTime(NEIGHBORS_TIMEOUT_MS + 1);

    await expect(p).rejects.toThrow(/timed out/);
  });

  it('resolves immediately with sentinel when atlas is not ready', async () => {
    const atlas = makeAtlas(false);
    const result = await requestSortRows(atlas, 'all', 0);
    expect(result.total).toBe(0);
    expect(vscode.post).not.toHaveBeenCalled();
  });
});

// ---- clearPendingNeighbors ---------------------------------------------------

describe('clearPendingNeighbors', () => {
  it('rejects all in-flight neighbors and sortRows promises', async () => {
    const atlas = makeAtlas();
    const p1 = requestNeighbors(atlas, 0, 5);
    const p2 = requestSortRows(atlas, 'all', 0);

    clearPendingNeighbors();

    await expect(p1).rejects.toThrow('Panel reloaded');
    await expect(p2).rejects.toThrow('Panel reloaded');
  });

  it('is idempotent when no pending requests exist', () => {
    expect(() => clearPendingNeighbors()).not.toThrow();
    expect(() => clearPendingNeighbors()).not.toThrow();
  });
});
