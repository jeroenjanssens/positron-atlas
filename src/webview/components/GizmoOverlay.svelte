<script lang="ts">
/**
 * GizmoOverlay — orientation gizmo in the bottom-left corner of the map pane.
 *
 * Shows X (red), Y (green), Z (blue) axes projected from the current camera
 * orientation, with faded negative-axis stubs.  Clicking an axis end snaps
 * the camera to look along that axis (with a smooth 400 ms transition).
 * Dragging orbits the camera.  Pointer events are stopped from reaching the
 * map so no lasso or pan fires underneath.
 *
 * Works in grid mode (one gizmo for the shared camera, bottom-left of the
 * whole pane) and in the HTML viewer.
 */
import type { ScatterRenderer } from '../render/renderer';

/** Minimal interface shared by Atlas (webview) and the viewer's renderer reference. */
interface GizmoHost {
  dims: 2 | 3;
  view: { show3DGizmo?: boolean };
  renderer: ScatterRenderer | null;
}

let { atlas }: { atlas: GizmoHost } = $props();

// ---- geometry constants ----
const L = 48; // positive axis length (px)
const SIZE = 2 * (L + 14); // canvas square size (px): room for the dots past the axis ends
const C = SIZE / 2; // center
const D = 6; // positive dot radius (px)
const NL = 26; // negative axis length (px)
const ND = 3; // negative dot radius (px)
const TEXT_OFF = 8; // label offset from dot

// ---- axis config ----
const AXES = [
  { dir: [1, 0, 0] as [number, number, number], posColor: '#e04444', negColor: '#7a2020', label: 'X' },
  { dir: [0, 1, 0] as [number, number, number], posColor: '#40bb40', negColor: '#1e601e', label: 'Y' },
  { dir: [0, 0, 1] as [number, number, number], posColor: '#4080e0', negColor: '#1a3a80', label: 'Z' },
];

// ---- reactive camera state ----
let rotOrbit = $state(0);
let rotX = $state(20);

// Update from renderer each animation frame.
let raf = 0;
function update() {
  const vs = atlas.renderer?.getViewState3D();
  if (vs) {
    rotOrbit = vs.rotationOrbit;
    rotX = vs.rotationX;
  }
  raf = requestAnimationFrame(update);
}
$effect(() => {
  raf = requestAnimationFrame(update);
  return () => cancelAnimationFrame(raf);
});

// ---- axis projection ----
/**
 * Project a world-space direction vector onto screen space for the gizmo.
 *
 * Returns [screenX (right), screenY (down), depth (positive = toward camera)].
 *
 * Derivation: deck.gl OrbitView with orbitAxis='Z' builds its view matrix as:
 *   1. Start with camera at -Y direction, up = +Z (rotOrbit=0, rotX=0 = "front view").
 *   2. Rotate around Z by rotOrbit (azimuth / orbit).
 *   3. Rotate around the new camera X axis by rotX (pitch: 90 = top-down, 0 = horizontal).
 *
 * Camera frame after both rotations:
 *   Right  = (cos θ, sin θ, 0)
 *   screenY_down = (sin θ sin φ, −cos θ sin φ, −cos φ)   [row 1 of view matrix, negated]
 *   depth  = (−sin θ cos φ, cos θ cos φ, sin φ)           [forward / −z_view]
 *
 * where θ = rotOrbit (rad), φ = rotX (rad).
 */
function proj(dx: number, dy: number, dz: number, θ: number, φ: number): [number, number, number] {
  const cosθ = Math.cos(θ);
  const sinθ = Math.sin(θ);
  const cosφ = Math.cos(φ);
  const sinφ = Math.sin(φ);
  const sx = dx * cosθ + dy * sinθ;
  const sy = (dx * sinθ - dy * cosθ) * sinφ - dz * cosφ;
  const depth = -(dx * sinθ - dy * cosθ) * cosφ + dz * sinφ;
  return [sx, sy, depth];
}

/** Projected axis data: screen endpoints + depth for occlusion ordering. */
const axisData = $derived.by(() => {
  const θ = rotOrbit * (Math.PI / 180);
  const φ = rotX * (Math.PI / 180);
  return AXES.map((a) => {
    const [sx, sy, depth] = proj(a.dir[0], a.dir[1], a.dir[2], θ, φ);
    const [nsx, nsy, ndepth] = proj(-a.dir[0], -a.dir[1], -a.dir[2], θ, φ);
    // Label position: offset from the circle in the axis direction
    const lex = C + sx * L + (sx >= 0 ? TEXT_OFF : -TEXT_OFF + 2);
    const ley = C + sy * L + (sy >= 0 ? TEXT_OFF : -TEXT_OFF + 2);
    return {
      label: a.label,
      posColor: a.posColor,
      negColor: a.negColor,
      // Positive axis end
      ex: C + sx * L,
      ey: C + sy * L,
      depth,
      // Negative axis stub end
      nex: C + nsx * NL,
      ney: C + nsy * NL,
      ndepth,
      // Label
      lex,
      ley,
      // Text anchor: right of axis if going right, left if going left
      textAnchor: sx > 0.1 ? 'start' : sx < -0.1 ? 'end' : 'middle',
      textBaseline: sy > 0.1 ? 'hanging' : sy < -0.1 ? 'auto' : 'middle',
    };
  }).sort((a, b) => a.depth - b.depth); // back-to-front for correct occlusion
});

// ---- interaction ----
let hoveredIdx = $state(-1);
let hoveredNeg = $state(false);

/** Drag state: start position and camera angles at drag start. */
let dragStartX = 0;
let dragStartY = 0;
let dragStartOrbit = 0;
let dragStartRotX = 0;
let isDragging = $state(false);
let dragMoved = false; // true when drag exceeded 4px

/** Last axis+neg that was clicked (for flip-on-second-click). */
let lastClickKey = '';

function hitTestAxis(px: number, py: number): { idx: number; neg: boolean } | null {
  for (let i = 0; i < AXES.length; i++) {
    // We use axisData which may be reordered; find original index
    const origIdx = AXES.findIndex((ax) => ax.label === axisData[i].label);
    const ad = axisData[i];
    // positive end
    if (Math.hypot(px - ad.ex, py - ad.ey) <= D + 3) return { idx: origIdx, neg: false };
    // negative stub end
    if (Math.hypot(px - ad.nex, py - ad.ney) <= ND + 4) return { idx: origIdx, neg: true };
  }
  return null;
}

function onPointerMove(e: PointerEvent) {
  e.stopPropagation();
  const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;

  if (isDragging) {
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (Math.hypot(dx, dy) > 4) dragMoved = true;
    if (dragMoved) {
      // Orbit sensitivity: ~0.5°/px horizontal, ~0.3°/px vertical
      atlas.renderer?.adjustOrbit3D(dragStartOrbit + dx * 0.5, dragStartRotX - dy * 0.4);
    }
    return;
  }

  const hit = hitTestAxis(px, py);
  hoveredIdx = hit ? hit.idx : -1;
  hoveredNeg = hit?.neg ?? false;
}

function onPointerDown(e: PointerEvent) {
  e.stopPropagation();
  e.preventDefault();
  const vs = atlas.renderer?.getViewState3D();
  if (!vs) return;
  isDragging = true;
  dragMoved = false;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragStartOrbit = vs.rotationOrbit;
  dragStartRotX = vs.rotationX;
  (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
}

function onPointerUp(e: PointerEvent) {
  e.stopPropagation();
  const wasDrag = isDragging && dragMoved;
  isDragging = false;

  if (!wasDrag) {
    // Treat as click
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const hit = hitTestAxis(px, py);
    if (hit) handleAxisClick(hit.idx, hit.neg);
  }
  dragMoved = false;
}

function onPointerLeave(e: PointerEvent) {
  e.stopPropagation();
  if (!isDragging) {
    hoveredIdx = -1;
    hoveredNeg = false;
  }
}

/**
 * Keyboard orbit: arrow keys orbit/pitch the camera; Tab cycles through axis
 * ends; Enter/Space activates the focused axis end.
 *
 * Key map:
 *   ArrowLeft / ArrowRight — orbit ±15°
 *   ArrowUp / ArrowDown   — elevation ±10°
 *   Tab / Shift-Tab       — cycle focused axis end (6 ends: +X −X +Y −Y +Z −Z)
 *   Enter / Space         — click focused axis end
 */
let focusedEndIdx = $state(-1); // 0–5: 0=+X 1=-X 2=+Y 3=-Y 4=+Z 5=-Z
const FOCUS_TARGETS: { axisIdx: number; neg: boolean }[] = [
  { axisIdx: 0, neg: false },
  { axisIdx: 0, neg: true },
  { axisIdx: 1, neg: false },
  { axisIdx: 1, neg: true },
  { axisIdx: 2, neg: false },
  { axisIdx: 2, neg: true },
];

function onKeyDown(e: KeyboardEvent) {
  const vs = atlas.renderer?.getViewState3D();
  if (!vs) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    atlas.renderer?.adjustOrbit3D(vs.rotationOrbit + (e.key === 'ArrowLeft' ? -15 : 15), vs.rotationX);
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    atlas.renderer?.adjustOrbit3D(vs.rotationOrbit, vs.rotationX + (e.key === 'ArrowUp' ? 10 : -10));
  } else if (e.key === 'Tab') {
    e.preventDefault();
    const n = FOCUS_TARGETS.length;
    focusedEndIdx = (focusedEndIdx + (e.shiftKey ? n - 1 : 1)) % n;
  } else if ((e.key === 'Enter' || e.key === ' ') && focusedEndIdx >= 0) {
    e.preventDefault();
    const t = FOCUS_TARGETS[focusedEndIdx];
    handleAxisClick(t.axisIdx, t.neg);
  }
}

/**
 * Camera target angles for each axis end (pos/neg).
 * Clicking an axis end snaps the camera to look FROM that direction.
 *
 * Convention: "click +X" → look from +X side → camera is at +X direction.
 * Camera azimuth θ: sin(θ) = camX, −cos(θ) = camY.
 * Camera at +X (camX=1) → θ=90°.
 * Camera at −X (camX=−1) → θ=270°.
 * Camera at +Y (camY=1) → −cos(θ)=1 → θ=180°.
 * Camera at −Y (camY=−1) → θ=0°.
 * Camera at +Z → rotationX=90 (top-down).
 * Camera at −Z → rotationX=−90 (bottom-up).
 */
const AXIS_TARGETS: { rotX: number; rotOrbit: number }[][] = [
  // Axis 0 = X: [+X from +X side, -X from -X side]
  [
    { rotX: 0, rotOrbit: 90 }, // look from +X: θ=90°
    { rotX: 0, rotOrbit: 270 }, // look from −X: θ=270°
  ],
  // Axis 1 = Y: [+Y, -Y]
  [
    { rotX: 0, rotOrbit: 180 }, // look from +Y: θ=180°
    { rotX: 0, rotOrbit: 0 }, // look from −Y: θ=0° (front view)
  ],
  // Axis 2 = Z: [+Z, -Z]
  [
    { rotX: 90, rotOrbit: 0 }, // look from +Z (top)
    { rotX: -89, rotOrbit: 0 }, // look from −Z (bottom)
  ],
];

function handleAxisClick(axisIdx: number, neg: boolean) {
  const key = `${axisIdx}${neg ? '-' : '+'}`;
  const isSame = lastClickKey === key;
  lastClickKey = isSame ? '' : key; // clear so triple click re-snaps

  const targets = AXIS_TARGETS[axisIdx];
  if (!targets) return;

  let target: { rotX: number; rotOrbit: number };
  if (!isSame) {
    // First click: snap to the standard viewpoint for this axis end.
    target = neg ? targets[1] : targets[0];
  } else {
    // Second click on same axis: flip to the opposite side.
    target = neg ? targets[0] : targets[1];
  }
  atlas.renderer?.setCameraWithTransition(target.rotX, target.rotOrbit, 400);
}

// ---- computed SVG element helpers ----
/** Dot fill: brighter when hovered, default otherwise. */
function dotFill(origIdx: number, neg: boolean): string {
  const a = AXES[origIdx];
  if (hoveredIdx === origIdx && hoveredNeg === neg) {
    return neg ? a.negColor : a.posColor;
  }
  return neg ? a.negColor : a.posColor;
}

/** Opacity for a dot: highlight on hover. */
function dotOpacity(origIdx: number, neg: boolean): number {
  if (hoveredIdx === origIdx && hoveredNeg === neg) return 1;
  return neg ? 0.4 : 1;
}
</script>

{#if atlas.dims === 3 && (atlas.view.show3DGizmo ?? false)}
<!--
  Wrap the SVG in a focusable div so keyboard events can be handled cleanly.
  role="application" (WAI-ARIA §5.3.2) is an explicitly interactive landmark
  that owns its own keyboard handling — Svelte's a11y plugin does not include
  it in its interactive-role whitelist, so we suppress the two resulting
  warnings while keeping full keyboard accessibility via onkeydown.
-->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="gizmo-overlay"
  role="application"
  tabindex="0"
  style="width:{SIZE}px;height:{SIZE}px"
  aria-label="Orientation gizmo — drag to orbit, click axis to snap view, arrow keys to orbit"
  onpointermove={onPointerMove}
  onpointerdown={onPointerDown}
  onpointerup={onPointerUp}
  onpointerleave={onPointerLeave}
  onclick={(e) => e.stopPropagation()}
  onkeydown={onKeyDown}
>
  <svg
    width={SIZE}
    height={SIZE}
    aria-hidden="true"
    style="display:block"
  >
    <!-- Background disc for readability -->
    <circle cx={C} cy={C} r={C - 2} fill="rgba(0,0,0,0.25)" />

    {#each axisData as a}
      <!-- Find the original axis index for colour lookup -->
      {@const origIdx = AXES.findIndex((ax) => ax.label === a.label)}
      <!-- Negative stub (behind center, faded) -->
      <line
        x1={C} y1={C} x2={a.nex} y2={a.ney}
        stroke={a.negColor} stroke-width="1.5" opacity="0.4"
        pointer-events="none"
      />
      <circle
        cx={a.nex} cy={a.ney} r={ND}
        fill={dotFill(origIdx, true)}
        opacity={dotOpacity(origIdx, true)}
        style="cursor:pointer"
      />

      <!-- Positive axis line -->
      <line
        x1={C} y1={C} x2={a.ex} y2={a.ey}
        stroke={a.posColor} stroke-width="2.5" opacity="0.9"
        pointer-events="none"
      />
      <!-- Positive dot (larger, full color) -->
      <circle
        cx={a.ex} cy={a.ey} r={D}
        fill={dotFill(origIdx, false)}
        opacity={dotOpacity(origIdx, false)}
        style="cursor:pointer"
        class:hovered={hoveredIdx === origIdx && !hoveredNeg}
      />
      <!-- Axis label -->
      <text
        x={a.lex} y={a.ley}
        fill={a.posColor}
        font-size="10"
        font-family="system-ui, sans-serif"
        font-weight="600"
        text-anchor={a.textAnchor}
        dominant-baseline={a.textBaseline}
        opacity="0.9"
        pointer-events="none"
      >{a.label}</text>
    {/each}
  </svg>
</div>
{/if}

<style>
  .gizmo-overlay {
    position: absolute;
    bottom: 28px; /* above footer */
    left: 8px;
    z-index: 10;
    pointer-events: all;
    touch-action: none;
    cursor: grab;
    border-radius: 50%;
    overflow: visible;
    /* Remove default div outline on focus; replaced by the disc shadow. */
    outline: none;
  }

  .gizmo-overlay:active {
    cursor: grabbing;
  }

  .gizmo-overlay:focus-visible {
    box-shadow: 0 0 0 2px rgba(100, 160, 240, 0.7);
    border-radius: 50%;
  }

  circle.hovered {
    filter: brightness(1.3);
  }
</style>
