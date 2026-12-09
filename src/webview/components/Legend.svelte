<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import { NULL_COLOR, NOISE_COLOR, OTHER_COLOR, cssGradient } from '../color/colormaps';
import { symbolName } from '../atlas/symbols';
let { atlas }: { atlas: Atlas } = $props();
const meta = $derived(atlas.colorMeta);
const overlayLayers = $derived(atlas.layers.filter((l) => l.kind === 'point-overlay' && l.visible));

/** Filter text for the legend search box (shown when >15 categories). */
let legendFilter = $state('');

const FILTER_THRESHOLD = 15;

/** Whether to show the filter box. */
const showFilter = $derived(meta?.kind === 'categorical' && meta.categories.length > FILTER_THRESHOLD);

/** Filtered category indices (only used when showFilter is true). */
const filteredEntries = $derived.by(() => {
  if (!meta || meta.kind !== 'categorical') return [] as { i: number; label: string }[];
  const q = legendFilter.toLowerCase();
  const result: { i: number; label: string }[] = [];
  for (let i = 0; i < meta.categories.length; i++) {
    const label = meta.categories[i] === '' ? '(empty)' : meta.categories[i];
    if (!q || label.toLowerCase().includes(q)) {
      result.push({ i, label });
    }
  }
  return result;
});

function fmt(v: number | undefined, isDate: boolean): string {
  if (v === undefined || v === null) return '–';
  if (isDate) return new Date(v / 1e6).toISOString().slice(0, 10);
  const a = Math.abs(v);
  return a !== 0 && (a < 1e-3 || a >= 1e5) ? v.toExponential(2) : Number(v.toPrecision(4)).toString();
}

/** Pending single-click timer (deferred to allow dblclick to cancel it). */
let singleClickTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingClick() {
  if (singleClickTimer !== null) {
    clearTimeout(singleClickTimer);
    singleClickTimer = null;
  }
}

function handleItemClick(e: MouseEvent, i: number) {
  // Keyboard activation (Enter/Space): detail===0, always immediate.
  if (e.detail === 0) {
    atlas.toggleCategory(i, false);
    e.preventDefault();
    return;
  }
  // Alt-click: immediate solo (can't be part of a dblclick isolate intent).
  if (e.altKey) {
    clearPendingClick();
    atlas.toggleCategory(i, true);
    e.preventDefault();
    return;
  }
  // Shift-click: immediate toggle.
  if (e.shiftKey) {
    clearPendingClick();
    atlas.toggleCategory(i, false);
    e.preventDefault();
    return;
  }
  // detail >= 2: second click just before dblclick — cancel the deferred single-click.
  if (e.detail >= 2) {
    clearPendingClick();
    return;
  }
  // detail === 1: plain click — defer ~250 ms so a dblclick can cancel it without flicker.
  clearPendingClick();
  singleClickTimer = setTimeout(() => {
    singleClickTimer = null;
    atlas.toggleCategory(i, false);
  }, 250);
  e.preventDefault();
}

function handleItemDblClick(e: MouseEvent, i: number) {
  // Double-click: cancel any pending deferred single-click and solo.
  clearPendingClick();
  atlas.toggleCategory(i, true);
  e.preventDefault();
}

function shareLabel(count: number, total: number): string {
  if (total === 0) return '';
  const pct = (count / total) * 100;
  return pct < 0.1 ? '<0.1 %' : `${pct.toFixed(1)} %`;
}

/** Convert per-overlay RGBA Uint8Array first row to a CSS rgba() string. */
function overlayCss(layerId: string): string {
  const buf = atlas.overlayColors.get(layerId);
  if (!buf || buf.length < 4) return '#888';
  return `rgba(${buf[0]},${buf[1]},${buf[2]},${(buf[3] / 255).toFixed(2)})`;
}
</script>

<div class="legend-container">
{#if atlas.colorByCluster && atlas.clusterCount > 0 && atlas.cluster}
  <div class="legend">
    <div class="legend-title">Clusters</div>
    {#each Array.from({ length: atlas.cluster.k }, (_, i) => i) as i}
      {@const name = atlas.clusterNames[i] ?? `Cluster ${i + 1}`}
      {@const hex = atlas.categoryColor(i)}
      {@const cnt = atlas.cluster?.counts[i] ?? 0}
      <div class="item" title="{cnt.toLocaleString()} rows">
        <span class="sw" style="background:{hex}"></span>{name}
        <span class="count">{cnt.toLocaleString()}</span>
      </div>
    {/each}
    <div class="item" title="Noise/unlabeled points">
      <span class="sw" style="background:{NOISE_COLOR}"></span>Unlabeled
    </div>
  </div>
{:else if meta && atlas.colorColumn !== null}
  <div class="legend">
    <div class="legend-title">{atlas.describe?.columns[atlas.colorColumn]?.name}</div>
    {#if meta.kind === 'numeric'}
      <div class="bar" style="background: {cssGradient(atlas.view.colormap)}"></div>
      <div class="ticks">
        <span>{fmt(atlas.colorRange?.[0], meta.isDatetime)}</span>
        <span>{fmt(atlas.colorRange?.[1], meta.isDatetime)}</span>
      </div>
      {#if meta.nullCount}<div class="item"><span class="sw" style="background:{NULL_COLOR}"></span>missing ({meta.nullCount.toLocaleString()})</div>{/if}
    {:else}
      {#if showFilter}
        <input
          class="legend-filter"
          type="text"
          placeholder="Filter…"
          bind:value={legendFilter}
          aria-label="Filter legend entries"
        />
      {/if}
      {#if showFilter}
        {#each filteredEntries as { i, label } (i)}
          {@const count = meta.counts[i]}
          {@const total = meta.counts.reduce((s, c) => s + c, 0)}
          <div
            class="item"
            class:hidden={atlas.isCategoryHidden(i)}
            title="{count.toLocaleString()} rows — {shareLabel(count, total)} — click to hide/show, Shift-click to toggle, Alt-click or double-click to solo"
            role="button"
            tabindex="0"
            onclick={(e) => handleItemClick(e, i)}
            ondblclick={(e) => handleItemDblClick(e, i)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && handleItemClick(e as unknown as MouseEvent, i)}
          >
            <span class="sw" style="background:{atlas.isCategoryHidden(i) ? '#555' : atlas.categoryColor(i)}"></span>
            <span class="item-label">{label}</span>
            <span class="count">{count.toLocaleString()}</span>
            <button
              class="fly-btn"
              aria-label="Fly to {label}"
              tabindex="-1"
              onclick={(e) => { e.stopPropagation(); atlas.flyToCategory(i); }}
            >
              <span class="codicon codicon-target" aria-hidden="true"></span>
            </button>
          </div>
        {/each}
      {:else}
        {#each meta.categories as cat, i}
          {@const count = meta.counts[i]}
          {@const total = meta.counts.reduce((s, c) => s + c, 0)}
          <div
            class="item"
            class:hidden={atlas.isCategoryHidden(i)}
            title="{count.toLocaleString()} rows — {shareLabel(count, total)} — click to hide/show, Shift-click to toggle, Alt-click or double-click to solo"
            role="button"
            tabindex="0"
            onclick={(e) => handleItemClick(e, i)}
            ondblclick={(e) => handleItemDblClick(e, i)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && handleItemClick(e as unknown as MouseEvent, i)}
          >
            <span class="sw" style="background:{atlas.isCategoryHidden(i) ? '#555' : atlas.categoryColor(i)}"></span>
            <span class="item-label">{cat === '' ? '(empty)' : cat}</span>
            <span class="count">{count.toLocaleString()}</span>
            <button
              class="fly-btn"
              aria-label="Fly to {cat === '' ? '(empty)' : cat}"
              tabindex="-1"
              onclick={(e) => { e.stopPropagation(); atlas.flyToCategory(i); }}
            >
              <span class="codicon codicon-target" aria-hidden="true"></span>
            </button>
          </div>
        {/each}
      {/if}
      {#if meta.otherCount}
        {@const code = meta.categories.length}
        {@const count = meta.otherCount}
        {@const total = meta.counts.reduce((s, c) => s + c, 0) + meta.otherCount}
        <div class="item" class:hidden={atlas.isCategoryHidden(code)} role="button" tabindex="0"
          title="{count.toLocaleString()} rows in {(meta.nUnique - meta.categories.length).toLocaleString()} less common values — {shareLabel(count, total)} — click to hide/show, Alt-click to solo"
          onclick={(e) => handleItemClick(e, code)}
          onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && handleItemClick(e as unknown as MouseEvent, code)}>
          <span class="sw" style="background:{atlas.isCategoryHidden(code) ? '#555' : OTHER_COLOR}"></span>
          <span class="item-label">other ({(meta.nUnique - meta.categories.length).toLocaleString()} values)</span>
          <span class="count">{count.toLocaleString()}</span>
        </div>
      {/if}
      {#if meta.nullCount}
        {@const code = meta.categories.length + 1}
        {@const count = meta.nullCount}
        {@const total = meta.counts.reduce((s, c) => s + c, 0) + (meta.otherCount ?? 0) + meta.nullCount}
        <div class="item" class:hidden={atlas.isCategoryHidden(code)} role="button" tabindex="0"
          title="{count.toLocaleString()} rows without a value — {shareLabel(count, total)} — click to hide/show, Alt-click to solo"
          onclick={(e) => handleItemClick(e, code)}
          onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && handleItemClick(e as unknown as MouseEvent, code)}>
          <span class="sw" style="background:{atlas.isCategoryHidden(code) ? '#555' : NULL_COLOR}"></span>
          <span class="item-label">missing</span>
          <span class="count">{count.toLocaleString()}</span>
        </div>
      {/if}
      {#if atlas.anyHidden}
        <div class="show-all">
          <button class="link" onclick={() => atlas.showAllCategories()}>Show all</button>
        </div>
      {/if}
    {/if}
  </div>
{/if}

{#if atlas.symbolColumn !== null && atlas.symbolCategories.length > 0}
  <div class="legend">
    <div class="legend-title">{atlas.describe?.columns[atlas.symbolColumn]?.name ?? 'Symbol'}</div>
    {#each atlas.symbolCategories as cat, code (code)}
      {@const sym = symbolName(code)}
      <div class="item sym-item">
        <svg class="sym-icon" viewBox="0 0 10 10" fill="var(--foreground, #ccc)" stroke="none" aria-hidden="true">
          {#if sym === 'circle'}
            <circle cx="5" cy="5" r="4"/>
          {:else if sym === 'square'}
            <rect x="1" y="1" width="8" height="8"/>
          {:else if sym === 'triangle'}
            <polygon points="5,1 9,9 1,9"/>
          {:else if sym === 'diamond'}
            <polygon points="5,1 9,5 5,9 1,5"/>
          {:else if sym === 'cross'}
            <rect x="3.5" y="1" width="3" height="8"/>
            <rect x="1" y="3.5" width="8" height="3"/>
          {:else if sym === 'star'}
            <polygon points="5,0.5 6.2,3.8 9.8,3.8 7,6 8,9.5 5,7.5 2,9.5 3,6 0.2,3.8 3.8,3.8"/>
          {:else if sym === 'hexagon'}
            <polygon points="5,0.5 9,2.75 9,7.25 5,9.5 1,7.25 1,2.75"/>
          {:else}
            <rect x="3.5" y="1" width="3" height="8" transform="rotate(45 5 5)"/>
            <rect x="1" y="3.5" width="8" height="3" transform="rotate(45 5 5)"/>
          {/if}
        </svg>
        <span class="sym-label">{cat === '' ? '(empty)' : cat}</span>
      </div>
    {/each}
  </div>
{/if}

{#if overlayLayers.length > 0}
  <div class="legend">
    <div class="legend-title">Overlays</div>
    {#each overlayLayers as layer (layer.id)}
      {@const css = overlayCss(layer.id)}
      {@const sym = symbolName(layer.symbol ?? 0)}
      {@const nKept = atlas.overlayNKept.get(layer.id) ?? 0}
      <div class="item overlay-item" title="{nKept.toLocaleString()} rows — {layer.sourceName ?? layer.name}">
        <span class="sw" style="background:{css}"></span>
        <svg class="sym-icon" viewBox="0 0 10 10" fill={css} stroke="none" aria-hidden="true">
          {#if sym === 'circle'}
            <circle cx="5" cy="5" r="4"/>
          {:else if sym === 'square'}
            <rect x="1" y="1" width="8" height="8"/>
          {:else if sym === 'triangle'}
            <polygon points="5,1 9,9 1,9"/>
          {:else if sym === 'diamond'}
            <polygon points="5,1 9,5 5,9 1,5"/>
          {:else if sym === 'cross'}
            <rect x="3.5" y="1" width="3" height="8"/>
            <rect x="1" y="3.5" width="8" height="3"/>
          {:else if sym === 'star'}
            <polygon points="5,0.5 6.2,3.8 9.8,3.8 7,6 8,9.5 5,7.5 2,9.5 3,6 0.2,3.8 3.8,3.8"/>
          {:else if sym === 'hexagon'}
            <polygon points="5,0.5 9,2.75 9,7.25 5,9.5 1,7.25 1,2.75"/>
          {:else}
            <!-- x -->
            <rect x="3.5" y="1" width="3" height="8" transform="rotate(45 5 5)"/>
            <rect x="1" y="3.5" width="8" height="3" transform="rotate(45 5 5)"/>
          {/if}
        </svg>
        <span class="overlay-name">{layer.name}</span>
        <span class="overlay-count">({nKept.toLocaleString()})</span>
      </div>
    {/each}
  </div>
{/if}
</div>

<style>
  .item {
    cursor: pointer;
    user-select: none;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .item:hover { opacity: 0.8; }
  .item:hover .fly-btn { visibility: visible; }
  .item.hidden { opacity: 0.4; }
  .item-label {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    color: var(--vscode-descriptionForeground, #888);
    font-size: 10px;
    flex-shrink: 0;
    margin-left: 2px;
  }
  .fly-btn {
    visibility: hidden;
    background: none;
    border: none;
    padding: 0 1px;
    cursor: pointer;
    color: var(--vscode-descriptionForeground, #888);
    display: flex;
    align-items: center;
    flex-shrink: 0;
    line-height: 1;
  }
  .fly-btn:hover { color: var(--vscode-foreground, #ccc); }
  .fly-btn .codicon { font-size: 10px; }
  .show-all {
    margin-top: 4px;
    border-top: 1px solid var(--border, #333);
    padding-top: 4px;
  }
  .sym-item {
    cursor: default;
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .sym-label {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .overlay-item {
    cursor: default;
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .sym-icon {
    width: 10px;
    height: 10px;
    flex-shrink: 0;
  }
  .overlay-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .overlay-count {
    color: var(--vscode-descriptionForeground, #888);
    font-size: 10px;
    flex-shrink: 0;
  }
  .legend-filter {
    width: 100%;
    box-sizing: border-box;
    margin-bottom: 4px;
    background: var(--vscode-input-background, #3c3c3c);
    color: var(--vscode-input-foreground, #cccccc);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 2px;
    padding: 2px 4px;
    font-size: 11px;
  }
  .legend-filter:focus {
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: -1px;
  }
</style>
