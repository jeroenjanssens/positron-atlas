<script module lang="ts">
import type { Atlas } from '../atlas.svelte';
/**
 * Returns true when at least one filter chip is active (legend, histogram,
 * search, selection, or neighbors).  Used by App.svelte to shift the search
 * box down so it never overlaps the chip bar.
 */
export function hasActiveChips(atlas: Atlas): boolean {
  return (
    atlas.anyHidden ||
    atlas.histFilter !== null ||
    atlas.searchQuery !== '' ||
    atlas.selectedCount > 0 ||
    atlas.neighborState !== null
  );
}
</script>

<script lang="ts">
import { formatCount } from '../logic';
import { searchSummary } from '../atlas/search';

let { atlas }: { atlas: Atlas } = $props();

/** Label for the legend filter chip: `<column> ≠ val1, val2` (truncated past 2 values). */
const legendChipLabel = $derived.by((): string => {
  if (!atlas.anyHidden || atlas.colorColumn === null) return '';
  const hidden = atlas.hiddenCategories.get(atlas.colorColumn);
  if (!hidden || hidden.size === 0) return '';
  const colName = atlas.describe?.columns[atlas.colorColumn]?.name ?? `col ${atlas.colorColumn}`;
  const meta = atlas.colorMeta;
  if (!meta || meta.kind !== 'categorical') return `${colName} ≠ (${hidden.size})`;
  const vals: string[] = [];
  for (const idx of hidden) {
    const name = meta.categories[idx];
    vals.push(name === '' ? '(empty)' : name);
    if (vals.length >= 2) break;
  }
  const extra = hidden.size - vals.length;
  const tail = extra > 0 ? ` +${extra} more` : '';
  return `${colName} ≠ ${vals.join(', ')}${tail}`;
});

/** Column name and range for the active histogram filter. */
const histChipLabel = $derived.by((): string => {
  if (!atlas.histFilter) return '';
  const col = atlas.histFilter.column;
  const name = atlas.describe?.columns[col]?.name ?? `col ${col}`;
  const [lo, hi] = atlas.histFilter.range;
  const fmt = (v: number) => {
    const a = Math.abs(v);
    return a !== 0 && (a < 1e-3 || a >= 1e5) ? v.toExponential(2) : Number(v.toPrecision(4)).toString();
  };
  return `${name} ${fmt(lo)}–${fmt(hi)}`;
});

/** Label for the search chip: `search "query" · N` or `· cur / N` or `· no matches`. */
const searchChipLabel = $derived.by((): string => {
  const { query, matches, current } = searchSummary(atlas);
  if (!query) return '';
  if (matches === 0) return `search "${query}" · no matches`;
  if (current > 0) return `search "${query}" · ${current} / ${matches.toLocaleString()}`;
  return `search "${query}" · ${matches.toLocaleString()}`;
});

/** Label for the neighbors chip: "Neighbors of <rowLabel>" */
const neighborsChipLabel = $derived.by((): string => {
  const ns = atlas.neighborState;
  if (!ns) return '';
  if (ns.loading) return `Neighbors of ${ns.rowLabel} (loading…)`;
  return `Neighbors of ${ns.rowLabel}`;
});

/** Whether the filter chip bar should be visible at all. */
const anyActive = $derived(hasActiveChips(atlas));

function openLegend() {
  // The legend is the map overlay (Legend.svelte) — do NOT change the sidebar tab.
  // Find the first hidden category item, scroll it into view, focus it, and
  // briefly flash a highlight (600 ms outline, skipped for reduced-motion).
  const hiddenItem = document.querySelector<HTMLElement>('.legend .item.hidden[tabindex="0"]');
  const target = hiddenItem ?? document.querySelector<HTMLElement>('.legend');
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  target.focus();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduced) {
    target.style.outline = '2px solid var(--vscode-focusBorder, #007fd4)';
    target.style.outlineOffset = '2px';
    target.style.borderRadius = '2px';
    setTimeout(() => {
      target.style.outline = '';
      target.style.outlineOffset = '';
      target.style.borderRadius = '';
    }, 600);
  }
}

function openHistFilter() {
  // Switch to Explore tab and open the Filter section.
  atlas.setTab('explore');
  // Briefly after the tab switch, scroll the filter section into view.
  requestAnimationFrame(() => {
    const section = document.querySelector<HTMLElement>('[data-section-id="histFilter"], #section-histFilter');
    section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function openSearch() {
  const el = document.querySelector<HTMLElement>('.search-box input, .search-wrap input');
  el?.focus();
}

function openSelectionBadge() {
  const el = document.querySelector<HTMLElement>('.sel-badge-clear');
  el?.focus();
}

function openRowsPanelNeighbors() {
  // Expand the rows panel if it's collapsed, so the neighbor list is visible.
  if (atlas.ui.rowsPanelCollapsed) {
    atlas.ui = { ...atlas.ui, rowsPanelCollapsed: false };
  }
  // Scroll the rows panel into view.
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('.rows-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}
</script>

{#if anyActive}
  <div class="filter-chips" aria-label="Active filters">
    {#if atlas.anyHidden}
      <div class="chip" role="group" aria-label="Hidden legend categories">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span
          class="chip-label"
          tabindex="0"
          role="button"
          aria-label="{legendChipLabel}. Click to open legend."
          onclick={openLegend}
          onkeydown={(e) => e.key === 'Enter' && openLegend()}
        >
          {legendChipLabel || 'hidden categories'}
        </span>
        <button
          class="chip-remove"
          aria-label="Clear hidden categories"
          title="Show all categories"
          onclick={() => atlas.showAllCategories()}
        >✕</button>
      </div>
    {/if}

    {#if atlas.histFilter !== null}
      <div class="chip" role="group" aria-label="Histogram filter">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span
          class="chip-label"
          tabindex="0"
          role="button"
          aria-label="{histChipLabel}. Click to open filter."
          onclick={openHistFilter}
          onkeydown={(e) => e.key === 'Enter' && openHistFilter()}
        >{histChipLabel}</span>
        <button
          class="chip-remove"
          aria-label="Clear histogram filter"
          title="Remove histogram filter"
          onclick={() => atlas.setHistRange(null)}
        >✕</button>
      </div>
    {/if}

    {#if atlas.searchQuery !== ''}
      <div class="chip" role="group" aria-label="Search filter">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span
          class="chip-label"
          tabindex="0"
          role="button"
          aria-label="{searchChipLabel}. Click to open search."
          onclick={openSearch}
          onkeydown={(e) => e.key === 'Enter' && openSearch()}
        >{searchChipLabel}</span>
        <button
          class="chip-remove"
          aria-label="Clear search"
          title="Clear search"
          onclick={() => atlas.clearSearch()}
        >✕</button>
      </div>
    {/if}

    {#if atlas.selectedCount > 0}
      <div class="chip" role="group" aria-label="Selection">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span
          class="chip-label"
          tabindex="0"
          role="button"
          aria-label="{formatCount(atlas.selectedCount)} selected. Click to open selection badge."
          onclick={openSelectionBadge}
          onkeydown={(e) => e.key === 'Enter' && openSelectionBadge()}
        >{formatCount(atlas.selectedCount)} selected</span>
        <button
          class="chip-remove"
          aria-label="Clear selection"
          title="Clear selection"
          onclick={() => atlas.clearSelection()}
        >✕</button>
      </div>
    {/if}

    {#if atlas.neighborState !== null}
      <div class="chip" role="group" aria-label="Neighbor highlight">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span
          class="chip-label"
          tabindex="0"
          role="button"
          aria-label="{neighborsChipLabel}. Click to open the rows panel neighbors view."
          onclick={openRowsPanelNeighbors}
          onkeydown={(e) => e.key === 'Enter' && openRowsPanelNeighbors()}
        >{neighborsChipLabel}</span>
        <button
          class="chip-remove"
          aria-label="Clear neighbor highlight"
          title="Clear neighbor highlight"
          onclick={() => atlas.clearNeighbors()}
        >✕</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .filter-chips {
    position: absolute;
    left: 28px;
    right: 10px;
    top: 44px;
    z-index: 4;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    pointer-events: none;
  }
  .chip {
    display: flex;
    align-items: center;
    gap: 0;
    height: 22px;
    border-radius: 11px;
    background: color-mix(in srgb, var(--vscode-badge-background, #4d4d4d) 85%, transparent);
    border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    overflow: hidden;
    pointer-events: auto;
    max-width: 300px;
  }
  .chip-label {
    padding: 0 8px;
    font-size: 11px;
    color: var(--vscode-badge-foreground, #ccc);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    line-height: 20px;
    max-width: 240px;
  }
  .chip-label:hover,
  .chip-label:focus-visible {
    text-decoration: underline;
    outline: none;
  }
  .chip-remove {
    width: 20px;
    height: 20px;
    padding: 0;
    background: none;
    color: var(--vscode-badge-foreground, #ccc);
    border: none;
    border-left: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    border-radius: 0;
    cursor: pointer;
    font-size: 9px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: none;
    opacity: 0.7;
  }
  .chip-remove:hover {
    opacity: 1;
    background: color-mix(in srgb, var(--vscode-errorForeground, #f14c4c) 20%, transparent);
  }
</style>
