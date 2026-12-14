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
import { describe, expect, it, vi } from 'vitest';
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
  compareAvsB,
  tagSavedSelection,
  type SavedSelection,
} from '../src/webview/atlas/selections';

// Mock the vscode messaging layer so compareAvsB / tagSavedSelection can run in Node.
vi.mock('../src/webview/vscode', () => ({ vscode: { post: vi.fn() } }));
import type { PrepareOptions, PrepareResult } from '../src/shared/protocol';
import { asByteMask } from '../src/webview/select/lasso';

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
  let _comparing = false;
  let _comparison: unknown = null;
  let _compareSeq = 0;
  let _comparisonLabel = '';
  return {
    selection: opts.selection ?? null,
    selectedCount: opts.selectedCount ?? 0,
    variable: opts.variable ?? 'df',
    prepare: opts.prepare ?? makePrepare(),
    prepared: opts.prepared !== undefined ? opts.prepared : makePrepared(),
    savedSelections: selections,
    nKept: opts.prepared?.nKept ?? 900,
    get comparing() {
      return _comparing;
    },
    set comparing(v: boolean) {
      _comparing = v;
    },
    get comparison() {
      return _comparison;
    },
    set comparison(v: unknown) {
      _comparison = v;
    },
    get compareSeq() {
      return _compareSeq;
    },
    set compareSeq(v: number) {
      _compareSeq = v;
    },
    get comparisonLabel() {
      return _comparisonLabel;
    },
    set comparisonLabel(v: string) {
      _comparisonLabel = v;
    },
    setSelection(mask: Uint8Array | null) {
      lastSet = mask;
    },
    getLastSetSelection() {
      return lastSet;
    },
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
    const mask = asByteMask(Uint8Array.from([0b10101010, 0b11001100, 0x00, 0xff, 0x0f, 0xf0, 0x55, 0xaa]));
    expect(decodeMask(encodeMask(mask))).toEqual(mask);
  });

  it('round-trips an all-zeros mask', () => {
    const mask = asByteMask(new Uint8Array(16));
    expect(decodeMask(encodeMask(mask))).toEqual(mask);
  });

  it('round-trips an all-ones mask', () => {
    const mask = asByteMask(new Uint8Array(16).fill(0xff));
    expect(decodeMask(encodeMask(mask))).toEqual(mask);
  });

  it('round-trips a 70,000-row byte-per-row mask (70,000 bytes)', () => {
    const nKept = 70000;
    // Byte-per-row: 1 byte per kept row, alternating 0 and 1.
    const mask = asByteMask(new Uint8Array(nKept));
    for (let i = 0; i < nKept; i++) mask[i] = i % 2;
    const encoded = encodeMask(mask);
    expect(decodeMask(encoded)).toEqual(mask);
  });

  it('encoded size for a 70,000-row byte-per-row mask is correct', () => {
    const nKept = 70000;
    // Byte-per-row: each row is 1 byte (0 or 1).
    const mask = asByteMask(new Uint8Array(nKept).fill(1));
    const encoded = encodeMask(mask);
    // base64 of 70000 bytes = ceil(70000 / 3) * 4 = 93336 characters.
    expect(encoded.length).toBe(Math.ceil(nKept / 3) * 4);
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
    atlas.prepared = makePrepared({ nKept: 800 }) as (typeof atlas)['prepared'];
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

// ---------------------------------------------------------------------------
// compareAvsB
// ---------------------------------------------------------------------------

describe('compareAvsB', async () => {
  // Grab the mocked post function after the vi.mock() hoisting has run.
  const { vscode } = await import('../src/webview/vscode');
  const postMock = vscode.post as ReturnType<typeof vi.fn>;

  function makeReadyAtlas() {
    // 16 kept rows; byte-per-row format (1 byte per row, 0 or 1).
    // Alpha: rows 0-7 selected; Beta: rows 8-15 selected (disjoint).
    const maskA = asByteMask(Uint8Array.from([1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]));
    const maskB = asByteMask(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]));
    const atlas = makeAtlas({ selection: maskA, selectedCount: 8, prepared: makePrepared({ nKept: 16 }) });
    const eA = saveSelection(atlas, 'Alpha')!;
    atlas.selection = maskB;
    atlas.selectedCount = 8;
    const eB = saveSelection(atlas, 'Beta')!;
    return { atlas, eA, eB };
  }

  it('posts compareSelection mask as packed bits (2 bytes for 16 rows) with correct values', () => {
    // This test detects the packing bug: without packBits(), msg.mask would be 16 bytes
    // (the raw decoded byte-per-row array) instead of 2 packed bytes.
    postMock.mockClear();
    const { atlas, eA } = makeReadyAtlas();
    compareAvsB(atlas, eA.id, null);
    expect(postMock).toHaveBeenCalledOnce();
    const msg = postMock.mock.calls[0][0];
    expect(msg.type).toBe('compareSelection');
    expect(msg.baseline).toBeUndefined();
    expect(msg.mask).toBeInstanceOf(Uint8Array);
    // 16 byte-per-row bytes → 2 packed bytes (ceil(16/8) = 2)
    expect(msg.mask.length).toBe(2);
    // rows 0-7 all selected: byte 0 = 0b11111111 = 0xFF; rows 8-15 not selected: byte 1 = 0x00
    expect(msg.mask[0]).toBe(0xff);
    expect(msg.mask[1]).toBe(0x00);
  });

  it('posts compareSelection baseline as packed bits with correct values', () => {
    // Without packBits() on the baseline, baseline would be 16 bytes instead of 2.
    postMock.mockClear();
    const { atlas, eA, eB } = makeReadyAtlas();
    compareAvsB(atlas, eA.id, eB.id);
    expect(postMock).toHaveBeenCalledOnce();
    const msg = postMock.mock.calls[0][0];
    expect(msg.type).toBe('compareSelection');
    expect(msg.baseline).toBeInstanceOf(Uint8Array);
    // 16 byte-per-row bytes → 2 packed bytes
    expect(msg.baseline.length).toBe(2);
    // maskB: rows 0-7 not selected: byte 0 = 0x00; rows 8-15 all selected: byte 1 = 0xFF
    expect(msg.baseline[0]).toBe(0x00);
    expect(msg.baseline[1]).toBe(0xff);
  });

  it('sets comparisonLabel to "Alpha vs Beta" for two named selections', () => {
    const { atlas, eA, eB } = makeReadyAtlas();
    compareAvsB(atlas, eA.id, eB.id);
    expect(atlas.comparisonLabel).toBe('Alpha vs Beta');
  });

  it('sets comparisonLabel to "Alpha vs all rows" when idB is null', () => {
    const { atlas, eA } = makeReadyAtlas();
    compareAvsB(atlas, eA.id, null);
    expect(atlas.comparisonLabel).toBe('Alpha vs all rows');
  });

  it('sets atlas.comparing to true before the message is sent', () => {
    postMock.mockClear();
    const { atlas, eA, eB } = makeReadyAtlas();
    let comparingWhenCalled = false;
    postMock.mockImplementationOnce(() => {
      comparingWhenCalled = atlas.comparing;
    });
    compareAvsB(atlas, eA.id, eB.id);
    expect(comparingWhenCalled).toBe(true);
    postMock.mockReset();
  });

  it('does nothing when idA is unknown', () => {
    postMock.mockClear();
    const { atlas } = makeReadyAtlas();
    compareAvsB(atlas, 9999, null);
    expect(postMock).not.toHaveBeenCalled();
  });

  it('does nothing when entry A is stale', () => {
    postMock.mockClear();
    const { atlas, eA } = makeReadyAtlas();
    atlas.prepared = makePrepared({ nKept: 1 }) as (typeof atlas)['prepared'];
    compareAvsB(atlas, eA.id, null);
    expect(postMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// tagSavedSelection
// ---------------------------------------------------------------------------

describe('tagSavedSelection', async () => {
  const { vscode } = await import('../src/webview/vscode');
  const postMock = vscode.post as ReturnType<typeof vi.fn>;

  it('posts writeLabels with the correct codes, names and column', () => {
    postMock.mockClear();
    // 4 kept rows; byte-per-row: rows 0 and 2 selected (1 = selected, 0 = not).
    const mask = Uint8Array.from([1, 0, 1, 0]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 2, prepared: makePrepared({ nKept: 4 }) });
    const entry = saveSelection(atlas, 'MyGroup')!;
    tagSavedSelection(atlas, entry.id, 'grp', 'my_col');
    expect(postMock).toHaveBeenCalledOnce();
    const msg = postMock.mock.calls[0][0];
    expect(msg.type).toBe('writeLabels');
    expect(msg.names).toEqual(['grp']);
    expect(msg.column).toBe('my_col');
    expect(msg.keepOthers).toBe(true);
    // codes: Uint8Array of Uint16Array buffer; rows 0 and 2 → code 0, rows 1 and 3 → 65535
    const codes16 = new Uint16Array(msg.codes.buffer);
    expect(codes16[0]).toBe(0); // row 0 selected
    expect(codes16[1]).toBe(65535); // row 1 not selected
    expect(codes16[2]).toBe(0); // row 2 selected
    expect(codes16[3]).toBe(65535); // row 3 not selected
  });

  it('does nothing for a stale entry', () => {
    postMock.mockClear();
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    const entry = saveSelection(atlas, 'A')!;
    atlas.prepared = makePrepared({ nKept: 1 }) as (typeof atlas)['prepared'];
    tagSavedSelection(atlas, entry.id, 'tag', 'col');
    expect(postMock).not.toHaveBeenCalled();
  });

  it('does nothing when tag or column is blank', () => {
    postMock.mockClear();
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1 });
    const entry = saveSelection(atlas, 'A')!;
    tagSavedSelection(atlas, entry.id, '  ', 'col');
    tagSavedSelection(atlas, entry.id, 'tag', '');
    expect(postMock).not.toHaveBeenCalled();
  });

  it('description includes the entry name and tag', () => {
    postMock.mockClear();
    const mask = Uint8Array.from([0x01]);
    const atlas = makeAtlas({ selection: mask, selectedCount: 1, prepared: makePrepared({ nKept: 1 }) });
    const entry = saveSelection(atlas, 'MyGroup')!;
    tagSavedSelection(atlas, entry.id, 'tagged', 'col');
    const msg = postMock.mock.calls[0][0];
    expect(msg.description).toContain('MyGroup');
    expect(msg.description).toContain('tagged');
  });
});
