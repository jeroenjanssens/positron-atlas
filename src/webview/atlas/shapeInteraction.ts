/**
 * Pure geometric functions for the shape pointer state machine.
 *
 * All functions operate on world-space coordinates and shape data; they have
 * no side effects and no DOM/SVG dependencies.  ShapeLayer.svelte wires these
 * into pointer events and reactive state.
 */

import type { Shape, RectShape, EllipseShape } from './shapes';

// ---- distance helpers -------------------------------------------------------

/** Signed distance from point (px, py) to segment (ax, ay)–(bx, by). */
export function distToSegment(px: number, py: number, [ax, ay]: [number, number], [bx, by]: [number, number]): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// ---- hit testing ------------------------------------------------------------

/** True when world point (wx, wy) is "near" shape `s` within tolerance `tol` (world units). */
export function isNearShape(wx: number, wy: number, s: Shape, tol: number): boolean {
  if (s.kind === 'rect') {
    const r = s as RectShape;
    return wx >= r.x - tol && wx <= r.x + r.w + tol && wy >= r.y - tol && wy <= r.y + r.h + tol;
  }
  if (s.kind === 'ellipse') {
    const e = s as EllipseShape;
    const nx = (wx - e.cx) / (e.rx + tol);
    const ny = (wy - e.cy) / (e.ry + tol);
    return nx * nx + ny * ny <= 1;
  }
  if (s.kind === 'polygon' || s.kind === 'freehand') {
    const verts = (s as any).vertices as [number, number][];
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const [vx, vy] of verts) {
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy;
      if (vy > maxY) maxY = vy;
    }
    return wx >= minX - tol && wx <= maxX + tol && wy >= minY - tol && wy <= maxY + tol;
  }
  if (s.kind === 'line' || s.kind === 'arrow') {
    const pts = (s as any).points as [number, number][];
    for (let i = 0; i + 1 < pts.length; i++) {
      if (distToSegment(wx, wy, pts[i], pts[i + 1]) <= tol) return true;
    }
    return false;
  }
  if (s.kind === 'text') {
    const t = s as any;
    return Math.hypot(wx - t.x, wy - t.y) <= tol * 4;
  }
  return false;
}

/**
 * Find the topmost shape containing (wx, wy) from the given list.
 * `worldPerPixel` is used to compute the tolerance (8 CSS pixels in world units).
 * Returns `null` when nothing is hit.
 */
export function findShapeAt(shapes: Shape[], wx: number, wy: number, worldPerPixel: number): Shape | null {
  const tol = 8 * worldPerPixel;
  for (let i = shapes.length - 1; i >= 0; i--) {
    if (isNearShape(wx, wy, shapes[i], tol)) return shapes[i];
  }
  return null;
}

// ---- move -------------------------------------------------------------------

/** Compute the shape patch that moves `orig` by (dx, dy) in world coordinates. */
export function movePatch(orig: Shape, dx: number, dy: number): Partial<Shape> {
  if (orig.kind === 'rect') return { x: (orig as any).x + dx, y: (orig as any).y + dy } as any;
  if (orig.kind === 'ellipse') return { cx: (orig as any).cx + dx, cy: (orig as any).cy + dy } as any;
  if (orig.kind === 'polygon' || orig.kind === 'freehand')
    return {
      vertices: (orig as any).vertices.map(([x, y]: [number, number]) => [x + dx, y + dy] as [number, number]),
    } as any;
  if (orig.kind === 'line' || orig.kind === 'arrow')
    return {
      points: (orig as any).points.map(([x, y]: [number, number]) => [x + dx, y + dy] as [number, number]),
    } as any;
  if (orig.kind === 'text') return { x: (orig as any).x + dx, y: (orig as any).y + dy } as any;
  return {};
}

// ---- resize -----------------------------------------------------------------

/**
 * Compute the patch that resizes `orig` (a RectShape) so that the given handle
 * tracks world position (wx, wy).
 *
 * Handle indices follow the layout:
 *   TL(0) T(1) TR(2) R(3) BR(4) B(5) BL(6) L(7) Rotate(8)
 *
 * `shiftKey` locks the aspect ratio (corner handles only).
 */
export function resizePatchRect(
  orig: RectShape,
  wx: number,
  wy: number,
  handle: number,
  shiftKey: boolean,
): Partial<RectShape> {
  const rot = ((orig.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rot),
    sin = Math.sin(rot);
  const cx = orig.x + orig.w / 2,
    cy = orig.y + orig.h / 2;
  const hw = orig.w / 2,
    hh = orig.h / 2;

  // Convert world pointer to local (un-rotate around current center)
  const dx = wx - cx,
    dy = wy - cy;
  let lx = dx * cos + dy * sin;
  let ly = -dx * sin + dy * cos;

  const isLeft = handle === 0 || handle === 6 || handle === 7;
  const isRight = handle === 2 || handle === 3 || handle === 4;
  const isTop = handle === 0 || handle === 1 || handle === 2;
  const isBottom = handle === 4 || handle === 5 || handle === 6;

  // Pinned corner/edge in local coords (opposite to handle)
  const pLx = isLeft ? hw : isRight ? -hw : 0;
  const pLy = isTop ? -hh : isBottom ? hh : 0;

  // For edge handles, constrain pointer to same x=0 or y=0 line in local
  if (!isLeft && !isRight) lx = 0;
  if (!isTop && !isBottom) ly = 0;

  // Pinned world position
  const pWx = cx + pLx * cos - pLy * sin;
  const pWy = cy + pLx * sin + pLy * cos;

  // Handle world position (from constrained local)
  const hWx = cx + lx * cos - ly * sin;
  const hWy = cy + lx * sin + ly * cos;

  // New center world = midpoint of pinned and handle
  const newCx = (pWx + hWx) / 2;
  const newCy = (pWy + hWy) / 2;

  // New dimensions from diff vector projected onto local axes
  const diffX = hWx - pWx,
    diffY = hWy - pWy;
  let newHw = !isLeft && !isRight ? hw : Math.max(0.001, Math.abs(diffX * cos + diffY * sin) / 2);
  let newHh = !isTop && !isBottom ? hh : Math.max(0.001, Math.abs(-diffX * sin + diffY * cos) / 2);

  // Shift = aspect ratio lock (corner handles only)
  if (shiftKey && (isLeft || isRight) && (isTop || isBottom)) {
    const aspect = hw / hh;
    if (newHw / newHh > aspect) newHh = newHw / aspect;
    else newHw = newHh * aspect;
  }

  return { x: newCx - newHw, y: newCy - newHh, w: newHw * 2, h: newHh * 2 };
}

/**
 * Compute the patch that resizes `orig` (an EllipseShape) so that the given
 * handle tracks world position (wx, wy).
 *
 * Handle indices: 0=left, 1=top, 2=right, 3=bottom, 4=rotate.
 * `shiftKey` locks the aspect ratio.
 */
export function resizePatchEllipse(
  orig: EllipseShape,
  wx: number,
  wy: number,
  handle: number,
  shiftKey: boolean,
): Partial<EllipseShape> {
  const rot = ((orig.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rot),
    sin = Math.sin(rot);
  const dx = wx - orig.cx,
    dy = wy - orig.cy;
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;

  let newRx = orig.rx,
    newRy = orig.ry;
  if (handle === 0 || handle === 2) newRx = Math.max(0.001, Math.abs(lx));
  if (handle === 1 || handle === 3) newRy = Math.max(0.001, Math.abs(ly));

  if (shiftKey) {
    const aspect = orig.rx / orig.ry;
    if (handle === 0 || handle === 2) newRy = newRx / aspect;
    else newRx = newRy * aspect;
  }
  return { rx: newRx, ry: newRy };
}

// ---- rotate -----------------------------------------------------------------

/**
 * Compute the rotation patch for a rect or ellipse.
 *
 * `rotateStartAngle` is the value captured in `onHandleDown` as:
 *   `Math.atan2(wy - cy, wx - cx) * 180 / Math.PI - currentRotation`
 */
export function rotatePatch(
  orig: RectShape | EllipseShape,
  wx: number,
  wy: number,
  rotateStartAngle: number,
): { rotation: number } {
  const cx = orig.kind === 'rect' ? orig.x + orig.w / 2 : orig.cx;
  const cy = orig.kind === 'rect' ? orig.y + orig.h / 2 : orig.cy;
  const angle = (Math.atan2(wy - cy, wx - cx) * 180) / Math.PI;
  const newRotation = (((angle - rotateStartAngle) % 360) + 360) % 360;
  return { rotation: newRotation };
}
