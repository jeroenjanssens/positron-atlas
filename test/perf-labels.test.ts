/**
 * P1: Verify that cachedPlace avoids re-running placeGroupLabels when inputs
 * are reference-identical, and re-runs when any input changes.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { cachedPlace, invalidateLabelCache } from '../src/webview/atlas/labels';

/** Count how many 'atlas-placeGroupLabels' measures exist in the performance timeline. */
function measureCount(): number {
  return performance.getEntriesByName('atlas-placeGroupLabels', 'measure').length;
}

/** Clear performance entries so counts start fresh. */
function clearMarks(): void {
  performance.clearMarks('atlas-placeGroupLabels-start');
  performance.clearMarks('atlas-placeGroupLabels-end');
  performance.clearMeasures('atlas-placeGroupLabels');
}

function makeBlob(n: number): { xy: Float32Array; codes: Uint16Array; names: string[] } {
  const xy = new Float32Array(n * 2);
  const codes = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    xy[2 * i] = (i % 100) * 0.1;
    xy[2 * i + 1] = Math.floor(i / 100) * 0.1;
    codes[i] = i % 3;
  }
  return { xy, codes, names: ['a', 'b', 'c'] };
}

const OPTS = {};

beforeEach(() => {
  invalidateLabelCache();
  clearMarks();
});

describe('cachedPlace', () => {
  it('calls placeGroupLabels on the first call', () => {
    const { xy, codes, names } = makeBlob(300);
    const before = measureCount();
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    expect(measureCount()).toBe(before + 1);
  });

  it('does NOT call placeGroupLabels again when inputs are reference-identical', () => {
    const { xy, codes, names } = makeBlob(300);
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    const afterFirst = measureCount();

    // Second call with exact same references — must be a cache hit.
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    expect(measureCount()).toBe(afterFirst);
  });

  it('calls placeGroupLabels again when xy reference changes', () => {
    const { xy, codes, names } = makeBlob(300);
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    const afterFirst = measureCount();

    // New Float32Array with same content but different identity.
    const xy2 = xy.slice();
    cachedPlace(xy2, codes, 300, names, OPTS, 2, false);
    expect(measureCount()).toBe(afterFirst + 1);
  });

  it('calls placeGroupLabels again when codes reference changes', () => {
    const { xy, codes, names } = makeBlob(300);
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    const afterFirst = measureCount();

    const codes2 = codes.slice();
    cachedPlace(xy, codes2, 300, names, OPTS, 2, false);
    expect(measureCount()).toBe(afterFirst + 1);
  });

  it('calls placeGroupLabels again when names reference changes', () => {
    const { xy, codes, names } = makeBlob(300);
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    const afterFirst = measureCount();

    const names2 = [...names];
    cachedPlace(xy, codes, 300, names2, OPTS, 2, false);
    expect(measureCount()).toBe(afterFirst + 1);
  });

  it('maintains separate caches for main (isFine=false) and fine (isFine=true)', () => {
    const { xy, codes, names } = makeBlob(300);
    cachedPlace(xy, codes, 300, names, OPTS, 2, false); // main
    const afterMain = measureCount();
    cachedPlace(xy, codes, 300, names, OPTS, 2, true);  // fine — different cache slot
    expect(measureCount()).toBe(afterMain + 1);

    // Repeated calls to each slot are still cached.
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    cachedPlace(xy, codes, 300, names, OPTS, 2, true);
    expect(measureCount()).toBe(afterMain + 1);
  });

  it('returns the same GroupLabel array reference on a cache hit', () => {
    const { xy, codes, names } = makeBlob(300);
    const r1 = cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    const r2 = cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    expect(r1).toBe(r2);
  });

  it('invalidateLabelCache forces a rescan on the next call', () => {
    const { xy, codes, names } = makeBlob(300);
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    const afterFirst = measureCount();

    invalidateLabelCache();
    // Same references — but cache was invalidated, so a new scan is expected.
    cachedPlace(xy, codes, 300, names, OPTS, 2, false);
    expect(measureCount()).toBe(afterFirst + 1);
  });
});
