/**
 * Tests for J1 search step-through (stepToNextMatch) and J2 label-search
 * filter (applyLabelSearchFilter).
 *
 * Every assertion is designed to fail without the respective change.
 */

import { describe, expect, it } from 'vitest';
import { searchSummary } from '../src/webview/atlas/search';
import { applyLabelSearchFilter } from '../src/webview/atlas/labels';
import type { MapLabel } from '../src/webview/render/renderer';
import type { Atlas } from '../src/webview/atlas.svelte';

// ---------------------------------------------------------------------------
// Minimal atlas stub
// ---------------------------------------------------------------------------

function makeAtlas(overrides: Record<string, unknown> = {}): Atlas {
  return {
    searchQuery: '',
    searchMatchCount: 0,
    searchPending: false,
    searchCurrentIndex: -1,
    searchFilterLabels: false,
    searchMask: null,
    searchMatchIndices: null,
    phase: 'ready',
    ...overrides,
  } as unknown as Atlas;
}

// ---------------------------------------------------------------------------
// searchSummary (J3 export)
// ---------------------------------------------------------------------------

describe('searchSummary', () => {
  it('returns empty query and 0 count when no search is active', () => {
    const atlas = makeAtlas();
    const s = searchSummary(atlas);
    expect(s.query).toBe('');
    expect(s.matches).toBe(0);
    expect(s.current).toBe(0);
  });

  it('returns current as 0 when not stepped into results', () => {
    const atlas = makeAtlas({ searchQuery: 'foo', searchMatchCount: 5, searchCurrentIndex: -1 });
    const s = searchSummary(atlas);
    expect(s.query).toBe('foo');
    expect(s.matches).toBe(5);
    expect(s.current).toBe(0); // 0 means "not yet stepped"
  });

  it('returns 1-based current when stepped into results', () => {
    const atlas = makeAtlas({ searchQuery: 'bar', searchMatchCount: 10, searchCurrentIndex: 2 });
    const s = searchSummary(atlas);
    expect(s.current).toBe(3); // 0-based index 2 → 1-based 3
    expect(s.matches).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// applyLabelSearchFilter (J2)
// ---------------------------------------------------------------------------

function label(text: string, key?: string): MapLabel {
  return {
    text,
    position: [0, 0],
    size: 12,
    color: [255, 255, 255, 255],
    priority: 1,
    key,
  };
}

describe('applyLabelSearchFilter', () => {
  const names = ['Cat', 'Dog', 'Bird'];
  // codes: 3 points — first belongs to group 0 (Cat), second to group 1 (Dog), third to group 2 (Bird)
  const codes = new Uint16Array([0, 1, 2]);
  const labels: MapLabel[] = [label('Cat', 'Cat'), label('Dog', 'Dog'), label('Bird', 'Bird')];

  it('returns all labels unchanged when searchFilterLabels is false', () => {
    const atlas = makeAtlas({ searchFilterLabels: false, searchMask: new Uint8Array([1, 0, 0]) });
    const result = applyLabelSearchFilter(atlas, labels, codes, 3, names);
    expect(result).toBe(labels); // same reference when filter is off
  });

  it('returns all labels unchanged when searchMask is null', () => {
    const atlas = makeAtlas({ searchFilterLabels: true, searchMask: null });
    const result = applyLabelSearchFilter(atlas, labels, codes, 3, names);
    expect(result).toBe(labels);
  });

  it('filters to only the group that has a match', () => {
    // Only point 0 (group 0 = Cat) matches
    const mask = new Uint8Array([1, 0, 0]);
    const atlas = makeAtlas({ searchFilterLabels: true, searchMask: mask });
    const result = applyLabelSearchFilter(atlas, labels, codes, 3, names);
    expect(result.length).toBe(1);
    expect(result[0].text).toBe('Cat');
  });

  it('keeps labels for all groups that have at least one match', () => {
    // Points 0 and 2 match → Cat and Bird visible
    const mask = new Uint8Array([1, 0, 1]);
    const atlas = makeAtlas({ searchFilterLabels: true, searchMask: mask });
    const result = applyLabelSearchFilter(atlas, labels, codes, 3, names);
    expect(result.length).toBe(2);
    const texts = result.map((l) => l.text).sort();
    expect(texts).toEqual(['Bird', 'Cat']);
  });

  it('returns empty array when no points match', () => {
    const mask = new Uint8Array([0, 0, 0]);
    const atlas = makeAtlas({ searchFilterLabels: true, searchMask: mask });
    const result = applyLabelSearchFilter(atlas, labels, codes, 3, names);
    expect(result.length).toBe(0);
  });

  it('keeps labels without a key (defensive)', () => {
    const labelsWithUnkeyed: MapLabel[] = [label('Cat', 'Cat'), label('?', undefined)];
    const mask = new Uint8Array([1, 0]);
    const atlas = makeAtlas({ searchFilterLabels: true, searchMask: mask });
    const result = applyLabelSearchFilter(atlas, labelsWithUnkeyed, codes, 2, names);
    // 'Cat' kept because group 0 matches; unkeyed label kept by default
    expect(result.some((l) => l.text === 'Cat')).toBe(true);
    expect(result.some((l) => l.text === '?')).toBe(true);
  });

  it('handles region labels (key = "GroupName #2")', () => {
    const regionLabels: MapLabel[] = [
      label('Cat', 'Cat'),
      label('Cat', 'Cat #2'), // second region for Cat
      label('Dog', 'Dog'),
    ];
    const mask = new Uint8Array([1, 0, 0]); // only Cat group matches
    const atlas = makeAtlas({ searchFilterLabels: true, searchMask: mask });
    const result = applyLabelSearchFilter(atlas, regionLabels, codes, 3, names);
    // Both Cat regions kept; Dog hidden
    expect(result.length).toBe(2);
    expect(result.every((l) => l.text === 'Cat')).toBe(true);
  });

  it('anchor mode: maps mask through anchorPos when nAnchors < nKept', () => {
    // 5 prepared rows (nKept=5), 3 anchors.
    // anchorPos maps: anchor 0 → prepRow 2 (Cat), anchor 1 → prepRow 4 (Dog), anchor 2 → prepRow 1 (Bird).
    // mask (prepared-row order, length 5): rows 2 and 4 match → Cat and Dog should be visible.
    // codes is anchor-indexed: [Cat=0, Dog=1, Bird=2].
    const anchorCodes = new Uint16Array([0, 1, 2]);
    const anchorPos = new Uint32Array([2, 4, 1]);
    const mask = new Uint8Array([0, 0, 1, 0, 1]); // prepared rows 2 and 4 match
    const atlas = makeAtlas({ searchFilterLabels: true, searchMask: mask });

    // With anchorPos mapping: Cat (anchor 0 → row 2 → match) and Dog (anchor 1 → row 4 → match).
    const result = applyLabelSearchFilter(atlas, labels, anchorCodes, 3, names, anchorPos);
    expect(result.length).toBe(2);
    const texts = result.map((l) => l.text).sort();
    expect(texts).toEqual(['Cat', 'Dog']);

    // Without anchorPos mapping (the bug): mask[0]=0 (Cat no match), mask[1]=0 (Dog no match),
    // mask[2]=1 (Bird match) → wrong result proves the fix is needed.
    const bugResult = applyLabelSearchFilter(
      makeAtlas({ searchFilterLabels: true, searchMask: mask }),
      labels,
      anchorCodes,
      3,
      names,
    );
    expect(bugResult.length).toBe(1);
    expect(bugResult[0].text).toBe('Bird'); // wrong: Bird has no match, Cat/Dog do
  });
});
