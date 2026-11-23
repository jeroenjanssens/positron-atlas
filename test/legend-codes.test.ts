import { describe, expect, it } from 'vitest';
import { legendCodes } from '../src/webview/atlas/colors';

describe('legendCodes', () => {
  it('lists each category, then other (k) and missing (k + 1) when present', () => {
    expect(legendCodes({ categories: ['a', 'b'], otherCount: 5, nullCount: 2 })).toEqual([0, 1, 2, 3]);
    expect(legendCodes({ categories: ['a', 'b'], otherCount: 0, nullCount: 2 })).toEqual([0, 1, 3]);
    expect(legendCodes({ categories: ['a', 'b'] })).toEqual([0, 1]);
  });
});
