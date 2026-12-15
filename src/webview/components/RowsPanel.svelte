<script lang="ts">
/**
 * RowsPanel – docked below the map, collapsible.
 *
 * Modes:
 *  - Selection:    shows the selected rows (paged 100 at a time), with
 *                  sortable column headers.
 *  - Neighborhood: shows the k nearest kept rows to the pinned / hovered
 *                  point (requestNeighbors), when nothing is selected.
 *
 * Hovering a row highlights its point on the map (setHoverRing).
 * Clicking a row flies to it and pins its card.
 * Hovering a point scrolls the panel to its row when it is on the current page.
 */

import { tick } from 'svelte';
import type { Atlas } from '../atlas.svelte';
import { vscode } from '../vscode';
import { getSelectedPrepIndices, flyToPrepIdx } from '../atlas/selection';
import { requestNeighbors, requestSortRows } from '../atlas/neighbors';
import { showNeighbors } from '../atlas/showNeighbors';
import Info from './controls/Info.svelte';
import { detectTitleColumn } from '../hover/texts';

let { atlas }: { atlas: Atlas } = $props();

// ---- Panel sizing -----------------------------------------------------------
const HEADER_H = 28; // px – collapsed height
const DEFAULT_HEIGHT_PCT = 0.3;
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 800;
const PAGE_SIZE = 100;

let tableBodyEl = $state<HTMLElement | undefined>(undefined);

// Resolved panel height: persisted value or 30 % of the window.
const resolvedHeight = $derived.by(() => {
  const saved = atlas.ui.rowsPanelHeight;
  if (typeof saved === 'number') return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, saved));
  return Math.max(MIN_HEIGHT, Math.round(window.innerHeight * DEFAULT_HEIGHT_PCT));
});

const collapsed = $derived(atlas.ui.rowsPanelCollapsed === true);

// In 3D mode the panel collapses to just its header line.  Showing a large
// "Available in 2D." stub wastes space and looks broken.  The canvas resizes
// when switching between 2D and 3D, but the re-fit-on-resize logic keeps the
// view sensible.  The user's collapsed preference is preserved; it applies
// again when they return to 2D.
const disabled3D = $derived(atlas.dims === 3);

// Height used for the panel div: header-only when collapsed OR in 3D.
const panelH = $derived(collapsed || disabled3D ? HEADER_H : resolvedHeight);

// ---- Resize handle ----------------------------------------------------------
let resizing = $state(false);
let resizeStartY = 0;
let resizeStartH = 0;

function onResizeStart(e: PointerEvent) {
  if (e.button !== 0) return;
  e.preventDefault();
  resizing = true;
  resizeStartY = e.clientY;
  resizeStartH = resolvedHeight;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function onResizeMove(e: PointerEvent) {
  if (!resizing) return;
  const delta = resizeStartY - e.clientY; // drag up → bigger panel
  const newH = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, resizeStartH + delta));
  atlas.ui = { ...atlas.ui, rowsPanelHeight: newH };
}
function onResizeEnd() {
  resizing = false;
}

// ---- Data state -------------------------------------------------------------

// 0-based page index.
let page = $state(0);

// Sort: null = no sort; column index + direction.
let sortColIndex = $state<number | null>(null);
let sortDescending = $state(false);

// The sorted uint32 array for all kept rows (fetched once per sort change).
// Must be $state so that currentPageIndices recomputes when it changes.
let sortedAll = $state<Uint32Array | null>(null);
// Whether sortedAll is currently being fetched.
let sortLoading = $state(false);

// Row values for the current page, keyed by prepIdx.
let pageValues = $state<Map<number, [string, string][]>>(new Map());
let pageLoading = $state(false);

// Neighborhood result (used when nothing is selected).
interface NeighborRow {
  prepIdx: number;
  distance: number;
}
let neighborRows = $state<NeighborRow[]>([]);
let neighborLoading = $state(false);

// The source prepared-row index for the neighborhood (pinned card or tooltip).
const neighborAnchorPrepIdx = $derived.by(() => {
  if (atlas.selectedCount > 0) return null;
  if (atlas.pinnedCard && atlas.pinnedCard.preparedIdx >= 0 && atlas.pinnedCard.layerId === 'base') {
    return atlas.pinnedCard.preparedIdx;
  }
  if (atlas.tooltip && atlas.pendingHover?.prepIdx !== undefined && atlas.pendingHover.prepIdx >= 0) {
    return atlas.pendingHover.prepIdx;
  }
  return null;
});

// ---- Column definitions (tooltip columns) -----------------------------------

/**
 * Column names shown in the panel.
 *
 * Rules:
 *  - 'all':    all non-image columns (unchanged behaviour).
 *  - 'chosen': title column first (unless already chosen), then fieldColumns.
 *  - 'none':   title column first, then up to 5 non-feature non-title columns
 *              (or the first 5 non-title columns if every column is a feature).
 *              This ensures the panel is always useful even when the hover card
 *              shows only a heading.
 */
const panelColumns = $derived.by((): { name: string; index: number }[] => {
  const opts = atlas.tooltipOpts;
  const cols = atlas.describe?.columns ?? [];
  if (cols.length === 0) return [];

  // Resolve the title column index (explicit setting or auto-detected).
  const titleIdx: number | null = typeof opts.titleColumn === 'number' ? opts.titleColumn : detectTitleColumn(cols);

  if (opts.fieldMode === 'all') {
    // 'all': show all columns except the image pixel columns.
    const imageCols = new Set(atlas.imageColumns?.indices ?? []);
    return cols.filter((c) => !imageCols.has(c.index)).map((c) => ({ name: c.name, index: c.index }));
  }

  if (opts.fieldMode === 'chosen') {
    // 'chosen': title column first (if not already in the chosen list), then fieldColumns.
    const result: { name: string; index: number }[] = [];
    if (titleIdx !== null && !opts.fieldColumns.includes(titleIdx)) {
      const tc = cols[titleIdx];
      if (tc) result.push({ name: tc.name, index: tc.index });
    }
    for (const i of opts.fieldColumns) {
      if (cols[i]) result.push({ name: cols[i].name, index: i });
    }
    return result;
  }

  // 'none': title column + up to 5 more non-feature non-title columns as fallback.
  const featureSet = new Set<number>(atlas.prepare.features ?? []);
  const result: { name: string; index: number }[] = [];

  // Always start with the title column.
  if (titleIdx !== null && cols[titleIdx]) {
    result.push({ name: cols[titleIdx].name, index: titleIdx });
  }

  // Collect non-feature non-title columns (at most 5 extra).
  const extras: { name: string; index: number }[] = [];
  for (const c of cols) {
    if (c.index === titleIdx) continue;
    if (featureSet.has(c.index)) continue;
    extras.push({ name: c.name, index: c.index });
    if (extras.length >= 5) break;
  }

  // If there are no non-feature columns (all columns are features), fall back
  // to the first 5 non-title columns regardless of kind.
  if (extras.length === 0) {
    for (const c of cols) {
      if (c.index === titleIdx) continue;
      extras.push({ name: c.name, index: c.index });
      if (extras.length >= 5) break;
    }
  }

  return result.concat(extras);
});

// ---- Selection indices ------------------------------------------------------

/** All selected prepared-row indices (or null when no selection). */
const selectedIndices = $derived.by((): Uint32Array | null => {
  void atlas.selectedCount; // reactive dependency
  const sel = atlas.selection;
  if (!sel || atlas.selectedCount === 0) return null;
  return getSelectedPrepIndices(sel, atlas.nKept);
});

// ---- Page computation -------------------------------------------------------

const isSelection = $derived(atlas.selectedCount > 0);
// "Show neighbors" mode: triggered by the hover card's "Show neighbors" button.
const isShowNeighbors = $derived(atlas.neighborState !== null && !isSelection);

/**
 * Rows for the show-neighbors view: pinned row first (distance 0),
 * then k nearest neighbors with their distances.
 */
const showNeighborRows = $derived.by((): NeighborRow[] => {
  const ns = atlas.neighborState;
  if (!ns || ns.loading) return [];
  const rows: NeighborRow[] = [{ prepIdx: ns.prepIdx, distance: 0 }];
  for (let i = 0; i < ns.indices.length; i++) {
    rows.push({ prepIdx: ns.indices[i], distance: ns.distances[i] });
  }
  return rows;
});

/** Total rows in the current view. */
const totalRows = $derived(
  isSelection ? atlas.selectedCount : isShowNeighbors ? showNeighborRows.length : neighborRows.length,
);

/** 0-based start index (into the current list). */
const pageStart = $derived(page * PAGE_SIZE);
/** 0-based exclusive end index. */
const pageEnd = $derived(Math.min(pageStart + PAGE_SIZE, totalRows));

/** Prepared-row indices for the current page. */
const currentPageIndices = $derived.by((): number[] => {
  if (isSelection) {
    if (!selectedIndices) return [];
    if (sortedAll) {
      // Filtered + sorted: iterate sortedAll in order and pick selected ones.
      const selSet = new Set(Array.from(selectedIndices));
      const filtered: number[] = [];
      for (let i = 0; i < sortedAll.length && filtered.length < pageEnd; i++) {
        if (selSet.has(sortedAll[i])) filtered.push(sortedAll[i]);
      }
      return filtered.slice(pageStart, pageEnd);
    }
    return Array.from(selectedIndices.subarray(pageStart, pageEnd));
  }
  if (isShowNeighbors) {
    return showNeighborRows.slice(pageStart, pageEnd).map((r) => r.prepIdx);
  }
  // Hover neighborhood mode.
  return neighborRows.slice(pageStart, pageEnd).map((r) => r.prepIdx);
});

// ---- Header text ------------------------------------------------------------
function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}

const headerTitle = $derived.by(() => {
  if (isSelection) return `${formatCount(atlas.selectedCount)} selected rows`;
  if (isShowNeighbors) {
    const ns = atlas.neighborState!;
    if (ns.loading) return `Loading neighbors of ${ns.rowLabel}…`;
    return `Neighbors of ${ns.rowLabel}`;
  }
  if (neighborRows.length > 0) return 'Neighborhood';
  return neighborAnchorPrepIdx !== null ? 'Loading neighbors…' : 'No selection';
});

// ---- Neighbor space toggle (Features / Map) -----------------------------------
const neighborSpace = $derived(atlas.view.neighborSpace ?? 'features');
/** The toggle shows whenever the panel lists neighbors (Show neighbors or the hover neighborhood). */
const showSpaceToggle = $derived(!isSelection && (isShowNeighbors || neighborAnchorPrepIdx !== null));

function setNeighborSpace(space: 'features' | 'map'): void {
  if (space === neighborSpace) return;
  atlas.setView({ neighborSpace: space });
  // Show neighbors keeps its point and k; recompute in the new space (the hover neighborhood
  // effect above recomputes on its own).
  const ns = atlas.neighborState;
  if (ns) void showNeighbors(atlas, ns.prepIdx, ns.k);
}

/** In the neighbor views the point itself is row 0 and its neighbors are 1…k; selections count from 1. */
const isNeighborView = $derived(!isSelection);
const firstRowNumber = $derived(isNeighborView ? 0 : 1);

const pageLabel = $derived.by(() => {
  if (totalRows === 0) return '';
  return `${formatCount(pageStart + firstRowNumber)}–${formatCount(pageEnd - 1 + firstRowNumber)} of ${formatCount(totalRows)}`;
});

// ---- Fetch page rows --------------------------------------------------------

/** Post a rows request and register a panel callback. */
function fetchPageRows(indices: number[], columnIndices?: number[]): void {
  if (indices.length === 0) {
    pageValues = new Map();
    return;
  }
  pageLoading = true;
  const seq = ++atlas.hoverRowsSeq;
  atlas.panelRowsPending.set(seq, (vals) => {
    pageValues = vals;
    pageLoading = false;
  });
  vscode.post({
    type: 'rows',
    seq,
    indices,
    columns: columnIndices?.length ? columnIndices : undefined,
  });
}

// Re-fetch whenever the page indices or the panel column set changes.
let lastFetchKey = '';
$effect(() => {
  // For 'all' mode we request all columns (undefined); otherwise we send only
  // the specific column indices that panelColumns resolved to.
  const cols = atlas.tooltipOpts.fieldMode === 'all' ? undefined : panelColumns.map((c) => c.index);
  const key = currentPageIndices.join(',') + '|' + (cols ? cols.join(',') : 'all');
  if (key === lastFetchKey) return;
  lastFetchKey = key;
  fetchPageRows([...currentPageIndices], cols);
});

// ---- Sort -------------------------------------------------------------------

async function setSortColumn(colIndex: number): Promise<void> {
  if (!isSelection) return;
  if (sortColIndex === colIndex) {
    // Cycle: asc → desc → off
    if (!sortDescending) {
      sortDescending = true;
    } else {
      sortColIndex = null;
      sortDescending = false;
      sortedAll = null;
      page = 0;
      return;
    }
  } else {
    sortColIndex = colIndex;
    sortDescending = false;
  }
  sortLoading = true;
  page = 0;
  try {
    const result = await requestSortRows(atlas, 'all', colIndex, sortDescending);
    if (result.total === 0) {
      sortedAll = null;
      return;
    }
    const resp = await fetch(result.file.uri);
    const buf = await resp.arrayBuffer();
    sortedAll = new Uint32Array(buf);
  } catch {
    sortedAll = null;
  } finally {
    sortLoading = false;
  }
}

/** Sort indicator for a column header. */
function sortIndicator(colIndex: number): string {
  if (sortColIndex !== colIndex) return '';
  return sortDescending ? ' ↓' : ' ↑';
}

// ---- Neighborhood -----------------------------------------------------------

// "Hover neighborhood" (old behavior): auto-loads 20 neighbors for the hovered
// or pinned point when nothing is selected and no show-neighbors state is active.

let lastNeighborAnchor = -1;
let lastNeighborSpace: string | undefined;
$effect(() => {
  const anchor = neighborAnchorPrepIdx;
  const space = atlas.view.neighborSpace ?? 'features';
  // If show-neighbors is active, don't auto-load the hover neighborhood.
  if (isSelection || atlas.neighborState !== null) {
    lastNeighborAnchor = -1;
    neighborRows = [];
    return;
  }
  if (anchor === null) {
    neighborRows = [];
    lastNeighborAnchor = -1;
    return;
  }
  if (anchor === lastNeighborAnchor && space === lastNeighborSpace) return;
  lastNeighborAnchor = anchor;
  lastNeighborSpace = space;
  neighborLoading = true;
  requestNeighbors(atlas, anchor, 20)
    .then((r) => {
      if (lastNeighborAnchor !== anchor) return; // stale
      // The point itself first (row 0, distance 0), then its neighbors.
      neighborRows = [
        { prepIdx: anchor, distance: 0 },
        ...r.indices.map((idx, i) => ({ prepIdx: idx, distance: r.distances[i] })),
      ];
      neighborLoading = false;
    })
    .catch(() => {
      if (lastNeighborAnchor !== anchor) return;
      neighborLoading = false;
    });
});

// ---- Reset page when selection / sort changes -------------------------------
let lastSelCount = -1;
$effect(() => {
  void atlas.selectedCount;
  void sortColIndex;
  void sortDescending;
  if (atlas.selectedCount !== lastSelCount) {
    lastSelCount = atlas.selectedCount;
    page = 0;
    sortedAll = null;
    sortColIndex = null;
    sortDescending = false;
  }
});

// ---- Hover row: highlight point on map -------------------------------------
function onRowMouseEnter(prepIdx: number) {
  atlas.rowsPanelHoveredPrepIdx = prepIdx;
  atlas.renderer?.setHoverRing(prepIdx, atlas.pinnedCard?.preparedIdx ?? -1);
}
function onRowMouseLeave() {
  atlas.rowsPanelHoveredPrepIdx = null;
  const pinned = atlas.pinnedCard?.preparedIdx ?? -1;
  atlas.renderer?.setHoverRing(pinned < 0 ? (atlas.pendingHover?.prepIdx ?? -1) : -1, pinned);
}

// ---- Click row: fly to and pin ---------------------------------------------
function onRowClick(prepIdx: number) {
  flyToPrepIdx(atlas, prepIdx);
}

// ---- Keyboard navigation in the table -------------------------------------
let focusedRow = $state(-1);

function onTableKeyDown(e: KeyboardEvent) {
  const n = currentPageIndices.length;
  if (n === 0) return;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    focusedRow = Math.min(focusedRow + 1, n - 1);
    if (focusedRow === n - 1 && pageEnd < totalRows) {
      // Auto-advance page when at the last row.
    }
    scrollToFocused();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    focusedRow = Math.max(focusedRow - 1, 0);
    scrollToFocused();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (focusedRow >= 0 && focusedRow < n) {
      onRowClick(currentPageIndices[focusedRow]);
    }
  }
}

function scrollToFocused() {
  void tick().then(() => {
    tableBodyEl?.querySelector<HTMLElement>(`tr[data-focused='true']`)?.scrollIntoView({ block: 'nearest' });
  });
}

// ---- Scroll panel to hovered point -----------------------------------------
// When the user hovers a point on the map that is in the current page, scroll
// the panel to that row.  atlas.mapHoverPrepIdx is updated synchronously from
// hover.ts so this effect fires on every new hover.
$effect(() => {
  const prepIdx = atlas.mapHoverPrepIdx;
  if (prepIdx === null || prepIdx < 0) return;
  const idx = currentPageIndices.indexOf(prepIdx);
  if (idx < 0) return;
  void tick().then(() => {
    tableBodyEl?.querySelectorAll('tr')[idx]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  });
});

// ---- Publish combined loading state to atlas --------------------------------
// Tests and other components can read atlas.rowsPanelLoading to know when
// the panel has settled (sort + page fetch + neighbor fetch all done).
$effect(() => {
  atlas.rowsPanelLoading = sortLoading || pageLoading || neighborLoading;
});

// ---- Toggle collapsed -------------------------------------------------------
function toggleCollapsed() {
  atlas.ui = { ...atlas.ui, rowsPanelCollapsed: !collapsed };
}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="rows-panel"
  class:rp-collapsed={collapsed}
  style:height="{panelH}px"
  aria-label="Rows panel"
  role="region"
>
  <!-- Resize handle (drag up to enlarge); hidden in 3D -->
  {#if !collapsed && !disabled3D}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="rp-resize"
      title="Drag to resize"
      role="separator"
      aria-orientation="horizontal"
      onpointerdown={onResizeStart}
      onpointermove={onResizeMove}
      onpointerup={onResizeEnd}
      onpointercancel={onResizeEnd}
    ></div>
  {/if}

  <!-- Header -->
  <div class="rp-header">
    <div class="rp-title-row">
      <span class="rp-title">{headerTitle}</span>
      {#if !collapsed && pageLabel}
        <span class="rp-pager">{pageLabel}</span>
      {/if}
      {#if !collapsed && showSpaceToggle}
        <span class="rp-space" role="radiogroup" aria-label="Measure neighbors in">
          <button
            class="rp-space-btn"
            class:active={neighborSpace === 'features'}
            role="radio"
            aria-checked={neighborSpace === 'features'}
            title="Nearest in the prepared feature space (what UMAP lays out)"
            onclick={() => setNeighborSpace('features')}>Features</button
          >
          <button
            class="rp-space-btn"
            class:active={neighborSpace === 'map'}
            role="radio"
            aria-checked={neighborSpace === 'map'}
            title="Nearest by position on the map"
            onclick={() => setNeighborSpace('map')}>Map</button
          >
          <Info id="rowsPanel.neighborSpace" />
        </span>
      {/if}
    </div>
    <div class="rp-actions">
      {#if !collapsed && !disabled3D}
        <!-- Previous page -->
        <button
          class="rp-btn"
          title="Previous page"
          disabled={page === 0}
          onclick={() => { page--; focusedRow = -1; }}
          aria-label="Previous page"
        >
          <span class="codicon codicon-chevron-left" aria-hidden="true"></span>
        </button>
        <!-- Next page -->
        <button
          class="rp-btn"
          title="Next page"
          disabled={pageEnd >= totalRows}
          onclick={() => { page++; focusedRow = -1; }}
          aria-label="Next page"
        >
          <span class="codicon codicon-chevron-right" aria-hidden="true"></span>
        </button>
      {/if}
      <!-- Collapse / expand -->
      <button
        class="rp-btn"
        title={collapsed ? 'Expand rows panel' : 'Collapse rows panel'}
        onclick={toggleCollapsed}
        aria-label={collapsed ? 'Expand rows panel' : 'Collapse rows panel'}
      >
        <span
          class="codicon {collapsed ? 'codicon-chevron-up' : 'codicon-chevron-down'}"
          aria-hidden="true"
        ></span>
      </button>
    </div>
  </div>

  <!-- Table body (hidden when collapsed or in 3D mode) -->
  {#if !collapsed}
    <div
      class="rp-body"
      id="rows-panel-body"
      tabindex="-1"
      onkeydown={onTableKeyDown}
      role="grid"
      aria-label="Rows table"
    >
      {#if disabled3D}
        <div class="rp-empty">Available in 2D.</div>
      {:else if pageLoading || sortLoading || neighborLoading || (isShowNeighbors && atlas.neighborState?.loading)}
        <div class="rp-loading">Loading…</div>
      {:else if currentPageIndices.length === 0}
        <div class="rp-empty">
          {#if isShowNeighbors}
            No neighbors found.
          {:else if !isSelection && neighborAnchorPrepIdx === null}
            Hover a point or draw a lasso to see rows.
          {:else if isSelection && atlas.selectedCount === 0}
            No rows selected.
          {:else}
            No rows on this page.
          {/if}
        </div>
      {:else}
        <table class="rp-table">
          <thead>
            <tr>
              <th class="rp-th rp-th-num">#</th>
              {#if isShowNeighbors}
                <th class="rp-th rp-th-dist" title={neighborSpace === 'map' ? 'Distance on the map' : 'Distance in feature space'}>Dist.</th>
              {/if}
              {#each panelColumns.slice(0, isShowNeighbors ? 9 : 10) as col}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <th
                  class="rp-th"
                  class:rp-th-sortable={isSelection}
                  class:rp-th-sorted={sortColIndex === col.index}
                  onclick={() => isSelection && setSortColumn(col.index)}
                  title={isSelection ? `Sort by ${col.name}` : col.name}
                  role={isSelection ? 'columnheader' : undefined}
                  aria-sort={sortColIndex === col.index ? (sortDescending ? 'descending' : 'ascending') : undefined}
                >
                  {col.name}{sortIndicator(col.index)}
                </th>
              {/each}
            </tr>
          </thead>
          <tbody bind:this={tableBodyEl}>
            {#each currentPageIndices as prepIdx, i}
              {@const vals = pageValues.get(prepIdx) ?? []}
              {@const isFocused = focusedRow === i}
              {@const isHovered = atlas.pendingHover?.prepIdx === prepIdx}
              {@const globalI = pageStart + i}
              {@const nbRow = isShowNeighbors ? showNeighborRows[globalI] : null}
              {@const isQueryRow = isNeighborView && globalI === 0}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <tr
                class="rp-row"
                class:rp-row-focused={isFocused}
                class:rp-row-hovered={isHovered}
                class:rp-row-query={isQueryRow}
                data-focused={isFocused ? 'true' : undefined}
                data-prepidx={prepIdx}
                tabindex="0"
                onmouseenter={() => onRowMouseEnter(prepIdx)}
                onmouseleave={onRowMouseLeave}
                onclick={() => onRowClick(prepIdx)}
                onfocus={() => { focusedRow = i; onRowMouseEnter(prepIdx); }}
                onblur={onRowMouseLeave}
                aria-label="Row {globalI + firstRowNumber}{isQueryRow ? ' (this point)' : ''}"
              >
                <td class="rp-td rp-td-num">{formatCount(globalI + firstRowNumber)}</td>
                {#if isShowNeighbors}
                  <td class="rp-td rp-td-dist" title={isQueryRow ? 'Pinned row' : String(nbRow?.distance ?? '')}>
                    {isQueryRow ? '—' : (nbRow?.distance != null ? nbRow.distance.toFixed(4) : '')}
                  </td>
                {/if}
                {#each panelColumns.slice(0, isShowNeighbors ? 9 : 10) as col}
                  {@const val = vals.find(([k]) => k === col.name)?.[1] ?? ''}
                  <td class="rp-td" title={val}>{val}</td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>
  {/if}
</div>

<style>
/* ── M1: rows panel ── */
.rows-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  background: var(--panel);
  border-top: 1px solid var(--border);
  overflow: hidden;
  transition: none;
}
.rows-panel.rp-collapsed {
  overflow: visible;
}

/* Resize handle at the very top of the panel (drag upward to enlarge). */
.rp-resize {
  position: absolute;
  top: -3px;
  left: 0;
  right: 0;
  height: 6px;
  cursor: ns-resize;
  z-index: 10;
  background: transparent;
}
.rp-resize:hover {
  background: var(--accent);
  opacity: 0.4;
}

/* Header bar: title + pager + buttons. */
.rp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 8px;
  height: 28px;
  min-height: 28px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border);
  background: var(--action-bar-bg);
}
.rows-panel.rp-collapsed .rp-header {
  border-bottom: none;
}
.rp-title-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  overflow: hidden;
  flex: 1;
  min-width: 0;
}
.rp-title {
  font-weight: 600;
  font-size: 0.85em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--fg);
}
.rp-space {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  margin-left: 4px;
  padding: 1px;
  background: var(--toggle-bg);
  border: 1px solid var(--toggle-border);
  border-radius: 4px;
}
.rp-space-btn {
  padding: 0 6px;
  height: 18px;
  font-size: 0.75em;
  font-weight: 500;
  border: 1px solid transparent;
  border-radius: 3px;
  background: none;
  color: var(--action-bar-fg);
  cursor: pointer;
  white-space: nowrap;
}
.rp-space-btn:hover:not(.active) {
  background: var(--action-bar-hover);
}
.rp-space-btn.active {
  background: var(--toggle-active-bg);
  border-color: var(--toggle-active-border);
  color: var(--toggle-active-fg);
}
.rp-pager {
  font-size: 0.8em;
  color: var(--muted);
  white-space: nowrap;
}
.rp-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.rp-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  background: none;
  border: none;
  border-radius: 3px;
  color: var(--action-bar-fg);
  cursor: pointer;
  opacity: 0.75;
}
.rp-btn:hover:not(:disabled) {
  background: var(--action-bar-hover);
  opacity: 1;
}
.rp-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

/* Scrollable body */
.rp-body {
  flex: 1;
  overflow-y: auto;
  overflow-x: auto;
  min-height: 0;
  outline: none;
}
.rp-loading, .rp-empty {
  padding: 20px 16px;
  color: var(--muted);
  font-size: 0.85em;
  text-align: center;
}

/* Table */
.rp-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.82em;
  table-layout: fixed;
}
.rp-th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--panel);
  padding: 4px 8px;
  text-align: left;
  font-weight: 600;
  color: var(--muted);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
}
.rp-th-num {
  width: 54px;
  min-width: 54px;
}
.rp-th-sortable {
  cursor: pointer;
}
.rp-th-sortable:hover {
  color: var(--fg);
}
.rp-th-sorted {
  color: var(--accent);
}
.rp-td {
  padding: 3px 8px;
  color: var(--fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 220px;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 50%, transparent);
}
.rp-td-num {
  color: var(--muted);
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.rp-row {
  cursor: pointer;
}
.rp-row:hover, .rp-row:focus-visible {
  background: var(--action-bar-hover);
  outline: none;
}
.rp-row.rp-row-focused {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.rp-row.rp-row-hovered > .rp-td {
  color: var(--accent);
}

/* ── M3.2: neighbor highlight rows in the rows panel ── */
.rp-th-dist {
  color: var(--muted);
  font-weight: normal;
  font-variant-numeric: tabular-nums;
  text-align: right;
  min-width: 56px;
}
.rp-td-dist {
  color: var(--muted);
  font-variant-numeric: tabular-nums;
  text-align: right;
  font-size: 0.9em;
}
.rp-row.rp-row-query {
  background: color-mix(in srgb, var(--vscode-editorInfo-foreground, #3794ff) 10%, transparent);
  font-weight: 500;
}
.rp-row.rp-row-query > .rp-td {
  color: var(--vscode-editorInfo-foreground, #3794ff);
}
</style>
