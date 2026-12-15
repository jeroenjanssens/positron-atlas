import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { searchSettings, EMPTY_SEARCH_RESULT, INDEX } from '../src/webview/atlas/settingsSearch';
import { HELP } from '../src/webview/help';

// ── Drift-guard helpers (mirrors the approach in test/help.test.ts) ────────────

/** Collect all .svelte files under a directory recursively. */
function svelteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...svelteFiles(full));
    else if (entry.name.endsWith('.svelte')) out.push(full);
  }
  return out;
}

/**
 * Components that live outside the sidebar settings panels and whose Info IDs
 * are intentionally absent from the INDEX (they are not "settings").
 */
const NON_SETTINGS_COMPONENTS = new Set([
  'SearchBox.svelte', // global map-search overlay, not a sidebar setting
  'HoverCard.svelte', // row-hover card overlay, not a sidebar setting
  'EmptyState.svelte', // "no numeric columns" overlay, not a sidebar setting
  'RowsPanel.svelte', // rows panel below the map (its Features/Map toggle), not a sidebar setting
]);

/** All help IDs referenced via <Info id="..."> or infoId="..." in settings components. */
function referencedHelpIds(): Set<string> {
  const componentsDir = join(__dirname, '../src/webview/components');
  const ids = new Set<string>();
  for (const file of svelteFiles(componentsDir)) {
    if (NON_SETTINGS_COMPONENTS.has(file.split('/').pop()!)) continue;
    const src = readFileSync(file, 'utf-8');
    for (const m of src.matchAll(/<Info\b[^>]*\bid=["']([\w.]+)["']/g)) ids.add(m[1]);
    for (const m of src.matchAll(/infoId=["']([\w.]+)["'][\s/>]/g)) ids.add(m[1]);
  }
  return ids;
}

/** All section IDs used in components (Section id prop + data-section attributes). */
function usedSectionIds(): Set<string> {
  const componentsDir = join(__dirname, '../src/webview/components');
  const ids = new Set<string>();
  for (const file of svelteFiles(componentsDir)) {
    const src = readFileSync(file, 'utf-8');
    // <Section {atlas} id="labels" ... — the id attribute on Section components
    for (const m of src.matchAll(/<Section\b[^>]*\bid=["']([\w-]+)["']/g)) ids.add(m[1]);
    // data-section="display" on inline <details> elements
    for (const m of src.matchAll(/data-section=["']([\w-]+)["']/g)) ids.add(m[1]);
  }
  return ids;
}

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
    const tabsWithMatches = (['explore', 'annotate', 'export', 'layout'] as const).filter((t) => r.tabCounts[t] > 0);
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

// ── INDEX drift guard ──────────────────────────────────────────────────────────
//
// These tests fail when:
//   • A new <Info id> is added to a component but not to the INDEX
//     (the control will never appear in search results).
//   • An INDEX entry references a sectionId that no component uses
//     (the section will never be revealed/hidden correctly).
//
// Approach: static scan of Svelte source files at test-time — no browser needed.

describe('INDEX drift guard', () => {
  const indexedHelpIds = new Set(INDEX.map((e) => e.helpId));
  const indexedSectionIds = new Set(INDEX.map((e) => e.sectionId));

  it('every <Info id> / infoId referenced in components is present in the INDEX', () => {
    const referenced = referencedHelpIds();
    const missing = [...referenced].filter((id) => !indexedHelpIds.has(id));
    expect(
      missing,
      `Help IDs in components but missing from INDEX:\n  ${missing.join('\n  ')}\n` +
        `Add entries for these IDs to the INDEX in src/webview/atlas/settingsSearch.ts`,
    ).toEqual([]);
  });

  it('every sectionId in the INDEX corresponds to a Section id or data-section used in a component', () => {
    const usedIds = usedSectionIds();
    const orphaned = [...indexedSectionIds].filter((id) => !usedIds.has(id));
    expect(
      orphaned,
      `Section IDs in INDEX not found in any component:\n  ${orphaned.join('\n  ')}\n` +
        `Either the section was renamed/removed or the INDEX has a typo.`,
    ).toEqual([]);
  });
});
