/**
 * "Points are images": a row cached while the option was off has no pixels. It must not be
 * served from the cache once the option is on, or that point (and the neighbours prefetched
 * with it) shows no image until it falls out of the cache.
 */
import { describe, expect, it } from 'vitest';
import { cachedRow } from '../src/webview/atlas/hover';
import type { Atlas } from '../src/webview/atlas.svelte';
import { type CachedRow, LruCache } from '../src/webview/hover/cache';

function fakeAtlas(images: boolean, pixelCols: number[] | null): Atlas {
  const rowCache = new LruCache<CachedRow>(10);
  return {
    rowCache,
    view: { images },
    imageColumns: pixelCols ? { indices: pixelCols } : null,
  } as unknown as Atlas;
}

describe('cachedRow with "Points are images"', () => {
  it('serves a row without pixels when images are off', () => {
    const a = fakeAtlas(false, [0, 1, 2, 3]);
    a.rowCache.set(5, { row: 5, values: [['label', '3']] });
    expect(cachedRow(a, 5)?.row).toBe(5);
  });

  it('refetches a row without pixels once images are on', () => {
    const a = fakeAtlas(true, [0, 1, 2, 3]);
    a.rowCache.set(5, { row: 5, values: [['label', '3']] });
    expect(cachedRow(a, 5)).toBeUndefined();
  });

  it('serves a row with pixels when images are on', () => {
    const a = fakeAtlas(true, [0, 1, 2, 3]);
    a.rowCache.set(5, { row: 5, values: [], image: [0, 1, 2, 3] });
    expect(cachedRow(a, 5)?.image).toHaveLength(4);
  });

  it('serves a row without pixels when the frame has no pixel columns', () => {
    const a = fakeAtlas(true, null);
    a.rowCache.set(5, { row: 5, values: [] });
    expect(cachedRow(a, 5)?.row).toBe(5);
  });
});
