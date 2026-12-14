/**
 * The panel-controls reference groups controls by the tab and section the app really shows them
 * in (derived from the Svelte components by scripts/site_reference.mjs). Every help id must be
 * placed, and known controls must sit in their real tab.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const qmd = readFileSync(join(__dirname, '..', 'site', 'reference', '_generated', 'panel-controls.qmd'), 'utf8');

/** The `## …` heading each control anchor falls under. */
function tabOf(anchor: string): string | undefined {
  let tab: string | undefined;
  for (const line of qmd.split('\n')) {
    const h = line.match(/^## (.+?) \{/);
    if (h) tab = h[1];
    if (line.includes(`{#${anchor}}`)) return tab;
  }
  return undefined;
}

describe('panel controls follow the UI', () => {
  it('places every control', () => {
    expect(qmd).not.toContain('Unplaced controls');
    expect(qmd).not.toContain('missing help id');
  });

  it('puts known controls in their real tab', () => {
    expect(tabOf('control-labels.labelBy')).toBe('Annotate tab');
    expect(tabOf('control-data.layout')).toBe('Layout tab');
    expect(tabOf('control-umap.nNeighbors')).toBe('Layout tab');
    expect(tabOf('control-explore.colorBy')).toBe('Explore tab');
    expect(tabOf('control-export.png')).toBe('Export tab');
    expect(tabOf('control-search.query')).toBe('On the map');
  });

  it('uses the tabs in the order the app shows them', () => {
    const tabs = [...qmd.matchAll(/^## (.+?) \{/gm)].map((m) => m[1]);
    expect(tabs).toEqual(['Explore tab', 'Annotate tab', 'Export tab', 'Layout tab', 'On the map']);
  });
});
