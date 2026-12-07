import { describe, expect, it } from 'vitest';
import { defaultPca } from '../src/webview/atlas/init';
import { placementSeconds, setRefinePlacement } from '../src/webview/atlas/projection.svelte';
import { standardizeApplied } from '../src/webview/logic';
import { estimateSeconds, refineSeconds } from '../src/shared/estimate';
import type { Atlas } from '../src/webview/atlas.svelte';

describe('defaultPca', () => {
  it('turns PCA on for wide data only', () => {
    const s = { pcaEnabled: false, pcaAutoColumns: 100 };
    expect(defaultPca(s, 784)).toBe(true);
    expect(defaultPca(s, 101)).toBe(true);
    expect(defaultPca(s, 100)).toBe(false);
    expect(defaultPca(s, 12)).toBe(false);
  });
  it('honors pcaEnabled and pcaAutoColumns = 0', () => {
    expect(defaultPca({ pcaEnabled: true, pcaAutoColumns: 100 }, 3)).toBe(true);
    expect(defaultPca({ pcaEnabled: false, pcaAutoColumns: 0 }, 784)).toBe(false);
  });
});

describe('standardizeApplied', () => {
  it('passes explicit choices through', () => {
    expect(standardizeApplied({ standardize: true }, { standardized: false })).toBe(true);
    expect(standardizeApplied({ standardize: false }, null)).toBe(false);
  });
  it("resolves 'auto' from the prepared result, standardizing before anything was prepared", () => {
    expect(standardizeApplied({ standardize: 'auto' }, { standardized: false })).toBe(false);
    expect(standardizeApplied({ standardize: 'auto' }, { standardized: true })).toBe(true);
    expect(standardizeApplied({ standardize: 'auto' }, null)).toBe(true);
    expect(standardizeApplied({ standardize: 'auto' }, {})).toBe(true);
  });
});

describe('refined placement', () => {
  const fake = (over: Partial<Atlas>) =>
    ({ estimate: { seconds: 2, rows: 1_000_000 }, refinePlacement: false, projection: 'done', ...over }) as Atlas;

  it('adds the refinement to the placement estimate', () => {
    expect(placementSeconds(fake({}))).toBe(2);
    expect(placementSeconds(fake({ refinePlacement: true }))).toBeCloseTo(2 + refineSeconds(1_000_000));
    expect(placementSeconds(fake({ estimate: null }))).toBe(Number.POSITIVE_INFINITY);
    expect(refineSeconds(57_000)).toBeGreaterThan(estimateSeconds({ flops: 0, rows: 57_000, backend: 'rust' }));
  });

  it('lets placed rows be placed again when the toggle changes', () => {
    const a = fake({});
    setRefinePlacement(a, true);
    expect(a.refinePlacement).toBe(true);
    expect(a.projection).toBe('stale');
    const b = fake({ projection: 'none' });
    setRefinePlacement(b, true);
    expect(b.projection).toBe('none');
  });
});
