import { describe, expect, it } from 'vitest';
import { getBlobTitle, getBlobLink, getBlobFields, findBlobMatches, hexToRgb } from '../src/webview/hover/blob';
import type { UnpackedBlob, TooltipColumn } from '../src/shared/viewerBlob';

/** Build a minimal UnpackedBlob stub with controlled text. */
function makeBlob(colTexts: string[][]): UnpackedBlob {
  // colTexts[colIdx][pointIdx]
  return {
    header: {
      v: 2,
      n: colTexts[0]?.length ?? 0,
      bg: '#1e1e1e',
      sections: { xy: [0, 0], rgba: [0, 0], codes: null, radii: null, textUtf8: null, textOffsets: null },
      tooltipCols: colTexts.map((_, i) => ({ name: `col${i}` }) as TooltipColumn),
      legend: null,
      labels: [],
      annotations: [],
      title: { title: '', subtitle: '', fontFamily: '', fontSize: 24, color: '', logoData: '', logoWidth: 48 },
      shapes: [],
      fontCss: [],
    },
    xy: new Float32Array(0),
    rgba: new Uint8Array(0),
    codes: null,
    radii: null,
    getText(col: number, i: number): string {
      return colTexts[col]?.[i] ?? '';
    },
  } as unknown as UnpackedBlob;
}

// ---- hexToRgb (re-exported from colormaps.ts) ----

describe('hexToRgb', () => {
  it('parses a 6-digit hex color', () => {
    expect(hexToRgb('#ff8000')).toEqual([255, 128, 0]);
  });

  it('parses black and white', () => {
    expect(hexToRgb('#000000')).toEqual([0, 0, 0]);
    expect(hexToRgb('#ffffff')).toEqual([255, 255, 255]);
  });

  it('handles 3-digit shorthand', () => {
    // #fff → #ffffff
    expect(hexToRgb('#fff')).toEqual([255, 255, 255]);
  });
});

// ---- getBlobTitle ----

describe('getBlobTitle', () => {
  const blob = makeBlob([['hello', 'world', '']]);

  it('returns the title for a valid index', () => {
    expect(getBlobTitle(0, blob, 0)).toBe('hello');
    expect(getBlobTitle(0, blob, 1)).toBe('world');
  });

  it('returns empty string for an empty value', () => {
    expect(getBlobTitle(0, blob, 2)).toBe('');
  });

  it('returns empty string when titleColIdx is -1', () => {
    expect(getBlobTitle(-1, blob, 0)).toBe('');
  });
});

// ---- getBlobLink ----

describe('getBlobLink', () => {
  const blob = makeBlob([
    ['col0a', 'col0b'],
    ['https://a.com', '', 'https://b.com'],
  ]);

  it('returns the link URL for a valid row', () => {
    expect(getBlobLink(1, blob, 0)).toBe('https://a.com');
    expect(getBlobLink(1, blob, 2)).toBe('https://b.com');
  });

  it('returns empty string for an empty value', () => {
    expect(getBlobLink(1, blob, 1)).toBe('');
  });

  it('returns empty string when linkColIdx is -1', () => {
    expect(getBlobLink(-1, blob, 0)).toBe('');
  });
});

// ---- getBlobFields ----

describe('getBlobFields', () => {
  const cols: TooltipColumn[] = [{ name: 'Title', isTitle: true }, { name: 'Score' }, { name: 'Link', isLink: true }];
  const blob = makeBlob([
    ['Alpha', 'Beta'],
    ['0.9', ''],
    ['https://x.com', 'https://y.com'],
  ]);

  it('returns all non-empty [name, value] pairs', () => {
    expect(getBlobFields(cols, blob, 0)).toEqual([
      ['Title', 'Alpha'],
      ['Score', '0.9'],
      ['Link', 'https://x.com'],
    ]);
  });

  it('omits empty values', () => {
    // Row 1: Score is empty
    const fields = getBlobFields(cols, blob, 1);
    expect(fields).toEqual([
      ['Title', 'Beta'],
      ['Link', 'https://y.com'],
    ]);
    expect(fields.some(([k]) => k === 'Score')).toBe(false);
  });
});

// ---- findBlobMatches ----

describe('findBlobMatches', () => {
  const titleCol: TooltipColumn = { name: 'Name', isTitle: true };
  const otherCol: TooltipColumn = { name: 'Tag' };
  const blob = makeBlob([
    ['Alpha Centauri', 'Beta Lyrae', 'Gamma Orionis', 'alpha duplicate'],
    ['star', 'binary', 'giant', 'dwarf'],
  ]);
  const nPoints = 4;

  it('searches only the title column when titleColIdx >= 0', () => {
    const result = findBlobMatches('alpha', 0, [titleCol, otherCol], blob, nPoints);
    // Matches rows 0 and 3 ("Alpha Centauri", "alpha duplicate"); not row 1 (Binary only in col1)
    expect(result.has(0)).toBe(true);
    expect(result.has(3)).toBe(true);
    expect(result.has(1)).toBe(false);
  });

  it('is case-insensitive', () => {
    const result = findBlobMatches('BETA', 0, [titleCol, otherCol], blob, nPoints);
    expect(result.has(1)).toBe(true);
  });

  it('searches all columns when titleColIdx is -1', () => {
    // "star" only appears in col1 (tag column)
    const result = findBlobMatches('star', -1, [titleCol, otherCol], blob, nPoints);
    expect(result.has(0)).toBe(true); // tag=star
  });

  it('returns empty set for a query with no matches', () => {
    const result = findBlobMatches('zzzz', 0, [titleCol, otherCol], blob, nPoints);
    expect(result.size).toBe(0);
  });

  it('fails (returns size 0) when given a deliberately non-matching query', () => {
    // Demonstrates the test fails when the function is broken:
    // If findBlobMatches returned all points, size would be 4, not 0.
    const result = findBlobMatches('xyzxyz', 0, [titleCol, otherCol], blob, nPoints);
    expect(result.size).toBe(0);
  });
});
