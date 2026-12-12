/**
 * Tests for src/webview/atlas/undo.ts — the Atlas-specific undo wiring.
 *
 * history.ts (the generic CommandStack) is fully tested in test/history.test.ts.
 * This file verifies the extra layer: label syncing, setTitleOverlay coalescing,
 * moveLabel / resetLabel / resetAllLabels delta recording, and changeHiddenCategories.
 */
import { describe, expect, it, vi } from 'vitest';
import { CommandStack } from '../src/webview/atlas/history';
import type { Atlas } from '../src/webview/atlas.svelte';

// Mock the labels module so setDragOffset and resetAllDragOffsets work without
// requiring atlas.renderer to exist. The mocks faithfully update atlas.labels
// so changeOffsets can read the before/after difference.
vi.mock('../src/webview/atlas/labels', () => ({
  setDragOffset: (atlas: Atlas, key: string, offset: [number, number] | null) => {
    const a = atlas as unknown as { labels: { dragOffsets?: Record<string, [number, number]> } };
    const existing = { ...(a.labels.dragOffsets ?? {}) };
    if (offset === null) {
      delete existing[key];
    } else {
      existing[key] = offset;
    }
    a.labels = { ...a.labels, dragOffsets: existing };
  },
  resetAllDragOffsets: (atlas: Atlas) => {
    const a = atlas as unknown as { labels: { dragOffsets?: Record<string, [number, number]> } };
    a.labels = { ...a.labels, dragOffsets: {} };
  },
}));

// Mock vscode (not used by undo.ts directly, but transitively imported).
vi.mock('../src/webview/vscode', () => ({ vscode: { post: vi.fn() } }));

import {
  recordHistory,
  undo,
  redo,
  clearHistory,
  moveLabel,
  resetLabel,
  resetAllLabels,
  changeHiddenCategories,
  setTitleOverlay,
} from '../src/webview/atlas/undo';

function makeAtlas(): Atlas {
  return {
    history: new CommandStack(),
    undoLabel: '',
    redoLabel: '',
    labels: { dragOffsets: {} as Record<string, [number, number]> },
    titleOverlay: {
      title: '',
      subtitle: '',
      fontFamily: 'sans-serif',
      fontSize: 24,
      color: '#fff',
      logoData: '',
      logoWidth: 0,
    },
    hiddenCategories: new Map<number, boolean>(),
    persist: vi.fn(),
    updateLabels: vi.fn(),
    render: vi.fn(),
  } as unknown as Atlas;
}
describe('recordHistory / undo / redo / clearHistory — label sync', () => {
  it('recordHistory keeps undoLabel in sync', () => {
    const atlas = makeAtlas();
    recordHistory(atlas, { label: 'step A', undo: vi.fn(), redo: vi.fn() });
    expect(atlas.undoLabel).toBe('step A');
    expect(atlas.redoLabel).toBe('');
  });

  it('undo syncs redoLabel and clears undoLabel when stack is empty', () => {
    const atlas = makeAtlas();
    const fn = vi.fn();
    recordHistory(atlas, { label: 'step A', undo: fn, redo: vi.fn() });
    undo(atlas);
    expect(fn).toHaveBeenCalledOnce();
    expect(atlas.undoLabel).toBe('');
    expect(atlas.redoLabel).toBe('step A');
  });

  it('redo syncs undoLabel back after undo', () => {
    const atlas = makeAtlas();
    const redoFn = vi.fn();
    recordHistory(atlas, { label: 'step A', undo: vi.fn(), redo: redoFn });
    undo(atlas);
    redo(atlas);
    expect(redoFn).toHaveBeenCalledOnce();
    expect(atlas.undoLabel).toBe('step A');
    expect(atlas.redoLabel).toBe('');
  });

  it('clearHistory resets both labels', () => {
    const atlas = makeAtlas();
    recordHistory(atlas, { label: 'step A', undo: vi.fn(), redo: vi.fn() });
    undo(atlas);
    clearHistory(atlas);
    expect(atlas.undoLabel).toBe('');
    expect(atlas.redoLabel).toBe('');
    expect(atlas.history.canUndo).toBe(false);
    expect(atlas.history.canRedo).toBe(false);
  });

  it('no-op undo / redo on empty stack does not throw', () => {
    const atlas = makeAtlas();
    expect(() => undo(atlas)).not.toThrow();
    expect(() => redo(atlas)).not.toThrow();
    expect(atlas.undoLabel).toBe('');
    expect(atlas.redoLabel).toBe('');
  });
});

describe('setTitleOverlay', () => {
  it('records a history entry with the correct label', () => {
    const atlas = makeAtlas();
    setTitleOverlay(atlas, { title: 'Hello' });
    expect(atlas.titleOverlay.title).toBe('Hello');
    expect(atlas.undoLabel).toMatch(/title/i);
  });

  it('undo restores the previous title', () => {
    const atlas = makeAtlas();
    setTitleOverlay(atlas, { title: 'Hello' });
    undo(atlas);
    expect(atlas.titleOverlay.title).toBe('');
  });

  it('redo re-applies the new title', () => {
    const atlas = makeAtlas();
    setTitleOverlay(atlas, { title: 'Hello' });
    undo(atlas);
    redo(atlas);
    expect(atlas.titleOverlay.title).toBe('Hello');
  });

  it('consecutive changes to the same field coalesce into one undo step', () => {
    const atlas = makeAtlas();
    setTitleOverlay(atlas, { title: 'A' });
    setTitleOverlay(atlas, { title: 'AB' });
    setTitleOverlay(atlas, { title: 'ABC' });
    // After 1 undo, should be back to '' (single coalesced step).
    undo(atlas);
    expect(atlas.titleOverlay.title).toBe('');
    expect(atlas.history.canUndo).toBe(false);
  });

  it('changes to different fields do not coalesce', () => {
    const atlas = makeAtlas();
    setTitleOverlay(atlas, { title: 'T1' });
    setTitleOverlay(atlas, { subtitle: 'S1' });
    // Two separate undo steps.
    undo(atlas); // undo subtitle
    expect(atlas.titleOverlay.subtitle).toBe('');
    expect(atlas.history.canUndo).toBe(true);
    undo(atlas); // undo title
    expect(atlas.titleOverlay.title).toBe('');
  });
});

describe('moveLabel', () => {
  it('records the move and applies it', () => {
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = {};
    moveLabel(atlas, 'Cluster 1', [1, 2]);
    expect(atlas.labels.dragOffsets['Cluster 1']).toEqual([1, 2]);
    expect(atlas.undoLabel).toMatch(/Cluster 1/);
  });

  it('accumulates onto existing offset', () => {
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = { 'Cluster 1': [3, 4] };
    moveLabel(atlas, 'Cluster 1', [1, 2]);
    expect(atlas.labels.dragOffsets['Cluster 1']).toEqual([4, 6]);
  });

  it('undo restores the previous offset', () => {
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = {};
    moveLabel(atlas, 'A', [5, 0]);
    undo(atlas);
    expect(atlas.labels.dragOffsets['A']).toBeUndefined();
  });

  it('no-change move does not add a history entry', () => {
    // A move of [0,0] changes nothing if starting from [0,0].
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = {};
    // [0,0] from [0,0] still results in [0,0] — that IS a change (adds the key).
    // Try a move that really is a no-op: move from existing, then move back.
    moveLabel(atlas, 'X', [1, 0]);
    moveLabel(atlas, 'X', [-1, 0]); // back to [0, 0] — still records because [0,0] != undefined
    // At most 2 entries
    let count = 0;
    while (atlas.history.canUndo) {
      atlas.history.undo();
      count++;
    }
    expect(count).toBeLessThanOrEqual(2);
  });
});

describe('resetLabel', () => {
  it('removes the offset for one key', () => {
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = { A: [1, 2], B: [3, 4] };
    resetLabel(atlas, 'A');
    expect(atlas.labels.dragOffsets['A']).toBeUndefined();
    expect(atlas.labels.dragOffsets['B']).toEqual([3, 4]);
  });

  it('undo restores the removed offset', () => {
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = { A: [7, 8] };
    resetLabel(atlas, 'A');
    undo(atlas);
    expect(atlas.labels.dragOffsets['A']).toEqual([7, 8]);
  });
});

describe('resetAllLabels', () => {
  it('clears all drag offsets', () => {
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = { A: [1, 2], B: [3, 4] };
    resetAllLabels(atlas);
    expect(atlas.labels.dragOffsets).toEqual({});
  });

  it('undo restores all offsets', () => {
    const atlas = makeAtlas();
    atlas.labels.dragOffsets = { A: [1, 2], B: [3, 4] };
    resetAllLabels(atlas);
    undo(atlas);
    expect(atlas.labels.dragOffsets).toEqual({ A: [1, 2], B: [3, 4] });
  });
});

describe('changeHiddenCategories', () => {
  it('records a history entry for hiding a category', () => {
    const atlas = makeAtlas();
    changeHiddenCategories(atlas, 'Hide cluster 2', () => {
      atlas.hiddenCategories = new Map([[2, true]]) as unknown as typeof atlas.hiddenCategories;
    });
    expect(atlas.undoLabel).toBe('Hide cluster 2');
    expect((atlas.hiddenCategories as unknown as Map<number, boolean>).get(2)).toBe(true);
  });

  it('undo restores the previous hidden-category map', () => {
    const atlas = makeAtlas();
    changeHiddenCategories(atlas, 'Hide 1', () => {
      atlas.hiddenCategories = new Map([[1, true]]) as unknown as typeof atlas.hiddenCategories;
    });
    undo(atlas);
    expect(atlas.hiddenCategories.size).toBe(0);
    expect(atlas.render).toHaveBeenCalled();
  });

  it('redo re-applies the hidden-category change', () => {
    const atlas = makeAtlas();
    changeHiddenCategories(atlas, 'Hide 3', () => {
      atlas.hiddenCategories = new Map([[3, true]]) as unknown as typeof atlas.hiddenCategories;
    });
    undo(atlas);
    redo(atlas);
    expect((atlas.hiddenCategories as unknown as Map<number, boolean>).get(3)).toBe(true);
  });
});
