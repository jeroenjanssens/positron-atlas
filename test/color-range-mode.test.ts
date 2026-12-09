import { describe, expect, it } from 'vitest';

/**
 * colorRangeMode restore logic (extracted from colors.ts onColors).
 * When a numeric color column loads, we apply the user's saved mode:
 *   'full'    → [min, max]
 *   'robust'  → [q02, q98]  (default when mode is absent)
 */
function colorRangeFor(
  mode: 'robust' | 'full' | undefined,
  meta: { min?: number; max?: number; q02?: number; q98?: number },
): [number, number] {
  return mode === 'full' ? [meta.min ?? 0, meta.max ?? 1] : [meta.q02 ?? meta.min ?? 0, meta.q98 ?? meta.max ?? 1];
}

describe('colorRangeMode restore', () => {
  const meta = { min: 0, max: 10, q02: 0.5, q98: 9.5 };

  it('defaults to robust (q02/q98) when mode is undefined', () => {
    expect(colorRangeFor(undefined, meta)).toEqual([0.5, 9.5]);
  });

  it("'robust' mode gives [q02, q98]", () => {
    expect(colorRangeFor('robust', meta)).toEqual([0.5, 9.5]);
  });

  it("'full' mode gives [min, max]", () => {
    expect(colorRangeFor('full', meta)).toEqual([0, 10]);
  });

  it('falls back to min/max when percentiles are absent', () => {
    const noPercentiles = { min: 1, max: 5 };
    expect(colorRangeFor('robust', noPercentiles)).toEqual([1, 5]);
    expect(colorRangeFor('full', noPercentiles)).toEqual([1, 5]);
  });

  it('falls back to 0/1 when all bounds are absent', () => {
    expect(colorRangeFor('full', {})).toEqual([0, 1]);
    expect(colorRangeFor('robust', {})).toEqual([0, 1]);
  });
});
