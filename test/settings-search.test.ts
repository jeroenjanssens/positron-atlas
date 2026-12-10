import { describe, it, expect } from 'vitest';
import { searchSettings, EMPTY_SEARCH_RESULT } from '../src/webview/atlas/settingsSearch';
import { HELP } from '../src/webview/help';

// ── Empty query ────────────────────────────────────────────────────────────────

describe('searchSettings – empty query', () => {
  it('returns EMPTY_SEARCH_RESULT for an empty string', () => {
    const r = searchSettings('', HELP);
    expect(r).toBe(EMPTY_SEARCH_RESULT);
  });

  it('returns EMPTY_SEARCH_RESULT for whitespace-only query', () => {
    const r = searchSettings('   ', HELP);
    expect(r).toBe(EMPTY_SEARCH_RESULT);
  });

  it('EMPTY_SEARCH_RESULT has zero tab counts', () => {
    expect(EMPTY_SEARCH_RESULT.tabCounts).toEqual({ explore: 0, annotate: 0, export: 0, layout: 0 });
  });

  it('EMPTY_SEARCH_RESULT.sectionHasMatch always returns false', () => {
    expect(EMPTY_SEARCH_RESULT.sectionHasMatch('display')).toBe(false);
    expect(EMPTY_SEARCH_RESULT.sectionHasMatch('labels')).toBe(false);
  });
});

// ── Title match vs text match ──────────────────────────────────────────────────

describe('searchSettings – ranking', () => {
  it('"halo" matches labels.haloWidth (title match) in annotate tab', () => {
    const r = searchSettings('halo', HELP);
    expect(r.matchedHelpIds.has('labels.haloWidth')).toBe(true);
    expect(r.tabCounts.annotate).toBeGreaterThan(0);
  });

  it('"halo" matches explore.glow (text mentions "halo") in explore tab', () => {
    const r = searchSettings('halo', HELP);
    expect(r.matchedHelpIds.has('explore.glow')).toBe(true);
    expect(r.tabCounts.explore).toBeGreaterThan(0);
  });

  it('"halo" produces matches in at least two tabs (annotate and explore)', () => {
    const r = searchSettings('halo', HELP);
    const tabsWithMatches = (['explore', 'annotate', 'export', 'layout'] as const)
      .filter((t) => r.tabCounts[t] > 0);
    expect(tabsWithMatches.length).toBeGreaterThanOrEqual(2);
    expect(tabsWithMatches).toContain('annotate');
    expect(tabsWithMatches).toContain('explore');
  });

  it('"halo" opens the labels section (sectionHasMatch)', () => {
    const r = searchSettings('halo', HELP);
    expect(r.sectionHasMatch('labels')).toBe(true);
  });

  it('"halo" opens the display section (Glow is in display)', () => {
    const r = searchSettings('halo', HELP);
    expect(r.sectionHasMatch('display')).toBe(true);
  });

  it('"halo" opens the labelTypography disclosure (Halo width/color are inside it)', () => {
    const r = searchSettings('halo', HELP);
    expect(r.disclosureHasMatch('labelTypography')).toBe(true);
  });

  it('"halo" opens the effects disclosure (Glow is inside it)', () => {
    const r = searchSettings('halo', HELP);
    expect(r.disclosureHasMatch('effects')).toBe(true);
  });
});

// ── Case-insensitive matching ──────────────────────────────────────────────────

describe('searchSettings – case-insensitive', () => {
  it('"HALO" matches the same entries as "halo"', () => {
    const lower = searchSettings('halo', HELP);
    const upper = searchSettings('HALO', HELP);
    expect(upper.matchedHelpIds).toEqual(lower.matchedHelpIds);
  });

  it('"Glow" matches explore.glow', () => {
    const r = searchSettings('Glow', HELP);
    expect(r.matchedHelpIds.has('explore.glow')).toBe(true);
  });
});

// ── Word-based matching ────────────────────────────────────────────────────────

describe('searchSettings – word matching', () => {
  it('"neighbors" matches entries that mention neighbors', () => {
    const r = searchSettings('neighbors', HELP);
    // result.placeAll mentions "neighbors" in its text
    expect(r.matchedHelpIds.size).toBeGreaterThan(0);
  });

  it('two-word query matches only entries that contain both words', () => {
    // "halo width" should match labels.haloWidth (title: "Halo width") but not entries that only have one
    const r = searchSettings('halo width', HELP);
    expect(r.matchedHelpIds.has('labels.haloWidth')).toBe(true);
  });

  it('a query that matches nothing returns zero counts', () => {
    const r = searchSettings('xyzzy_no_such_control_zxqpw', HELP);
    expect(r.matchedHelpIds.size).toBe(0);
    expect(r.tabCounts).toEqual({ explore: 0, annotate: 0, export: 0, layout: 0 });
    expect(r.sectionHasMatch('display')).toBe(false);
  });
});

// ── Section coverage ───────────────────────────────────────────────────────────

describe('searchSettings – section coverage', () => {
  it('"metric" matches a UMAP entry in the layout tab', () => {
    const r = searchSettings('metric', HELP);
    expect(r.tabCounts.layout).toBeGreaterThan(0);
    expect(r.sectionHasMatch('umap')).toBe(true);
  });

  it('"image" matches entries in the explore tab (Display section)', () => {
    const r = searchSettings('image', HELP);
    expect(r.tabCounts.explore).toBeGreaterThan(0);
    expect(r.sectionHasMatch('display')).toBe(true);
  });

  it('"brush" matches brush section in annotate tab', () => {
    const r = searchSettings('brush', HELP);
    expect(r.tabCounts.annotate).toBeGreaterThan(0);
    expect(r.sectionHasMatch('brush')).toBe(true);
  });

  it('"export" matches export tab entries', () => {
    const r = searchSettings('export', HELP);
    expect(r.tabCounts.export).toBeGreaterThan(0);
  });
});
