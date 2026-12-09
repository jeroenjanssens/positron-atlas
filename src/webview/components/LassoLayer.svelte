<script lang="ts">
import { onMount } from 'svelte';
import type { Atlas } from '../atlas.svelte';
import type { SelectMode } from '../select/lasso';
import type { LassoMode } from '../atlas/types';
import { markEscConsumed } from '../input/dispatcher';

let { atlas }: { atlas: Atlas } = $props();

let el = $state<SVGSVGElement>();
let points = $state<[number, number][]>([]);
let drawing = $state(false);
// Shift or Alt held: the lasso is available with the pan tool too.
let modifier = $state(false);
const active = $derived(atlas.tool === 'lasso' || modifier || drawing);

/** Current base mode from persisted UI state (defaults to 'replace'). */
const baseMode = $derived<LassoMode>(atlas.ui.lassoMode ?? 'replace');

/** Effective mode for the current gesture (may be overridden by Shift/Alt). */
let gestureMode = $state<SelectMode>('replace');

function onKey(e: KeyboardEvent) {
  // Track Shift/Alt modifier for the lasso-with-pan-tool shortcut.
  modifier = e.shiftKey || e.altKey;
}

onMount(() => {
  // Capture-phase listener so this fires before the dispatcher's bubble-phase handler.
  // When a lasso draw is in progress, Escape cancels it and stops propagation so the
  // dispatcher never fires select.esc for that press.
  function onEscCapture(e: KeyboardEvent): void {
    if (e.type !== 'keydown' || e.key !== 'Escape') return;
    const target = e.target as HTMLElement | null;
    if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
    if (drawing) {
      e.stopImmediatePropagation();
      e.preventDefault();
      markEscConsumed();
      drawing = false;
      points = [];
      atlas.setLassoBounds(null);
    }
    // When not drawing, let the event propagate so the dispatcher handles it via select.esc.
  }
  window.addEventListener('keydown', onEscCapture, { capture: true });
  return () => window.removeEventListener('keydown', onEscCapture, { capture: true });
});

function local(e: PointerEvent): [number, number] {
  const r = el!.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

function down(e: PointerEvent) {
  if (e.button !== 0) return;
  e.preventDefault();
  el!.setPointerCapture(e.pointerId);
  // Shift/Alt are temporary overrides; they don't change the stored mode.
  gestureMode = e.altKey ? 'remove' : e.shiftKey ? 'add' : baseMode;
  drawing = true;
  points = [local(e)];
}

function move(e: PointerEvent) {
  if (!drawing) return;
  const p = local(e);
  const last = points[points.length - 1];
  if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) {
    points = [...points, p];
    // Update live lasso bounding-box overlay.
    if (points.length >= 2 && atlas.dims !== 3) atlas.setLassoBounds(points);
  }
}

function up() {
  if (!drawing) return;
  drawing = false;
  atlas.setLassoBounds(null); // remove preview box
  if (points.length >= 3) atlas.applyLasso(points, gestureMode);
  points = [];
}
</script>

<svelte:window onkeydown={onKey} onkeyup={onKey} onblur={() => (modifier = false)} />

{#if active}
  <svg
    bind:this={el}
    class="lasso-layer"
    class:remove={gestureMode === 'remove' && drawing}
    class:intersect={gestureMode === 'intersect' && drawing}
    role="application"
    aria-label="Lasso selection: drag around points to select them"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={() => { drawing = false; points = []; atlas.setLassoBounds(null); }}
  >
    {#if points.length > 1}
      <polygon points={points.map((p) => p.join(',')).join(' ')} />
    {/if}
  </svg>
{/if}
