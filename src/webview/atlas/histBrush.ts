/**
 * Pure drag-math helpers for the Histogram brush selector.
 *
 * All computations use SVG pixel coordinates or data values; no DOM access.
 * The module is intentionally side-effect-free so every function is unit-testable.
 */

/** Which zone the pointer is in relative to the current brush selection. */
export type DragZone = 'lo' | 'hi' | 'move' | 'new';

/** Cursor to show for each zone (also reflects the in-progress drag action). */
export const ZONE_CURSOR: Record<DragZone, string> = {
  lo: 'ew-resize',
  hi: 'ew-resize',
  move: 'grab',
  new: 'crosshair',
};

/** Normal hit-zone radius in SVG pixels around each handle edge. */
export const HIT_PX = 6;
/** Larger hit-zone radius for touch input. */
export const HIT_PX_TOUCH = 12;

/**
 * Detect which drag zone `x` falls in.
 *
 * Rules (in priority order):
 *   1. Within `hitPx` of lo handle → 'lo'
 *   2. Within `hitPx` of hi handle → 'hi'
 *   3. When both handles are within `hitPx` → prefer the nearer one
 *   4. Strictly between handles (past both hit zones) → 'move'
 *   5. Outside the selection (or no selection) → 'new'
 *
 * `loX` and `hiX` are the pixel positions of the lo and hi handles.
 * They must satisfy loX ≤ hiX (already clamped to the data range).
 */
export function detectZone(x: number, loX: number, hiX: number, hitPx = HIT_PX): DragZone {
  const dLo = Math.abs(x - loX);
  const dHi = Math.abs(x - hiX);
  const inLo = dLo <= hitPx;
  const inHi = dHi <= hitPx;

  if (inLo && inHi) {
    // Narrow selection: both handles are reachable from x.
    // Prefer the nearer handle (use 'lo' on exact tie).
    return dLo <= dHi ? 'lo' : 'hi';
  }
  if (inLo) return 'lo';
  if (inHi) return 'hi';
  if (x > loX && x < hiX) return 'move';
  return 'new';
}

/** State captured at the moment a drag begins. */
export interface DragStart {
  /** Zone the drag started in. */
  zone: DragZone;
  /** Data value at which the drag started (== fromPixel(pointerDownX)). */
  startVal: number;
  /** Data value of lo handle when drag began. */
  startLo: number;
  /** Data value of hi handle when drag began. */
  startHi: number;
  /** Data range minimum (clamping boundary). */
  dataLo: number;
  /** Data range maximum (clamping boundary). */
  dataHi: number;
}

/**
 * Compute the new [lo, hi] range from a drag-start state and the current
 * pointer data value.  Uses total delta from the start, never incremental,
 * so there is no accumulated floating-point drift.
 *
 * Behaviours:
 *   - 'lo' drag: moves the lo handle; if it crosses hi the handles swap.
 *   - 'hi' drag: moves the hi handle; if it crosses lo the handles swap.
 *   - 'move' drag: translates both handles; each side is clamped independently,
 *     so dragging past a data-range edge **shrinks** the selection (C3).
 *   - 'new' drag: anchor at startVal, rubber-band to currentVal.
 *
 * All returned values are clamped to [dataLo, dataHi].
 */
export function computeDragRange(state: DragStart, currentVal: number): [number, number] {
  const { zone, startVal, startLo, startHi, dataLo, dataHi } = state;
  const clamp = (v: number) => Math.max(dataLo, Math.min(dataHi, v));
  const dVal = currentVal - startVal;

  switch (zone) {
    case 'new': {
      const a = clamp(startVal);
      const b = clamp(currentVal);
      return [Math.min(a, b), Math.max(a, b)];
    }
    case 'lo': {
      const newLo = clamp(startLo + dVal);
      // Swap if lo crosses hi.
      if (newLo <= startHi) return [newLo, startHi];
      return [startHi, clamp(newLo)];
    }
    case 'hi': {
      const newHi = clamp(startHi + dVal);
      // Swap if hi crosses lo.
      if (newHi >= startLo) return [startLo, newHi];
      return [clamp(newHi), startLo];
    }
    case 'move': {
      // Edge-shrink (C3): each side clamps independently.
      const newLo = clamp(startLo + dVal);
      const newHi = clamp(startHi + dVal);
      return [newLo, newHi];
    }
  }
}
