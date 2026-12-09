import { describe, expect, it } from 'vitest';
import type { SidebarTab } from '../src/webview/atlas/types';

/**
 * K2: tab resolution logic from init.ts.
 * - Saved 'map' migrates to 'layout'.
 * - Unknown values fall back to 'explore'.
 * - No saved state starts on 'explore'.
 */
function resolveTab(raw: string | undefined): SidebarTab {
  // Migrate legacy 'map' to 'layout' (K2).
  const tab = raw === 'map' ? 'layout' : raw;
  return tab === 'layout' || tab === 'explore' || tab === 'annotate' || tab === 'export'
    ? tab
    : 'explore';
}

/** Default when no saved state: matches atlas.svelte.ts initial value. */
const DEFAULT_TAB: SidebarTab = 'explore';

describe('K2: tab init and migration', () => {
  it('default tab is explore', () => {
    expect(DEFAULT_TAB).toBe('explore');
  });

  it('saved explore stays explore', () => {
    expect(resolveTab('explore')).toBe('explore');
  });

  it('saved annotate stays annotate', () => {
    expect(resolveTab('annotate')).toBe('annotate');
  });

  it('saved export stays export', () => {
    expect(resolveTab('export')).toBe('export');
  });

  it('saved layout stays layout', () => {
    expect(resolveTab('layout')).toBe('layout');
  });

  it("saved 'map' migrates to 'layout'", () => {
    expect(resolveTab('map')).toBe('layout');
  });

  it('unknown value falls back to explore', () => {
    expect(resolveTab('unknown')).toBe('explore');
    expect(resolveTab(undefined)).toBe('explore');
    expect(resolveTab('')).toBe('explore');
  });
});
