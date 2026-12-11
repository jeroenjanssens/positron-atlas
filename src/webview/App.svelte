<script lang="ts">
import { onMount } from 'svelte';
import { Atlas } from './atlas.svelte';
import Controls from './components/Controls.svelte';
import Legend from './components/Legend.svelte';
import PlotToolbar from './components/PlotToolbar.svelte';
import LassoLayer from './components/LassoLayer.svelte';
import BrushLayer from './components/BrushLayer.svelte';
import ShapeLayer from './components/ShapeLayer.svelte';
import PixelImage from './components/PixelImage.svelte';
import HoverCard from './components/HoverCard.svelte';
import TitleOverlay from './components/TitleOverlay.svelte';
import AnnotationOverlay from './components/AnnotationOverlay.svelte';
import AroundLabelsOverlay from './components/AroundLabelsOverlay.svelte';
import CheatSheet from './components/CheatSheet.svelte';
import NavHint from './components/NavHint.svelte';
import GizmoOverlay from './components/GizmoOverlay.svelte';
import EmptyState from './components/EmptyState.svelte';
import ProgressChip from './components/ProgressChip.svelte';
import FilterChips, { hasActiveChips } from './components/FilterChips.svelte';
import SidebarResizer from './components/SidebarResizer.svelte';
import MapQuickPanel from './components/MapQuickPanel.svelte';
import RowsPanel from './components/RowsPanel.svelte';
import type { LassoMode } from './atlas/types';
import { formatCount, formatSeconds, placeTooltip, resolveInvert } from './logic';

const LASSO_MODES: { value: LassoMode; label: string; title: string }[] = [
  { value: 'replace', label: 'Replace', title: 'Replace selection' },
  { value: 'add',     label: 'Add',     title: 'Add to selection (Shift)' },
  { value: 'remove',  label: 'Remove',  title: 'Remove from selection (Alt)' },
  { value: 'intersect', label: 'Intersect', title: 'Intersect with selection' },
];
import SearchBox from './components/SearchBox.svelte';
import { vscode } from './vscode';
import { gridViewRects, panelCount, panelTitle, GRID_TOP_BAND_PX } from './atlas/grid';

const atlas = new Atlas();
// Exposed for end-to-end tests (test/e2e).
// biome-ignore lint/suspicious/noExplicitAny: window extension for E2E test harness; __atlas is not in TypeScript lib DOM types
(window as any).__atlas = atlas;
let plot: HTMLDivElement;
let mainW = $state(0);
let mainH = $state(0);
let plotH = $state(0);
/** Height of the title overlay block (0 when no title is set). */
let titleH = $state(0);
/** Whether any filter chip is currently active (to shift the search box down). */
const anyFilterActive = $derived(hasActiveChips(atlas));
/**
 * Top offset for the Search box (px). When a title overlay is active it
 * starts at 36 px inside .plot and needs to be cleared by 8 px; when filter
 * chips are showing the chips occupy top 44–70 px so the search box shifts
 * to 74 px; otherwise the default 44 px (below the toolbar) is used.
 */
const searchTop = $derived(titleH > 0 ? 36 + titleH + 8 : anyFilterActive ? 74 : 44);
let ttW = $state(0);
let ttH = $state(0);
// Keep the tooltip inside the plot: flip to the other side of the cursor near the edges.
const ttPos = $derived.by(() => {
  const t = atlas.tooltip;
  if (!t) return { left: 0, top: 0 };
  return { left: placeTooltip(t.x, ttW, mainW), top: placeTooltip(t.y, ttH, mainH - 24) };
});
let collapsed = $state(false);

/** Sidebar width in pixels, resolved from atlas.ui.sidebarWidth with a 300 px default. */
const sidebarWidth = $derived(atlas.ui.sidebarWidth ?? 300);

onMount(() => {
  atlas.attach(plot);
  return () => atlas.destroy();
});

// Ensure the renderer's neighbor indices are always cleared when neighborState is set
// to null directly (e.g. by test harness: `a.neighborState = null`), bypassing
// clearNeighbors(). clearNeighbors() also calls setNeighborIndices([]), so there is
// harmless redundancy on the normal clear path.
$effect(() => {
  if (atlas.neighborState === null) {
    atlas.renderer?.setNeighborIndices([]);
  }
});

// Persist settings (debounced) so the tab can be restored.
let persistTimer: ReturnType<typeof setTimeout> | undefined;
$effect(() => {
  JSON.stringify([
    atlas.prepare,
    atlas.umap,
    atlas.refinePlacement,
    atlas.view,
    atlas.colorColumn,
    atlas.ui,
    atlas.labels,
    atlas.tooltipOpts,
    atlas.hiddenCategories,
    atlas.loadImagesFromUrls,
    atlas.titleOverlay,
    atlas.annotations,
    atlas.annotateIdColumn,
    atlas.grid,
  ]);
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => atlas.variable && atlas.persist(), 400);
});

// Escape handling (pinnedCard, cheatSheet, selection, filters) is dispatched via
// select.esc in dispatcher.ts (VS Code keybinding in Positron; handleKey in browser).
// A direct DOM Escape handler here races with the VS Code keybinding: it would run
// synchronously on keydown, leaving pinnedCard=null before select.esc arrives, so
// select.esc would see no pinnedCard and clear the selection instead.

// Track whether the webview has keyboard focus so the host can set/clear the
// positronAtlas.webviewFocused context key.
//
// Rules:
//   - webviewFocused = true when the VS Code panel has focus AND no text input
//     inside the webview is active (search box, font picker, annotation editing).
//   - webviewFocused = false on panel blur OR when a text INPUT/TEXTAREA/
//     contentEditable within the webview receives focus.
//
// We track this with two layers:
//   1. window.onfocus / window.onblur for the panel-level focus state.
//   2. document.onfocusin / document.onfocusout to detect text-input focus.

let panelFocused = false;
let textInputFocused = false;

function updateFocusContext() {
  const focused = panelFocused && !textInputFocused;
  vscode.post({ type: focused ? 'webviewFocused' : 'webviewBlurred' });
}

function onWindowFocus() {
  panelFocused = true;
  updateFocusContext();
}

function onWindowBlur() {
  panelFocused = false;
  updateFocusContext();
}

function onDocumentFocusIn(e: FocusEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return;
  const tag = t.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || t.isContentEditable) {
    textInputFocused = true;
    updateFocusContext();
  }
}

function onDocumentFocusOut(e: FocusEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return;
  const tag = t.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || t.isContentEditable) {
    textInputFocused = false;
    updateFocusContext();
  }
}

const statusText = $derived.by(() => {
  if (atlas.phase === 'loading') return 'Connecting to the kernel…';
  if (atlas.phase === 'preparing') {
    const s = atlas.kernelStatus;
    return s?.message || `Preparing data… ${Math.round((s?.progress ?? 0) * 100)}%`;
  }
  if (atlas.phase === 'embedding' && atlas.umapProgress) {
    const u = atlas.umapProgress;
    if (u.stage === 'paused') return `Paused at epoch ${u.epoch}/${u.total}`;
    return u.stage === 'optimizing'
      ? `Optimizing layout: epoch ${u.epoch}/${u.total}`
      : `Building neighbor graph (${u.stage}) ${Math.round(u.progress * 100)}%`;
  }
  if (atlas.projection === 'running')
    return atlas.kernelStatus?.message || `Placing rows… ${Math.round(atlas.projectProgress * 100)}%`;
  return '';
});
const progress = $derived.by(() => {
  if (atlas.phase === 'preparing') return atlas.kernelStatus?.progress ?? 0;
  if (atlas.phase === 'embedding' && atlas.umapProgress) {
    const u = atlas.umapProgress;
    return u.stage === 'optimizing' || u.stage === 'paused' ? u.epoch / Math.max(1, u.total) : u.progress;
  }
  if (atlas.projection === 'running') return atlas.projectProgress;
  return null;
});
const summary = $derived.by(() => {
  const p = atlas.prepared;
  if (!p) return '';
  const parts = [`${formatCount(p.nKept)} rows`];
  if (p.nSampled < p.nRows) parts.push(`sampled from ${formatCount(p.nRows)}`);
  if (p.nDropped) parts.push(`${formatCount(p.nDropped)} dropped (missing)`);
  parts.push(
    `${p.dims} dims${p.explainedVariance ? ` (PCA, ${(p.explainedVariance.reduce((a, b) => a + b, 0) * 100).toFixed(1)}% variance)` : ''}`,
  );
  if (p.needsProjection) {
    parts.push(`UMAP on ${formatCount(p.nAnchors)} anchors${atlas.projection === 'done' ? ', all rows placed' : ''}`);
  }
  const t = atlas.timings;
  const times = [
    t.umap && `UMAP ${formatSeconds(t.umap)}${atlas.layoutEngine ? ` (${atlas.layoutEngine})` : ''}`,
    t.update && `update ${formatSeconds(t.update)}`,
    t.project &&
      `placement ${formatSeconds(t.project)}${atlas.placementBackend === 'rust' ? ' (Rust)' : atlas.placementBackend === 'numpy' ? ' (numpy)' : ''}`,
  ].filter(Boolean);
  if (times.length) parts.push(times.join(', '));
  return parts.join(' · ');
});
</script>

<svelte:window onfocus={onWindowFocus} onblur={onWindowBlur} />
<svelte:document onfocusin={onDocumentFocusIn} onfocusout={onDocumentFocusOut} />

<div class="app" class:collapsed style:--sidebar-width="{collapsed ? 0 : sidebarWidth}px">
  <aside>
    {#if !collapsed}<Controls {atlas} />{/if}
  </aside>
  {#if !collapsed}<SidebarResizer {atlas} />{/if}
  <main bind:clientWidth={mainW} bind:clientHeight={mainH} style:--search-top="{searchTop}px">
    <button class="collapse" title={collapsed ? 'Show controls' : 'Hide controls'} onclick={() => (collapsed = !collapsed)}>{collapsed ? '›' : '‹'}</button>
    <PlotToolbar {atlas} mapWidth={mainW} />
    {#if atlas.tool === 'lasso'}
      <div class="lasso-mode-bar" aria-label="Lasso mode">
        {#each LASSO_MODES as m}
          <button
            class="lasso-mode-btn"
            class:active={(atlas.ui.lassoMode ?? 'replace') === m.value}
            onclick={() => { atlas.ui = { ...atlas.ui, lassoMode: m.value }; }}
            title={m.title}
            aria-pressed={(atlas.ui.lassoMode ?? 'replace') === m.value}
          >{m.label}</button>
        {/each}
      </div>
    {/if}
    <ProgressChip {atlas} />
    {#if atlas.phase === 'ready'}<FilterChips {atlas} />{/if}
    {#if atlas.phase === 'ready'}<SearchBox {atlas} />{/if}
    {#if atlas.phase === 'ready' && !atlas.grid.enabled}<MapQuickPanel {atlas} onShowSidebar={() => { collapsed = false; }} />{/if}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="plot" class:lasso={atlas.tool === 'lasso'} class:annotate={atlas.tool === 'annotate'} bind:this={plot} bind:clientHeight={plotH} style:background={atlas.view.background || null}
      role="application" aria-label="Map plot"
      onclick={(e) => {
        if (atlas.tool === 'annotate') {
          // Ignore clicks that land on overlay elements (callout boxes, leader SVG, title).
          const target = e.target as HTMLElement;
          if (target.closest('.callout') || target.closest('.leader-svg') || target.closest('.title-overlay')) return;
          atlas.handleAnnotateClick();
        } else {
          atlas.onClick(e);
        }
      }}
      onkeydown={(e) => e.key === 'Enter' && (atlas.tool === 'annotate' ? atlas.handleAnnotateClick() : atlas.onClick(e as unknown as MouseEvent))}>
      <!-- Glow is now a deck.gl GPU layer (works in both 2D and 3D). -->
      <LassoLayer {atlas} />
      <GizmoOverlay {atlas} />
      {#if atlas.dims !== 3}<BrushLayer {atlas} />{/if}
      {#if atlas.dims !== 3}<ShapeLayer {atlas} />{/if}
      <TitleOverlay {atlas} bind:overlayH={titleH} />
      {#if atlas.dims !== 3}<AnnotationOverlay {atlas} />{/if}
      <!-- Around-the-map label HTML overlay -->
      {#if atlas.dims !== 3 && (atlas.labels.labelStyle ?? 'over') === 'around' && atlas.aroundLabelGroups}
        <AroundLabelsOverlay {atlas} />
      {/if}
      {#if atlas.grid.enabled}
        <!-- Per-panel titles at bottom-left of each panel, below the data area -->
        {@const rects = gridViewRects(atlas.grid.layout, mainW, plotH, GRID_TOP_BAND_PX)}
        {@const nP = panelCount(atlas.grid.layout)}
        {@const cols = atlas.describe?.columns ?? []}
        {#each atlas.grid.panels.slice(0, nP) as panel, i}
          {@const r = rects[i]}
          <div class="grid-panel-title" style="left:{r.x}px; top:{r.y + r.h - 22}px; width:{r.w}px;">
            {panelTitle(panel, i, atlas.colorColumn, cols)}
          </div>
        {/each}
      {/if}
    </div>
    {#if atlas.phase === 'ready' && !atlas.grid.enabled}<RowsPanel {atlas} />{/if}
    {#if !atlas.grid.enabled}<Legend {atlas} />{/if}
    {#if atlas.cheatSheetVisible}<CheatSheet {atlas} />{/if}
    {#if atlas.showHint && !atlas.cheatSheetVisible}<NavHint {atlas} />{/if}
    <HoverCard {atlas} />
    {#if atlas.tooltip && !atlas.pinnedCard}
      <div class="tooltip" bind:clientWidth={ttW} bind:clientHeight={ttH} style="left:{ttPos.left}px; top:{ttPos.top}px">
        {#if atlas.tooltip.title}
          <div class="tt-title">{atlas.tooltip.title}</div>
        {:else}
          <div class="tt-title">Row {atlas.tooltip.rowLabel ?? formatCount(atlas.tooltip.row)}</div>
        {/if}
        {#if atlas.tooltip.imageUri}
          <img class="pixel-image" class:invert-on={atlas.view.imageInvert === true} class:invert-auto={atlas.view.imageInvert === 'auto'} src={atlas.tooltip.imageUri} alt="Row {atlas.tooltip.rowLabel ?? atlas.tooltip.row}" style="max-width:200px;max-height:150px;object-fit:contain;display:block;margin:2px 0 6px;" />
        {:else if atlas.tooltip.image && atlas.imageShape}
          <PixelImage values={atlas.tooltip.image} width={atlas.imageShape[0]} height={atlas.imageShape[1]} invert={resolveInvert(atlas.view.imageInvert)} />
        {/if}
        {#if atlas.tooltip.values.length}
          <table>
            <tbody>
              {#each atlas.tooltip.values.slice(0, 16) as [k, v]}
                <tr><th>{k}</th><td>{v}</td></tr>
              {/each}
            </tbody>
          </table>
          {#if atlas.tooltip.values.length > 16}<div class="more">+ {atlas.tooltip.values.length - 16} more columns</div>{/if}
        {/if}
        {#if atlas.tooltip.linkValue}
          <div class="tt-link" title={atlas.tooltip.linkValue}>↗ Click to open link</div>
        {/if}
      </div>
    {/if}
    {#if atlas.phase === 'loading' || (atlas.phase === 'preparing' && !atlas.prepared)}
      <div class="center-msg">{statusText}</div>
    {/if}
    {#if atlas.error && atlas.error.fatal && atlas.error.kind && atlas.error.kind !== 'other'}
      <EmptyState {atlas} kind={atlas.error.kind} message={atlas.error.message} />
    {:else if atlas.error}
      <div class="banner" role="alert">
        <span>{atlas.error.message}</span>
        {#if atlas.error.detail}<details><summary>Details</summary><pre>{atlas.error.detail}</pre></details>{/if}
        <span class="banner-actions">
          <button onclick={() => atlas.reload()}>Reload</button>
          {#if !atlas.error.fatal}<button onclick={() => (atlas.error = null)}>Dismiss</button>{/if}
        </span>
      </div>
    {/if}
    {#if atlas.toast}<div class="toast">{atlas.toast}</div>{/if}
    <footer>
      {#if progress !== null}
        <div class="progress"><div class="bar" style="width:{Math.round(progress * 100)}%"></div></div>
      {/if}
      <span class="status">{statusText}</span>
      <span class="summary">{summary}</span>
    </footer>
  </main>
</div>
