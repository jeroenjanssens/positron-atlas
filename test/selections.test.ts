/**
 * Tests for src/webview/atlas/selections.ts
 *
 * Tests:
 *  - prepareSignature: same inputs → same string; changed field → different string
 *  - encodeMask / decodeMask: round-trip for small and large masks
 *  - encodeMask size: 70,000 kept rows → ≤ 12,000 base64 characters
 *  - isStale: fresh signature matches; changed nKept is stale
 *  - saveSelection: creates entry with correct fields; returns null with no selection
 *  - renameSelection: renames correctly; ignores unknown id
 *  - deleteSelection: removes the entry; leaves others intact
 *  - applySelection: stale entry returns false
 *  - seedIdCounter: advances the counter past existing ids
 */
import { describe, expect, it } from 'vitest';
import {
  prepareSignature,
  encodeMask,
  decodeMask,
  isStale,
  saveSelection,
  renameSelection,
  deleteSelection,
  applySelection,
  seedIdCounter,
  type SavedSelection,
} from '../src/webview/atlas/selections';
import type { PrepareOptions, PrepareResult } from '../src/shared/protocol';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePrepare(overrides: Partial<PrepareOptions> = {}): PrepareOptions {
  return {
    features: [0, 1, 2],
    samplePct: 1,
    standardize: 'auto',
    pca: true,
    pcaDims: 50,
    nanPolicy: 'drop',
    seed: 42,
    maxAnchors: 20000,
    anchorBudget: 20000,
    ...overrides,
  };
}

function makePrepared(overrides: Partial<PrepareResult> = {}): PrepareResult {
  return {
    nRows: 1000,
    nSampled: 1000,
    nKept: 900,
    nDropped: 100,
    dims: 50,
    inputDims: 3,
    nAnchors: 900,
    needsProjection: false,
    explainedVariance: null,
    featuresBytes: 0,
    ...overrides,
  };
}

/** Build a minimal atlas-like stub to test the pure functions. */
function makeAtlas(opts: {
  selection?: Uint8Array | null;
  selectedCount?: number;
  variable?: string;
  prepare?: PrepareOptions;
  prepared?: PrepareResult | null;
  savedSelections?: SavedSelection[];
  lastSetSelection?: Uint8Array | null;
}) {
  const selections: SavedSelection[] = opts.savedSelections ?? [];
  let lastSet: Uint8Array | null = null;
  return {
    selection: opts.selection ?? null,
    selectedCount: opts.selectedCount ?? 0,
    variable: opts.variable ?? 'df',
    prepare: opts.prepare ?? makePrepare(),
    prepared: opts.prepared !== undefined ? opts.prepared : makePrepared(),
    savedSelections: selections,
    nKept: opts.prepared?.nKept ?? 900,
    get comparing() { return false; },
    set comparing(_v: boolean) {},
    get comparison() { return null; },
    set comparison(_v: unknown) {},
    get compareSeq() { return 0; },
    set compareSeq(_v: number) {},
    setSelection(mask: Uint8Array | null) { lastSet = mask; },
    getLastSetSelection() { return lastSet; },
  } as unknown as import('../src/webview/atlas.svelte').Atlas & { getLastSetSelection(): Uint8Array | null };
}

// ---------------------------------------------------------------------------
// prepareSignature
// ---------------------------------------------------------------------------

describe('prepareSignature', () => {
  it('returns the same string for the same inputs', () => {
    const p = makePrepare();
    const r = makePrepared();
    expect(prepareSignature('df', p, r)).toBe(prepareSignature('df', p, r));
  });

  it('differs when variable changes', () => {
    const p = makePrepare();
    const r = makePrepared();
    expect(prepareSignature('df', p, r)).not.toBe(prepareSignature('other', p, r));
  });

  it('differs when nKept changes', () => {
    const p = makePrepare();
    expect(prepareSignature('df', p, makePrepared({ nKept: 900 }))).not.toBe(
      prepareSignature('df', p, makePrepared({ nKept: 800 })),
    );
  });

  it('differs when features change', () => {
    const r = makePrepared();
    expect(prepareSignature('df', makePrepare({ features: [0, 1] }), r)).not.toBe(
      prepareSignature('df', makePrepare({ features: [0, 2] }), r),
    );
  });

  it('differs when seed changes', () => {
    const r = makePrepared();
    expect(prepareSignature('df', makePrepare({ seed: 42 }), r)).not.toBe(
      prepareSignature('df', makePrepare({ seed: 99 }), r),
    );
  });

  it('is order-independent for features', () => {
    const r = makePrepared();
    expect(prepareSignature('df', makePrepare({ features: [2, 0, 1] }), r)).toBe(
      prepareSignature('df', makePrepare({ features: [0, 1, 2] }), r),
    );
  });
});

// ---------------------------------------------------------------------------
// encodeMask / decodeMask round-trip
// ---------------------------------------------------------------------------

describe('encodeMask / decodeMask', () => {
  it('round-trips a small mask (8 bytes)', () => {
    const mask = Uint8Array.from([0b10101010, 0b11001100, 0x00, 0xff, 0x0f, 0xf0, 0x55, 0xaa]);
    expect(decodeMask(encodeMask(mask))).toEqual(mask);
  });

  it('round-trips an all-zeros mask', () => {
    const mask = new Uint8Array(16);
    expect(decodeMask(encodeMask(mask))).toEqual(mask);
  });

  it('round-trips an all-ones mask', () => {
    const mask = new Uint8Array(16).fill(0xff);
    expect(decodeMask(encodeMask(mask))).toEqual(mask);
  });

  it('round-trips a 70,000-row mask (8,750 bytes)', () => {
    const nKept = 70000;
    const nBytes = Math.ceil(nKept / 8);
    const mask = new Uint8Array(nBytes);
    // Set every other byte to 0xaa (alternating bits).
    for (let i = 0; i < nBytes; i += 2) mask[i] = 0xaa;
    const encoded = encodeMask(mask);
    expect(decodeMask(encoded)).toEqual(mask);
  });

  it('encoded size for 70,000 selected rows is ≤ 12,000 characters', () => {
    const nKept = 70000;
    const nBytes = Math.ceil(nKept / 8);
    // Worst case: all bits set (fully selected) → all bytes 0xff.
    const mask = new Uint8Array(nBytes).fill(0xff);
    const encoded = encodeMask(mask);
    // base64 of 8750 bytes = ceil(8750 / 3) * 4 = 11668 characters.
    expect(encoded.length).toBeLessThanOrEqual(12000);
    expect(encoded.length).toBe(Math.ceil(nBytes / 3) * 4);
  });
});

// ---------------------------------------------------------------------------
// isStale
// ---------------------------------------------------------------------------

describe('isStale', () => {
  it('returns false when signature matches the current preparation', () => {
    const p = makePrepare();
    const r = makePrepared();
    const sig = prepareSignature('df', p, r);
    const atlas = makeAtlas({ prepare: p, prepared: r });
    const entry: SavedSelection = { id: 1, name: 'A', count: 10, encoded: 'abc', signature: sig };
    expect(isStale(entry, atlas)).toBe(false);
  });

  it('returns true when nKept differs', () => {
    const p = makePrepare();
    const rSaved = makePrepared({ nKept: 900 });
    const rCurrent = makePrepared({ nKept: 800 });
    const sig = prepareSignature('df', p, rSaved);
    const atlas = makeAtlas({ prepare: p, prepared: rCurrent });
    const entry: SavedSelection = { id: 1, name: 'A', count: 10, encoded: 'abc', signature: sig };
    expect(isStale(entry, atlas)).toBe(true);
  });

  it('returns true when prepared is null', () => {
    const atlas = makeAtlas({ prepared: null });
    const entry: SavedSelection = { id: 1, name: 'A', count: 10, encoded: 'abc', signature: 'any' };
    expect(isStale(entry, atlas)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// saveSelection
// ---------------------------------------------------------------------------

describe('saveSelection', () => {
  it('saves the current selection and returns the entry', () => {
    // Bit 0 and bit 2 set in byte 0: rows 0 and 2 selected.
    const mask = Uint8Array.from([0b00000101]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 2 });
    const entry = saveSelection(atlas, 'My group');
    expect(entry).not.toBeNull();
    expect(entry!.name).toBe('My group');
    expect(entry!.count).toBe(2);
    expect(atlas.savedSelections).toHaveLength(1);
    expect(atlas.savedSelections[0].id).toBe(entry!.id);
  });

  it('trims whitespace from the name', () => {
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    const entry = saveSelection(atlas, '  trimmed  ');
    expect(entry!.name).toBe('trimmed');
  });

  it('returns null when there is no active selection', () => {
    const atlas = makeAtlas({ selection: null });
    expect(saveSelection(atlas, 'nothing')).toBeNull();
  });

  it('returns null for a blank name', () => {
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask });
    expect(saveSelection(atlas, '   ')).toBeNull();
  });

  it('assigns unique ids to successive saves', () => {
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    const a = saveSelection(atlas, 'A')!;
    const b = saveSelection(atlas, 'B')!;
    expect(a.id).not.toBe(b.id);
  });
});

// ---------------------------------------------------------------------------
// renameSelection
// ---------------------------------------------------------------------------

describe('renameSelection', () => {
  it('renames an existing entry', () => {
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    const entry = saveSelection(atlas, 'Old name')!;
    const ok = renameSelection(atlas, entry.id, 'New name');
    expect(ok).toBe(true);
    expect(atlas.savedSelections[0].name).toBe('New name');
  });

  it('returns false for an unknown id', () => {
    const atlas = makeAtlas({});
    expect(renameSelection(atlas, 999, 'X')).toBe(false);
  });

  it('returns false for a blank name', () => {
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    const entry = saveSelection(atlas, 'A')!;
    expect(renameSelection(atlas, entry.id, '')).toBe(false);
    expect(atlas.savedSelections[0].name).toBe('A');
  });
});

// ---------------------------------------------------------------------------
// deleteSelection
// ---------------------------------------------------------------------------

describe('deleteSelection', () => {
  it('removes the entry with the given id', () => {
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    const a = saveSelection(atlas, 'A')!;
    saveSelection(atlas, 'B');
    deleteSelection(atlas, a.id);
    expect(atlas.savedSelections).toHaveLength(1);
    expect(atlas.savedSelections[0].name).toBe('B');
  });

  it('is a no-op for unknown ids', () => {
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    saveSelection(atlas, 'A');
    deleteSelection(atlas, 9999);
    expect(atlas.savedSelections).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// applySelection
// ---------------------------------------------------------------------------

describe('applySelection', () => {
  it('restores the selection mask for a fresh entry', () => {
    const mask = Uint8Array.from([0b00001111, 0b11110000]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 8 });
    const entry = saveSelection(atlas, 'kept')!;
    // Clear the selection, then re-apply.
    atlas.selection = null;
    const ok = applySelection(atlas, entry.id);
    expect(ok).toBe(true);
    // The restored mask should equal the original.
    expect(atlas.getLastSetSelection()).toEqual(mask);
  });

  it('returns false for a stale entry', () => {
    const p = makePrepare();
    const r = makePrepared({ nKept: 900 });
    const atlas = makeAtlas({ prepare: p, prepared: r, selection: Uint8Array.from([0x01]), selectedCount: 1 });
    const entry = saveSelection(atlas, 'stale')!;
    // Simulate a re-prepare that changes nKept.
    atlas.prepared = makePrepared({ nKept: 800 }) as typeof atlas['prepared'];
    expect(applySelection(atlas, entry.id)).toBe(false);
  });

  it('returns false for an unknown id', () => {
    const atlas = makeAtlas({});
    expect(applySelection(atlas, 9999)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// seedIdCounter
// ---------------------------------------------------------------------------

describe('seedIdCounter', () => {
  it('advances the id counter past the highest existing id', () => {
    const entries: SavedSelection[] = [
      { id: 10, name: 'A', count: 1, encoded: '', signature: '' },
      { id: 5, name: 'B', count: 1, encoded: '', signature: '' },
    ];
    seedIdCounter(entries);
    // After seeding, the next id from saveSelection must be > 10.
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1, savedSelections: [] });
    const entry = saveSelection(atlas, 'new')!;
    expect(entry.id).toBeGreaterThan(10);
  });
});
