<script lang="ts">
/**
 * A small histogram with a drag-to-brush range selector.
 * Uses SVG; bins and edges come from atlas.histData.
 *
 * Drag stability improvements (C2):
 *   - Pointer Events + setPointerCapture so drags that leave the element
 *     still track and release correctly.
 *   - New range is computed from drag-start state + total delta, never
 *     incrementally, so there is no accumulated drift.
 *   - Explicit ±6 px hit zones with nearest-handle logic for narrow ranges.
 *   - Escape cancels an in-progress drag.
 *   - rAF-throttled updates during the drag; final commit on pointerup.
 *
 * Cursors (C1):
 *   - ew-resize  — left or right handle hit zone
 *   - grab       — inside the selection (to move it)
 *   - grabbing   — while moving the selection
 *   - crosshair  — outside the selection (to start a new range)
 *
 * Edge-shrink (C3):
 *   Moving the selection past a data-range edge clamps the far side while
 *   the near side keeps moving, so the visible range shrinks.
 */
import { onMount } from 'svelte';
import type { Atlas } from '../atlas.svelte';
import {
  detectZone,
  computeDragRange,
  ZONE_CURSOR,
  HIT_PX,
  HIT_PX_TOUCH,
  type DragStart,
  type DragZone,
} from '../atlas/histBrush';
import { markEscConsumed } from '../input/dispatcher';

let { atlas }: { atlas: Atlas } = $props();

const W = 240;
const H = 56;
const PAD_L = 2;
const PAD_R = 2;
const PAD_T = 4;
const PAD_B = 16;
const IW = W - PAD_L - PAD_R;
const IH = H - PAD_T - PAD_B;

const data = $derived(atlas.histData);
const filter = $derived(atlas.histFilter);

const maxCount = $derived(data ? Math.max(1, ...data.counts) : 1);
const edges = $derived(data?.edges ?? [0, 1]);
const lo = $derived(edges[0]);
const hi = $derived(edges[edges.length - 1]);
const span = $derived(hi > lo ? hi - lo : 1);

function toPixel(v: number): number {
  return PAD_L + ((v - lo) / span) * IW;
}

function fromPixel(px: number): number {
  return lo + ((px - PAD_L) / IW) * span;
}

const rects = $derived(
  data
    ? data.counts.map((count, i) => {
        const x = toPixel(edges[i]);
        const x2 = toPixel(edges[i + 1]);
        const h = (count / maxCount) * IH;
        return { x, w: Math.max(0.5, x2 - x - 0.5), y: PAD_T + IH - h, h };
      })
    : [],
);

const [rangeLoX, rangeHiX] = $derived.by(() => {
  if (!filter) return [PAD_L, PAD_L + IW];
  return [toPixel(filter.range[0]), toPixel(filter.range[1])];
});

// Label values for the brush handles.
const loLabel = $derived(filter ? formatLabel(filter.range[0], data?.isDatetime ?? false) : '');
const hiLabel = $derived(filter ? formatLabel(filter.range[1], data?.isDatetime ?? false) : '');

function formatLabel(v: number, isDate: boolean): string {
  if (isDate) {
    const d = new Date(v);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  if (Math.abs(v) >= 1000 || (v !== 0 && Math.abs(v) < 0.01)) {
    return v.toExponential(2);
  }
  return v.toPrecision(3).replace(/\.?0+$/, '');
}

// ---- drag state ---------------------------------------------------------------

/** Zone under pointer (hover, without button down). Updated on pointermove. */
let hoverZone = $state<DragZone | null>(null);

/** Active drag (null when idle). */
let dragState = $state<DragStart | null>(null);

/** True while a pointer button is pressed (for grabbing cursor). */
let isDragging = $state(false);

/** Saved range to restore on Escape. */
let savedRange = $state<[number, number] | null>(null);

/** rAF handle — prevents redundant updates while pointer moves fast. */
let rafId = 0;

/** Reference to the SVG element (for getBoundingClientRect). */
let svgEl: SVGSVGElement | undefined = $state(undefined);

/** Convert a PointerEvent clientX to SVG coordinates. */
function clientToSvgX(clientX: number): number {
  if (!svgEl) return 0;
  const rect = svgEl.getBoundingClientRect();
  return ((clientX - rect.left) / rect.width) * W;
}

/** Convert a PointerEvent to an SVG pixel x. */
function pointerSvgX(e: PointerEvent): number {
  return clientToSvgX(e.clientX);
}

/** Detect zone under a pointer event (uses larger hit zone for touch). */
function zoneAt(svgX: number): DragZone {
  if (!filter) return 'new';
  const hitPx = 'ontouchstart' in window ? HIT_PX_TOUCH : HIT_PX;
  return detectZone(svgX, rangeLoX, rangeHiX, hitPx);
}

// ---- cursor ------------------------------------------------------------------

/**
 * The cursor to show on the SVG at any given moment.
 * During a drag the cursor reflects what that drag is doing:
 *   - 'move' drag → 'grabbing'
 *   - handle drag → 'ew-resize'
 *   - 'new' drag  → 'crosshair'
 * When idle, the cursor reflects the hovered zone.
 */
const cursor = $derived.by((): string => {
  if (isDragging && dragState) {
    if (dragState.zone === 'move') return 'grabbing';
    return ZONE_CURSOR[dragState.zone]; // 'ew-resize' or 'crosshair'
  }
  if (hoverZone) return ZONE_CURSOR[hoverZone];
  return 'default';
});

// ---- handle highlight --------------------------------------------------------

/** Which handle to visually highlight (shown thicker on hover/drag). */
const highlightLo = $derived(hoverZone === 'lo' || (isDragging && dragState?.zone === 'lo'));
const highlightHi = $derived(hoverZone === 'hi' || (isDragging && dragState?.zone === 'hi'));

// ---- pointer events ----------------------------------------------------------

function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0) return;
  e.preventDefault();

  const svgX = pointerSvgX(e);
  const zone = zoneAt(svgX);

  // Capture the pointer so we keep receiving events even if the pointer
  // leaves the SVG element or the webview window.
  // The try/catch lets synthetic test events (which have no active pointer id)
  // still exercise the drag logic without crashing.
  try {
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
  } catch {
    // synthetic event — capture not available; real drags always succeed
  }

  savedRange = filter ? [filter.range[0], filter.range[1]] : null;
  dragState = {
    zone,
    startVal: fromPixel(svgX),
    startLo: filter?.range[0] ?? lo,
    startHi: filter?.range[1] ?? hi,
    dataLo: lo,
    dataHi: hi,
  };
  isDragging = true;

  // Apply the initial range if creating a new one (zone === 'new').
  if (zone === 'new') {
    const [newLo, newHi] = computeDragRange(dragState, fromPixel(svgX));
    atlas.setHistRange([newLo, newHi]);
  }
}

function onPointerMove(e: PointerEvent): void {
  const svgX = pointerSvgX(e);

  if (!isDragging || !dragState) {
    // Idle hover — update the zone for cursor changes.
    hoverZone = filter ? zoneAt(svgX) : 'new';
    return;
  }

  // rAF throttle: skip if a frame is already scheduled.
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    if (!dragState) return;
    const curX = clientToSvgX(e.clientX);
    const curVal = fromPixel(curX);
    const [newLo, newHi] = computeDragRange(dragState, curVal);
    atlas.setHistRange([newLo, newHi]);
  });
}

function onPointerUp(e: PointerEvent): void {
  if (!isDragging || !dragState) return;

  // Cancel any pending rAF and do a final synchronous commit.
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  const svgX = pointerSvgX(e);
  const curVal = fromPixel(svgX);
  const [newLo, newHi] = computeDragRange(dragState, curVal);

  // Commit only a meaningful range (zero-width click with no movement → keep old range).
  if (newLo < newHi || dragState.zone !== 'new') {
    atlas.setHistRange([newLo, newHi]);
  }

  isDragging = false;
  dragState = null;
  savedRange = null;
  // Update hover zone immediately without waiting for the next pointermove.
  hoverZone = filter ? zoneAt(svgX) : 'new';
}

function onPointerLeave(): void {
  if (!isDragging) hoverZone = null;
}

onMount(() => {
  // Capture-phase listener so this fires BEFORE the dispatcher's bubble-phase handler.
  // When a drag is in progress, Escape cancels it and stops the event from propagating,
  // so the dispatcher never sees it and select.esc is not dispatched.
  // markEscConsumed() additionally blocks the VS Code keybinding's async select.esc
  // message that may arrive after the DOM event is already handled.
  function onEscCapture(e: KeyboardEvent): void {
    if (e.key === 'Escape' && isDragging && savedRange) {
      e.stopImmediatePropagation();
      e.preventDefault();
      markEscConsumed();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      atlas.setHistRange(savedRange);
      isDragging = false;
      dragState = null;
      savedRange = null;
      hoverZone = null;
    }
  }
  window.addEventListener('keydown', onEscCapture, { capture: true });
  return () => window.removeEventListener('keydown', onEscCapture, { capture: true });
});
</script>

<div class="hist-wrap">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <svg
    bind:this={svgEl}
    viewBox="0 0 {W} {H}"
    width="100%"
    role="img"
    aria-label="Histogram brush filter"
    style="display:block; cursor:{cursor}; touch-action:none"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onpointerleave={onPointerLeave}
  >
    <!-- Selection band, under the bars so it never darkens the selected ones -->
    {#if filter}
      <rect
        role="presentation"
        x={rangeLoX} y={PAD_T}
        width={Math.max(0, rangeHiX - rangeLoX)} height={IH}
        class="brush-fill"
      />
    {/if}

    <!-- Bars: inside the selection at full strength, outside it faded -->
    {#each rects as r (r.x)}
      <rect
        x={r.x} y={r.y} width={r.w} height={r.h}
        class="bar"
        class:bar-out={filter && (r.x + r.w / 2 < rangeLoX || r.x + r.w / 2 > rangeHiX)}
      />
    {/each}

    <!-- Brush handles and labels -->
    {#if filter}
      <!-- Lo handle — thicker when hovered or active -->
      <line
        x1={rangeLoX} y1={PAD_T} x2={rangeLoX} y2={PAD_T + IH}
        class="handle"
        class:handle-active={highlightLo}
      />
      <!-- Hi handle — thicker when hovered or active -->
      <line
        x1={rangeHiX} y1={PAD_T} x2={rangeHiX} y2={PAD_T + IH}
        class="handle"
        class:handle-active={highlightHi}
      />
      <!-- Labels -->
      <text x={rangeLoX} y={H - 2} class="label label-lo">{loLabel}</text>
      <text x={rangeHiX} y={H - 2} class="label label-hi">{hiLabel}</text>
    {/if}

    <!-- Axes baseline -->
    <line x1={PAD_L} y1={PAD_T + IH} x2={PAD_L + IW} y2={PAD_T + IH} class="axis" />
  </svg>
</div>

<style>
  .hist-wrap {
    position: relative;
    margin: 4px 0;
  }
  .bar {
    fill: var(--vscode-charts-blue, #4e79a7);
    opacity: 0.9;
  }
  /* Bars outside the selected range: the points they hold are filtered out. */
  .bar-out {
    opacity: 0.25;
  }
  .brush-fill {
    fill: var(--vscode-charts-blue, #4e79a7);
    opacity: 0.12;
  }
  .handle {
    stroke: var(--vscode-focusBorder, #0078d4);
    stroke-width: 1.5;
    transition: stroke-width 0.1s;
  }
  .handle-active {
    stroke-width: 3;
  }
  .axis {
    stroke: var(--vscode-editorWidget-border, #aaa);
    stroke-width: 0.5;
  }
  .label {
    font-size: 8px;
    fill: var(--vscode-editor-foreground, #333);
  }
  .label-lo {
    text-anchor: start;
  }
  .label-hi {
    text-anchor: end;
  }
</style>
