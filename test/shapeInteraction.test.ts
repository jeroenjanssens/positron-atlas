import { describe, expect, it } from 'vitest';
import {
  distToSegment,
  isNearShape,
  findShapeAt,
  movePatch,
  resizePatchRect,
  resizePatchEllipse,
  rotatePatch,
} from '../src/webview/atlas/shapeInteraction';
import type { Shape, RectShape, EllipseShape, PolygonShape } from '../src/webview/atlas/shapes';
import { defaultStyle } from '../src/webview/atlas/shapes';

// ---- helpers ----------------------------------------------------------------

function makeRect(x = 0, y = 0, w = 10, h = 10, rotation = 0): RectShape {
  return { kind: 'rect', id: 'r1', x, y, w, h, rotation, style: defaultStyle(), selected: false };
}

function makeEllipse(cx = 5, cy = 5, rx = 4, ry = 3, rotation = 0): EllipseShape {
  return { kind: 'ellipse', id: 'e1', cx, cy, rx, ry, rotation, style: defaultStyle(), selected: false };
}

// ---- distToSegment ----------------------------------------------------------

describe('distToSegment', () => {
  it('returns 0 when point is on segment', () => {
    expect(distToSegment(5, 0, [0, 0], [10, 0])).toBeCloseTo(0);
  });

  it('returns perpendicular distance from point off segment', () => {
    expect(distToSegment(5, 3, [0, 0], [10, 0])).toBeCloseTo(3);
  });

  it('returns distance to nearest endpoint when projection falls outside', () => {
    // Point is behind start: distance to [0,0]
    expect(distToSegment(-3, 4, [0, 0], [10, 0])).toBeCloseTo(5);
  });

  it('handles a degenerate segment (both endpoints equal)', () => {
    expect(distToSegment(3, 4, [0, 0], [0, 0])).toBeCloseTo(5);
  });
});

// ---- isNearShape ------------------------------------------------------------

describe('isNearShape', () => {
  const tol = 1;

  it('returns true for a point inside a rect', () => {
    expect(isNearShape(5, 5, makeRect(0, 0, 10, 10), tol)).toBe(true);
  });

  it('returns true for a point just outside a rect within tolerance', () => {
    expect(isNearShape(-0.5, 5, makeRect(0, 0, 10, 10), tol)).toBe(true);
  });

  it('returns false for a point clearly outside a rect', () => {
    expect(isNearShape(-5, 5, makeRect(0, 0, 10, 10), tol)).toBe(false);
  });

  it('returns true for a point inside an ellipse', () => {
    expect(isNearShape(5, 5, makeEllipse(5, 5, 4, 3), tol)).toBe(true);
  });

  it('returns false for a point outside an ellipse (with zero tolerance)', () => {
    // Point is exactly on the boundary: (5+4+1, 5) which is 1 unit outside rx=4
    expect(isNearShape(5 + 4 + 2, 5, makeEllipse(5, 5, 4, 3), 0)).toBe(false);
  });

  it('handles polygon shapes', () => {
    const poly: Shape = {
      kind: 'polygon',
      id: 'p1',
      vertices: [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
      style: defaultStyle(),
      selected: false,
    };
    expect(isNearShape(5, 5, poly, tol)).toBe(true);
    expect(isNearShape(20, 20, poly, tol)).toBe(false);
  });
});

// ---- findShapeAt ------------------------------------------------------------

describe('findShapeAt', () => {
  const wpp = 1; // 1 world unit per pixel

  it('returns the topmost (last) shape when both overlap', () => {
    const r1 = makeRect(0, 0, 20, 20);
    r1.id = 'r1';
    const r2: RectShape = { ...makeRect(5, 5, 10, 10), id: 'r2' };
    const hit = findShapeAt([r1, r2], 10, 10, wpp);
    expect(hit?.id).toBe('r2');
  });

  it('returns null when no shape is hit', () => {
    const r1 = makeRect(0, 0, 10, 10);
    expect(findShapeAt([r1], 100, 100, wpp)).toBeNull();
  });

  it('returns null for empty shape list', () => {
    expect(findShapeAt([], 5, 5, wpp)).toBeNull();
  });
});

// ---- movePatch --------------------------------------------------------------

describe('movePatch', () => {
  it('moves a rect by (dx, dy)', () => {
    const r = makeRect(0, 0, 10, 10);
    const patch = movePatch(r, 3, -2) as Partial<RectShape>;
    expect(patch.x).toBe(3);
    expect(patch.y).toBe(-2);
  });

  it('moves an ellipse by (dx, dy)', () => {
    const e = makeEllipse(5, 5, 4, 3);
    const patch = movePatch(e, 2, 1) as Partial<EllipseShape>;
    expect(patch.cx).toBe(7);
    expect(patch.cy).toBe(6);
  });

  it('moves all vertices of a polygon', () => {
    const poly: Shape = {
      kind: 'polygon',
      id: 'p1',
      vertices: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      style: defaultStyle(),
      selected: false,
    };
    const patch = movePatch(poly, 1, 2) as Partial<PolygonShape>;
    expect(patch.vertices).toEqual([
      [1, 2],
      [11, 2],
      [11, 12],
    ]);
  });
});

// ---- resizePatchRect --------------------------------------------------------

describe('resizePatchRect (no rotation)', () => {
  // Rect at (0, 0) 10×10, center at (5, 5)
  const orig = makeRect(0, 0, 10, 10, 0);

  it('TL handle (0) moves top-left corner', () => {
    // Drag handle 0 (TL) to (-2, 12): extends left and top
    const patch = resizePatchRect(orig, -2, 12, 0, false);
    // New center x: half of (10 - (-2)) = 11 width; x = -2
    expect(patch.w).toBeGreaterThan(10);
    expect(patch.x).toBeLessThan(0);
  });

  it('BR handle (4) moves bottom-right corner', () => {
    // Drag handle 4 (BR) to (12, -2)
    const patch = resizePatchRect(orig, 12, -2, 4, false);
    expect(patch.w).toBeGreaterThan(10);
  });

  it('T handle (1) only changes height', () => {
    // Drag handle 1 (top center) upward
    const patch = resizePatchRect(orig, 5, 15, 1, false);
    expect(patch.w).toBeCloseTo(10); // width unchanged
    expect(patch.h).toBeGreaterThan(10); // height grows
  });

  it('L handle (7) only changes width', () => {
    const patch = resizePatchRect(orig, -3, 5, 7, false);
    expect(patch.h).toBeCloseTo(10); // height unchanged
    expect(patch.w).toBeGreaterThan(10); // width grows
  });

  it('enforces minimum size (0.001) on extreme collapse', () => {
    // Drag corner handle to opposite side, trying to invert
    const patch = resizePatchRect(orig, 20, 20, 0, false);
    expect(patch.w).toBeGreaterThanOrEqual(0.001 * 2);
  });

  it('shift-locks aspect ratio for corner handle', () => {
    // Drag TL handle with shift; should keep aspect ratio 1:1
    const patch = resizePatchRect(orig, -3, 15, 0, true);
    // aspect = w/h = 1 → newW/newH should be ≈ 1
    const ratio = (patch.w ?? 10) / (patch.h ?? 10);
    expect(ratio).toBeCloseTo(1, 1);
  });
});

describe('resizePatchRect (with rotation)', () => {
  it('resize handle stays correct at 90° rotation', () => {
    // Rect rotated 90°: "right" in world space points down
    const orig = makeRect(0, 0, 10, 10, 90);
    const patch = resizePatchRect(orig, 20, 5, 2, false); // handle 2 = TR
    expect(patch.w).toBeGreaterThan(0.001 * 2);
    expect(patch.h).toBeGreaterThan(0.001 * 2);
  });
});

// ---- resizePatchEllipse -----------------------------------------------------

describe('resizePatchEllipse', () => {
  const orig = makeEllipse(0, 0, 4, 3);

  it('handle 0 (left) updates rx', () => {
    const patch = resizePatchEllipse(orig, -6, 0, 0, false);
    expect(patch.rx).toBeCloseTo(6);
    expect(patch.ry).toBeCloseTo(3);
  });

  it('handle 1 (top) updates ry', () => {
    const patch = resizePatchEllipse(orig, 0, 5, 1, false);
    expect(patch.ry).toBeCloseTo(5);
    expect(patch.rx).toBeCloseTo(4);
  });

  it('handle 2 (right) updates rx', () => {
    const patch = resizePatchEllipse(orig, 7, 0, 2, false);
    expect(patch.rx).toBeCloseTo(7);
  });

  it('enforces minimum radius', () => {
    // Drag through center
    const patch = resizePatchEllipse(orig, 0, 0, 0, false);
    expect(patch.rx).toBeGreaterThanOrEqual(0.001);
  });

  it('shift-locks aspect ratio', () => {
    // orig aspect: 4/3; resize rx via handle 2
    const patch = resizePatchEllipse(orig, 8, 0, 2, true);
    const ratio = (patch.rx ?? orig.rx) / (patch.ry ?? orig.ry);
    expect(ratio).toBeCloseTo(orig.rx / orig.ry, 2);
  });
});

// ---- rotatePatch ------------------------------------------------------------

describe('rotatePatch', () => {
  it('rect: returns correct rotation when dragged to angle 0', () => {
    const orig = makeRect(0, 0, 10, 10, 0);
    // center is at (5, 5); drag to (15, 5) = angle 0°; rotateStartAngle = 0°
    const patch = rotatePatch(orig, 15, 5, 0);
    expect(patch.rotation).toBeCloseTo(0);
  });

  it('rect: returns rotation proportional to drag angle delta', () => {
    const orig = makeRect(0, 0, 10, 10, 0);
    // Drag to point at 45° from center (5, 5): (5+7, 5+7)
    // rotateStartAngle was captured when rotation=0 at angle 0°
    const patch = rotatePatch(orig, 5 + 7, 5 + 7, 0);
    // atan2(7, 7) = 45°
    expect(patch.rotation).toBeCloseTo(45, 0);
  });

  it('rect: rotation wraps into 0–360', () => {
    const orig = makeRect(0, 0, 10, 10, 350);
    // rotateStartAngle captures initial pointer angle minus current rotation
    // Here let's say the pointer was at angle 10° when drag started, orig.rotation=350 → rotateStartAngle = 10 - 350 = -340
    const rotateStartAngle = 10 - 350;
    // Now drag to angle 20° from center
    const cx = 5,
      cy = 5;
    const wx = cx + 10 * Math.cos((20 * Math.PI) / 180);
    const wy = cy + 10 * Math.sin((20 * Math.PI) / 180);
    const patch = rotatePatch(orig, wx, wy, rotateStartAngle);
    // new angle = 20°; rotation = 20 - rotateStartAngle = 20 - (10 - 350) = 360 → 0
    expect(patch.rotation).toBeCloseTo(0, 0);
  });

  it('ellipse: uses ellipse center correctly', () => {
    const orig = makeEllipse(10, 10, 5, 3, 0);
    const patch = rotatePatch(orig, 20, 10, 0); // drag to right: angle 0°
    expect(patch.rotation).toBeCloseTo(0);
  });

  // Failure-mode test: without rotateStartAngle the rotation would be wrong
  it('fails if rotateStartAngle is ignored (non-zero start angle)', () => {
    const orig = makeRect(0, 0, 10, 10, 90);
    // Suppose rotateStartAngle was set to 45° when drag started
    const wrongPatch = rotatePatch(orig, 15, 5, 0); // ignoring start angle
    const correctPatch = rotatePatch(orig, 15, 5, 45); // using correct start angle
    // These should differ when start angle is non-zero
    expect(wrongPatch.rotation).not.toBeCloseTo(correctPatch.rotation, 0);
  });
});
