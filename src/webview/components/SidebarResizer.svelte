<script lang="ts">
import type { Atlas } from '../atlas.svelte';

let { atlas }: { atlas: Atlas } = $props();

const MIN_W = 240;
const MAX_W = 560;
const DEFAULT_W = 300;

/** Clamp a width to [MIN_W, MAX_W]. */
function clamp(w: number): number {
  return Math.max(MIN_W, Math.min(MAX_W, w));
}

/** Current sidebar width, with fallback to default. */
const width = $derived(atlas.ui.sidebarWidth ?? DEFAULT_W);

function setWidth(w: number) {
  atlas.ui = { ...atlas.ui, sidebarWidth: clamp(w) };
}

// ---- drag handling ----
let dragging = $state(false);
let startX = 0;
let startW = 0;

function onPointerDown(e: PointerEvent) {
  dragging = true;
  startX = e.clientX;
  startW = width;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  e.preventDefault();
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) return;
  setWidth(startW + e.clientX - startX);
}

function onPointerUp() {
  dragging = false;
}

// ---- keyboard handling ----
function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'ArrowRight') {
    setWidth(width + (e.shiftKey ? 20 : 4));
    e.preventDefault();
  } else if (e.key === 'ArrowLeft') {
    setWidth(width - (e.shiftKey ? 20 : 4));
    e.preventDefault();
  } else if (e.key === 'Home') {
    setWidth(MIN_W);
    e.preventDefault();
  } else if (e.key === 'End') {
    setWidth(MAX_W);
    e.preventDefault();
  }
}

function onDblClick() {
  setWidth(DEFAULT_W);
}
</script>

<!-- The separator role is interactive (focusable, keyboard-moveable) when aria-valuenow is set.
     Svelte's accessibility checker doesn't distinguish the interactive form, so we suppress
     the false positives for tabindex and event listeners. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="sidebar-resizer"
  class:dragging
  role="separator"
  aria-label="Sidebar width"
  aria-valuenow={width}
  aria-valuemin={MIN_W}
  aria-valuemax={MAX_W}
  aria-orientation="vertical"
  tabindex="0"
  title="Drag to resize sidebar. Double-click to reset."
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onkeydown={onKeyDown}
  ondblclick={onDblClick}
></div>

<style>
  .sidebar-resizer {
    width: 4px;
    flex: none;
    background: transparent;
    cursor: col-resize;
    position: relative;
    z-index: 10;
    transition: background 0.1s;
    touch-action: none;
    /* Make the hit target wider than the visual indicator */
    margin: 0 -2px;
  }
  .sidebar-resizer::after {
    content: '';
    position: absolute;
    inset: 0 2px;
    background: var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    transition: background 0.1s;
  }
  .sidebar-resizer:hover::after,
  .sidebar-resizer:focus-visible::after,
  .sidebar-resizer.dragging::after {
    background: var(--vscode-focusBorder, #007fd4);
  }
  .sidebar-resizer:focus-visible {
    outline: none;
  }
  .sidebar-resizer:focus-visible::after {
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: 1px;
  }
</style>
