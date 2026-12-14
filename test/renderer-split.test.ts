/**
 * Unit tests for pure math functions extracted from ScatterRenderer (R2 finding #13).
 *
 * Tests computeFit2DZoom, computeFit3DState (from camera.ts) and
 * computeGridFaceVisibility (from grid3d.ts).
 */

import { describe, it, expect } from 'vitest';
import { CameraState, computeFit2DZoom, computeFit3DState } from '../src/webview/render/camera';
import type { CameraHost } from '../src/webview/render/camera';
import { computeGridFaceVisibility } from '../src/webview/render/grid3d';
import type { GridSeg } from '../src/webview/render/boxes';

// ---------------------------------------------------------------------------
// computeFit2DZoom
// ---------------------------------------------------------------------------

describe('computeFit2DZoom', () => {
  it('returns positive zoom for a 1×1 world extent in a 100×100 viewport', () => {
    const { zoom } = computeFit2DZoom([0, 0, 1, 1], 100, 100, 0, 0);
    // scale = min(100/1, 100/1) * 0.9 * 1 = 90; zoom = log2(90) ≈ 6.49
    expect(zoom).toBeCloseTo(Math.log2(90), 1);
  });

  it('returns smaller zoom for a larger world extent', () => {
    const { zoom: z1 } = computeFit2DZoom([0, 0, 1, 1], 100, 100, 0, 0);
    const { zoom: z2 } = computeFit2DZoom([0, 0, 10, 10], 100, 100, 0, 0);
    expect(z2).toBeLessThan(z1);
  });

  it('padExtra reduces zoom', () => {
    const { zoom: z0 } = computeFit2DZoom([0, 0, 1, 1], 100, 100, 0, 0);
    const { zoom: z1 } = computeFit2DZoom([0, 0, 1, 1], 100, 100, 0, 0.2);
    // With padExtra=0.2 the effective scale factor is (1 - 2*0.2) = 0.6× smaller
    expect(z1).toBeLessThan(z0);
    expect(z1).toBeCloseTo(Math.log2(90 * 0.6), 1);
  });

  it('accounts for map rotation (45° increases required viewport)', () => {
    const { zoom: z0 } = computeFit2DZoom([0, 0, 1, 1], 100, 100, 0, 0);
    const { zoom: z45 } = computeFit2DZoom([0, 0, 1, 1], 100, 100, 45, 0);
    // A rotated 1×1 bounding box occupies more space, so zoom must be smaller
    expect(z45).toBeLessThan(z0);
  });

  it('handles zero-height bounds without crashing', () => {
    const { zoom } = computeFit2DZoom([0, 0, 1, 0], 100, 100, 0, 0);
    expect(isFinite(zoom)).toBe(true);
  });

  it('viewport wider than tall uses height for a tall world', () => {
    // world is taller (1×2) so height is the limiting axis in a 100×100 viewport
    const { zoom } = computeFit2DZoom([0, 0, 1, 2], 100, 100, 0, 0);
    expect(zoom).toBeCloseTo(Math.log2((100 / 2) * 0.9), 1);
  });
});

// ---------------------------------------------------------------------------
// computeFit3DState
// ---------------------------------------------------------------------------

describe('computeFit3DState', () => {
  it('returns centroid as target for a unit cube', () => {
    const { cx, cy, cz } = computeFit3DState([0, 0, 0, 2, 2, 2], 100, 100);
    expect(cx).toBeCloseTo(1);
    expect(cy).toBeCloseTo(1);
    expect(cz).toBeCloseTo(1);
  });

  it('zoom is based on the bounding-sphere diagonal, not a single axis', () => {
    // A flat box (dz ≈ 0) vs a cube with same XY span: zoom should differ.
    const { zoom: zCube } = computeFit3DState([0, 0, 0, 1, 1, 1], 100, 100);
    const { zoom: zFlat } = computeFit3DState([0, 0, 0, 1, 1, 0.001], 100, 100);
    // Cube diagonal ≈ √3 > flat diagonal ≈ √2, so cube needs smaller zoom
    expect(zCube).toBeLessThan(zFlat);
  });

  it('larger viewport gives higher zoom for the same bounds', () => {
    const { zoom: z100 } = computeFit3DState([0, 0, 0, 1, 1, 1], 100, 100);
    const { zoom: z200 } = computeFit3DState([0, 0, 0, 1, 1, 1], 200, 200);
    expect(z200).toBeGreaterThan(z100);
    expect(z200 - z100).toBeCloseTo(1, 1); // doubling viewport = +1 zoom step
  });
});

// ---------------------------------------------------------------------------
// computeGridFaceVisibility
// ---------------------------------------------------------------------------

/** Build a minimal GridSeg for testing. */
function seg(axis: 0 | 1 | 2, side: 0 | 1, isAccent = false): GridSeg {
  return {
    src: [0, 0, 0],
    tgt: [1, 0, 0],
    color: [120, 120, 120, 90],
    axis,
    side,
    isAccent,
  };
}

describe('computeGridFaceVisibility', () => {
  it('returns empty list when camera is exactly sideways (factor=0)', () => {
    // camZ = 0, camX = 0, camY = 1 → all Z-face factors are 0
    const segs = [seg(2, 0)]; // floor, min-Z face
    const visible = computeGridFaceVisibility(segs, 0, 1, 0, 1);
    expect(visible).toHaveLength(0);
  });

  it('shows the floor (axis=2, side=0) when looking from above (camZ > 0)', () => {
    const segs = [seg(2, 0)]; // floor, min-Z face
    // Looking from above: camZ > 0 → isBackFace for side=0 when camZ >= 0
    const visible = computeGridFaceVisibility(segs, 0, 0, 0.5, 1);
    expect(visible).toHaveLength(1);
    expect(visible[0].alpha).toBeGreaterThan(0);
  });

  it('shows the ceiling (axis=2, side=1) when looking from below (camZ < 0)', () => {
    const segs = [seg(2, 1)]; // ceiling, max-Z face
    const visible = computeGridFaceVisibility(segs, 0, 0, -0.5, 1);
    expect(visible).toHaveLength(1);
  });

  it('does not show floor when looking from below', () => {
    const segs = [seg(2, 0)]; // floor
    const visible = computeGridFaceVisibility(segs, 0, 0, -0.5, 1);
    expect(visible).toHaveLength(0);
  });

  it('opacity multiplier scales alpha', () => {
    const segs = [seg(2, 0)];
    const v1 = computeGridFaceVisibility(segs, 0, 0, 1, 1);
    const v05 = computeGridFaceVisibility(segs, 0, 0, 1, 0.5);
    if (v1.length && v05.length) {
      expect(v05[0].alpha).toBeCloseTo(v1[0].alpha * 0.5, 5);
    }
  });

  it('accent lines get higher base alpha than normal lines', () => {
    const normal = seg(2, 0, false);
    const accent = seg(2, 0, true);
    const vNormal = computeGridFaceVisibility([normal], 0, 0, 1, 1);
    const vAccent = computeGridFaceVisibility([accent], 0, 0, 1, 1);
    if (vNormal.length && vAccent.length) {
      expect(vAccent[0].alpha).toBeGreaterThan(vNormal[0].alpha);
    }
  });

  it('filters out segments with alpha ≤ 0.004', () => {
    // Near-zero camZ means factor is near 0, alpha will be below threshold
    const segs = [seg(2, 0)];
    // ss(0.15, 0.35, 0.16) = ss at x=0.16 ≈ tiny
    const visible = computeGridFaceVisibility(segs, 0, 0, 0.16, 0.001);
    // With opacity=0.001, alpha will be very small
    expect(visible.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// CameraState.fit dims guard (R2 #13 fix)
// ---------------------------------------------------------------------------

/** Build a minimal CameraState mock for testing fit(). */
function makeCam(dims: 2 | 3, rotationOrbit: number): CameraState {
  const host: CameraHost = {
    container: { clientWidth: 400, clientHeight: 400 } as unknown as HTMLElement,
    setDeckProps(_p: unknown) {},
    getViewports() {
      return [];
    },
    hasViewManager() {
      return false;
    },
    render() {},
    getDeck() {
      return {};
    },
  };
  const initState = {
    target: [0, 0, 0] as [number, number, number],
    zoom: 0,
    rotationX: dims === 2 ? 90 : 20,
    rotationOrbit,
  };
  const cam = new CameraState(host, initState);
  cam.dims = dims;
  return cam;
}

describe('CameraState.notifyViewChange', () => {
  it('fires the registered onViewChange callback with the given zoom', () => {
    // notifyViewChange is called by both applyViewState (zoomTo, fit3D, etc.) and by
    // ScatterRenderer's onViewStateChange when deck.gl's controller moves the camera.
    // zoomTo() → applyViewState → notifyViewChange, so label zoom updates always fire.
    const cam = makeCam(2, 0);
    const calls: number[] = [];
    cam.onViewChange((z) => calls.push(z));
    cam.notifyViewChange(7.25);
    expect(calls).toEqual([7.25]);
  });

  it('is a no-op when no callback is registered', () => {
    const cam = makeCam(2, 0);
    expect(() => cam.notifyViewChange(3)).not.toThrow();
  });
});

describe('CameraState.zoomTo and getViewState', () => {
  it('zoomTo sets zoom and fires the view-change callback', () => {
    const cam = makeCam(2, 0);
    const calls: number[] = [];
    cam.onViewChange((z) => calls.push(z));
    cam.zoomTo(5);
    expect(cam.getViewState().zoom).toBe(5);
    expect(calls).toEqual([5]);
  });

  it('zoomTo with target updates target and sets userMoved', () => {
    const cam = makeCam(2, 0);
    cam.zoomTo(3, [1, 2, 0]);
    const vs = cam.getViewState();
    expect(vs.zoom).toBe(3);
    expect((vs.target as number[])[0]).toBeCloseTo(1);
    expect((vs.target as number[])[1]).toBeCloseTo(2);
    expect(cam.userMoved).toBe(true);
  });

  it('zoomTo preserves existing target when no target is passed', () => {
    const cam = makeCam(2, 0);
    cam.zoomTo(2, [4, 5, 0]);
    cam.zoomTo(6);
    const vs = cam.getViewState();
    expect(vs.zoom).toBe(6);
    expect((vs.target as number[])[0]).toBeCloseTo(4);
  });
});

describe('CameraState.fit dims guard', () => {
  it('in 3D, fit zoom is unaffected by rotationOrbit (guard passes 0)', () => {
    // Without the guard, rotationOrbit=45 would make computeFit2DZoom treat the extent
    // as rotated and produce a smaller zoom — this test fails without the fix.
    const cam0 = makeCam(3, 0);
    const cam45 = makeCam(3, 45);
    cam0.fit([0, 0, 1, 1], true);
    cam45.fit([0, 0, 1, 1], true);
    expect(cam0.fittedZoom).toBeCloseTo(cam45.fittedZoom, 10);
  });

  it('in 2D, fit zoom IS affected by rotationOrbit (rotation passed through)', () => {
    // Guard must NOT suppress the rotation in 2D mode — this test verifies that.
    const cam0 = makeCam(2, 0);
    const cam45 = makeCam(2, 45);
    cam0.fit([0, 0, 1, 1], true);
    cam45.fit([0, 0, 1, 1], true);
    // A 45° rotated 1×1 bounding box needs more space → smaller zoom
    expect(cam45.fittedZoom).toBeLessThan(cam0.fittedZoom);
  });
});
