<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import Info from './controls/Info.svelte';

let { atlas }: { atlas: Atlas } = $props();

let inputValue = $state('');
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
/** Currently selected layer id for search ('base' = base layer). */
let searchLayer = $state('base');

/** Overlay layers that are described (columns known) so search can target them. */
const searchableOverlays = $derived(
  atlas.layers.filter((l) => l.kind === 'point-overlay' && l.visible && atlas.overlayDescribes.has(l.id)),
);

/** First text/categorical column of the selected overlay layer, or null if no overlay. */
const overlaySearchColumn = $derived(
  searchLayer === 'base'
    ? null
    : (() => {
        const cols = atlas.overlayDescribes.get(searchLayer) ?? [];
        const c = cols.find((col) => col.kind === 'categorical' || col.kind === 'other');
        return c ? c.index : cols.length > 0 ? cols[0].index : null;
      })(),
);

/** Post the query after a 300 ms debounce. */
function scheduleSearch(val: string): void {
  clearTimeout(debounceTimer);
  if (!val.trim()) {
    if (searchLayer === 'base') atlas.clearSearch();
    else atlas.clearSearchOverlay();
    return;
  }
  debounceTimer = setTimeout(() => {
    runSearchNow(val.trim());
  }, 300);
}

function runSearchNow(q: string): void {
  if (searchLayer !== 'base') {
    const col = overlaySearchColumn;
    if (col !== null) atlas.runSearchOverlay(searchLayer, col, q);
  } else {
    atlas.search(q);
  }
}

function onInput(e: Event): void {
  inputValue = (e.target as HTMLInputElement).value;
  scheduleSearch(inputValue);
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    clearTimeout(debounceTimer);
    if (searchLayer === 'base') {
      // Enter / Shift+Enter steps through results (fly-to + card).
      // If there's a pending typed query, run it first then step.
      if (inputValue.trim()) runSearchNow(inputValue.trim());
      const dir: 1 | -1 = e.shiftKey ? -1 : 1;
      // Small yield so any synchronous runSearch finishes before stepping.
      if (atlas.searchMatchCount > 0) setTimeout(() => atlas.stepToNextMatch(dir), 50);
    }
    e.preventDefault();
  } else if (e.key === 'ArrowDown') {
    if (searchLayer === 'base') {
      clearTimeout(debounceTimer);
      if (inputValue.trim()) runSearchNow(inputValue.trim());
      if (atlas.searchMatchCount > 0) setTimeout(() => atlas.stepToNextMatch(1), 50);
    }
    e.preventDefault();
  } else if (e.key === 'ArrowUp') {
    if (searchLayer === 'base') {
      clearTimeout(debounceTimer);
      if (inputValue.trim()) runSearchNow(inputValue.trim());
      if (atlas.searchMatchCount > 0) setTimeout(() => atlas.stepToNextMatch(-1), 50);
    }
    e.preventDefault();
  } else if (e.key === 'Escape') {
    clearTimeout(debounceTimer);
    inputValue = '';
    if (searchLayer === 'base') atlas.clearSearch();
    else atlas.clearSearchOverlay();
    // If filter-labels is on, re-draw labels after clearing.
    if (atlas.searchFilterLabels) atlas.updateLabels();
    e.preventDefault();
  }
}

function onLayerChange(e: Event): void {
  const v = (e.target as HTMLSelectElement).value;
  // Clear any existing search when switching layers.
  if (searchLayer === 'base') atlas.clearSearch();
  else atlas.clearSearchOverlay();
  searchLayer = v;
  inputValue = '';
}

function onFilterLabelsChange(e: Event): void {
  atlas.searchFilterLabels = (e.target as HTMLInputElement).checked;
  atlas.updateLabels();
}

// Keep the input in sync when clearSearch is called externally.
$effect(() => {
  if (!atlas.searchQuery && inputValue) {
    inputValue = '';
  }
});

const showCount = $derived(!!atlas.searchQuery && !atlas.searchPending);
const disabled = $derived(
  atlas.phase !== 'ready' || (searchLayer === 'base' ? atlas.searchColumnIndex === null : overlaySearchColumn === null),
);

/** "3 / 41" when stepped, or just the total. */
const countLabel = $derived(() => {
  if (!showCount) return '';
  const total = atlas.searchMatchCount;
  const cur = atlas.searchCurrentIndex;
  if (cur >= 0 && searchLayer === 'base') return `${cur + 1} / ${total.toLocaleString()}`;
  return total.toLocaleString();
});
</script>

<div class="search-box" role="search">
  {#if searchableOverlays.length > 0}
    <select class="layer-pick" aria-label="Search layer" onchange={onLayerChange}>
      <option value="base">Base</option>
      {#each searchableOverlays as layer (layer.id)}
        <option value={layer.id}>{layer.name}</option>
      {/each}
    </select>
  {/if}
  <span class="codicon codicon-search search-icon" aria-hidden="true"></span>
  <input
    type="search"
    class="search-input"
    class:has-results={showCount && atlas.searchMatchCount > 0}
    class:no-results={showCount && atlas.searchMatchCount === 0}
    value={inputValue}
    placeholder="Search…"
    aria-label="Search the map"
    {disabled}
    oninput={onInput}
    onkeydown={onKeyDown}
  />
  {#if atlas.searchPending}
    <span class="search-status muted" aria-live="polite">…</span>
  {:else if showCount}
    <span class="search-status" class:muted={atlas.searchMatchCount === 0} aria-live="polite">
      {countLabel()}
    </span>
  {/if}
  <Info id="search.query" />
  {#if showCount && atlas.searchMatchCount > 0 && searchLayer === 'base'}
    <div class="search-nav" title="Step through matches (↓↑ or Enter/Shift+Enter)">
      <button
        class="search-nav-btn"
        aria-label="Previous match"
        onclick={() => atlas.stepToNextMatch(-1)}
      ><span class="codicon codicon-arrow-up" aria-hidden="true"></span></button>
      <button
        class="search-nav-btn"
        aria-label="Next match"
        onclick={() => atlas.stepToNextMatch(1)}
      ><span class="codicon codicon-arrow-down" aria-hidden="true"></span></button>
    </div>
  {/if}
</div>
{#if showCount && searchLayer === 'base'}
  <div class="search-filter-labels">
    <label class="search-fl-label">
      <input
        type="checkbox"
        checked={atlas.searchFilterLabels}
        onchange={onFilterLabelsChange}
      />
      Filter labels
    </label>
    <Info id="search.filterLabels" />
    <Info id="search.step" />
  </div>
{/if}

<style>
  .search-box {
    position: absolute;
    left: 8px;
    top: var(--search-top, 44px);  /* 44px default; bumped below title overlay when active */
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--action-bar-bg, var(--editor-background)) 92%, transparent);
    border: 1px solid var(--border, #444);
    height: 28px;
    min-width: 160px;
  }
  .layer-pick {
    background: none;
    border: none;
    border-right: 1px solid var(--border, #444);
    outline: none;
    color: var(--foreground, inherit);
    font-size: 11px;
    padding: 0 2px;
    cursor: pointer;
    flex: none;
    max-width: 70px;
  }
  .search-icon {
    color: var(--muted, #888);
    font-size: 13px;
    flex: none;
    pointer-events: none;
  }
  .search-input {
    background: none;
    border: none;
    outline: none;
    color: var(--foreground, inherit);
    font-size: 12px;
    width: 110px;
    min-width: 60px;
    padding: 0 2px;
    appearance: none;
    -webkit-appearance: none;
  }
  .search-input::placeholder { color: var(--muted, #888); }
  .search-input:disabled { opacity: 0.5; cursor: not-allowed; }
  /* Remove the native × button in Chrome/Safari so we can use Escape instead */
  .search-input::-webkit-search-cancel-button { display: none; }
  .search-status {
    font-size: 11px;
    white-space: nowrap;
    flex: none;
    color: var(--foreground, inherit);
  }
  .search-status.muted { color: var(--muted, #888); }
  .search-nav {
    display: flex;
    align-items: center;
    gap: 1px;
    flex: none;
  }
  .search-nav-btn {
    background: none;
    border: none;
    outline: none;
    color: var(--muted, #888);
    cursor: pointer;
    padding: 1px 2px;
    display: flex;
    align-items: center;
    border-radius: 2px;
    font-size: 11px;
  }
  .search-nav-btn:hover { color: var(--foreground, inherit); background: var(--list-hover-background, rgba(255,255,255,0.08)); }
  /* ── J: search filter-labels row (outside .search-box to allow more width) ── */
  .search-filter-labels {
    position: absolute;
    left: 8px;
    top: calc(var(--search-top, 44px) + 32px);
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--action-bar-bg, var(--editor-background)) 92%, transparent);
    border: 1px solid var(--border, #444);
    height: 24px;
    font-size: 11px;
    color: var(--foreground, inherit);
  }
  .search-fl-label {
    display: flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
    user-select: none;
  }
  .search-fl-label input[type="checkbox"] {
    margin: 0;
    cursor: pointer;
  }
</style>
