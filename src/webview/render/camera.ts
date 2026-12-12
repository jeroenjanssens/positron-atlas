/**
 * CameraState — camera and navigation state extracted from ScatterRenderer.
 *
 * Owns all view-state, dimensionality, orbit/zoom helpers, keyboard navigation,
 * fit / fly-to, 3D camera presets, and grid-mode view management.
 *
 * ScatterRenderer holds a `cam: CameraState` instance and delegates public
 * camera methods to it; the renderer's public API is unchanged.
 *
 * Pure computation helpers (computeFit2DZoom, computeFit3DState) are also
 * exported for unit testing.
 */

import { LinearInterpolator, OrbitView, type OrbitViewState, type Viewport } from '@deck.gl/core';
import type { NavigationSettings } from '../../shared/protocol';
import type { GridLayout } from '../atlas/grid';
import { GRID_TOP_BAND_PX, gridViewRects } from '../atlas/grid';
import { NavController } from './controller';
import { DepthFadeExtension } from './extensions';
import { buildGridViews } from './gridViews';

/** Height of the plot toolbar plus the search box, kept free when fitting the view. */
export const FIT_TOP_PX = 76;

/**
 * rotationX value used for the top-down 2D OrbitView (looking straight down the Z axis).
 * Empirically: orbitAxis='Z', rotationX=90 places the camera above the XY plane looking down.
 */
export const ORBIT_2D_ROTATION_X = 90;

// ---------------------------------------------------------------------------
// Pure computation helpers (unit-testable, no side effects)
// ---------------------------------------------------------------------------

/**
 * Compute the zoom level and world-space camera target that fit the given 2D
 * bounding box into the viewport.
 *
 * @param b         World-space bounding box [minX, minY, maxX, maxY].
 * @param viewW     Effective viewport width in CSS pixels (after subtracting padRight).
 * @param viewH     Effective viewport height in CSS pixels (after subtracting top offset).
 * @param padRight  Pixels reserved on the right for the legend (already subtracted from viewW).
 * @param padExtra  Fractional extra margin (0–1) on all sides.
 * @param rotationOrbit  Current 2D map rotation in degrees (0 = north-up).
 * @param scale     Optional override for the pixels-per-world-unit scale (used by worldPerScreenPixel tests).
 * @returns { zoom, cx, cy } — the new zoom level and world-space centre.
 */
export function computeFit2DZoom(
  b: [number, number, number, number],
  viewW: number,
  viewH: number,
  rotationOrbit: number,
  padExtra: number,
): { zoom: number } {
  const dx = Math.max(b[2] - b[0], 1e-6);
  const dy = Math.max(b[3] - b[1], 1e-6);
  const theta = ((rotationOrbit ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(theta));
  const sn = Math.abs(Math.sin(theta));
  const rw = dx * c + dy * sn;
  const rh = dx * sn + dy * c;
  const scale = Math.min(viewW / rw, viewH / rh) * 0.9 * (1 - 2 * padExtra);
  return { zoom: Math.log2(scale) };
}

/**
 * Compute the OrbitViewState for a 3D fit to [minX, minY, minZ, maxX, maxY, maxZ] bounds.
 * Returns target centroid and zoom sized to show the full bounding sphere.
 */
export function computeFit3DState(
  b: [number, number, number, number, number, number],
  viewW: number,
  viewH: number,
): { zoom: number; cx: number; cy: number; cz: number } {
  const cx = (b[0] + b[3]) / 2;
  const cy = (b[1] + b[4]) / 2;
  const cz = (b[2] + b[5]) / 2;
  const dx = Math.max(b[3] - b[0], 1e-6);
  const dy = Math.max(b[4] - b[1], 1e-6);
  const dz = Math.max(b[5] - b[2], 1e-6);
  // Use the full 3-D bounding-sphere diagonal so the whole box is always
  // in front of the near plane regardless of camera angle.
  const size = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const zoom = Math.log2((Math.min(viewW, viewH) * 0.75) / size);
  return { zoom, cx, cy, cz };
}

// ---------------------------------------------------------------------------
// Host interface (injected by ScatterRenderer)
// ---------------------------------------------------------------------------

/** Callbacks ScatterRenderer provides to CameraState. */
export interface CameraHost {
  /** The container element (parent of deck.gl canvases). */
  container: HTMLElement;
  /** Set props on the underlying deck.gl Deck instance. */
  setDeckProps(props: unknown): void;
  /** Return active viewports (may be empty before deck initialises). */
  getViewports(): Viewport[];
  /** True when deck.gl's internal viewManager has been created. */
  hasViewManager(): boolean;
  /** Trigger a full layer rebuild + re-render. */
  render(): void;
  /** Return the raw deck.gl Deck instance (needed by NavController). */
  getDeck(): unknown;
}

// ---------------------------------------------------------------------------
// CameraState
// ---------------------------------------------------------------------------

/**
 * Holds all camera / navigation state and implements every public camera method
 * of ScatterRenderer (fit, flyTo, orbit, zoom, presets, navController, …).
 *
 * ScatterRenderer delegates to this class; the renderer's public API stays intact.
 */
export class CameraState {
  viewState: OrbitViewState;
  /** Current output dimensionality: 2 = top-down OrbitView, 3 = perspective OrbitView. */
  dims: 2 | 3 = 2;
  /** Use orthographic projection in 3D. No-op in 2D (always orthographic). */
  ortho3D = false;
  /** Depth-fade strength 0–1 (3D only). 0 = off. */
  depthFadeStrength = 0;
  /** Current depth-fade extension instance (recreated when strength changes). */
  depthFade = new DepthFadeExtension({ strength: 0 });
  userMoved = false;
  /** Zoom level set by the last fit() call. Used for zoom-dependent fine-label visibility. */
  fittedZoom: number = -Infinity;
  /** Bounds, padRight, padExtra from the last fit() call — used to re-fit on canvas resize. */
  _lastFitArgs: { b: [number, number, number, number]; padRight: number; padExtra: number } | null = null;
  /** Canvas physical dimensions from the last onAfterRender — used to detect resizes. */
  _lastCanvasW = 0;
  _lastCanvasH = 0;

  /** True when grid (small multiples) mode is active. */
  gridEnabled = false;
  /** Grid layout string (number of columns × rows). */
  gridLayout: GridLayout = '2x2';
  /**
   * Per-panel RGBA color arrays.  Length == panel count.
   * When null for a panel, the panel's ScatterplotLayers use the PointSet's own colors.
   */
  gridPanelColors: (Uint8Array | null)[] = [];

  /** requestAnimationFrame id of a running camera animation (null when idle). */
  private _camTween: number | null = null;
  /**
   * Eased progress values (k ∈ [0, 1]) recorded inside each rAF step of the most
   * recent setCameraWithTransition call.  Reset to [] at the start of each animation.
   * Exposed for harness assertions; not part of the public production API.
   */
  cameraAnimSamples: number[] = [];
  /**
   * Incremented each time a setCameraWithTransition animation completes normally
   * (reaches k=1).  Harness scenarios poll this to know when an animation is done
   * without depending on wall-clock rAF timing.
   */
  cameraAnimCount = 0;
  /**
   * When non-null each rAF step of setCameraWithTransition advances by exactly
   * this many ms instead of reading performance.now(), making the frame count
   * deterministic for harness tests.  Production code leaves this null.
   */
  private _animFrameStepMs: number | null = null;
  private viewChangeCallback: ((zoom: number) => void) | null = null;
  /** Custom pointer + wheel handler for preset-specific navigation. */
  private navController: NavController | null = null;
  /** Callback to get the current tool (for CAD left-drag routing). Set by setNavSettings. */
  private getTool: (() => 'pan' | 'lasso' | 'annotate') | null = null;

  constructor(
    private host: CameraHost,
    initState: OrbitViewState,
  ) {
    this.viewState = initState;
  }

  // ---- Internal helpers ---------------------------------------------------

  /**
   * Set the camera and tell Atlas it moved. Every camera change outside deck.gl's own
   * controller (keys, presets, animations, the navigation controller) must go through
   * here: Atlas keeps the 3D hover index in screen space and rebuilds it only on this
   * notification, so a move that skips it leaves hovering on the points' old screen positions.
   */
  applyViewState(vs: OrbitViewState): void {
    this.viewState = vs;
    this.host.setDeckProps({ viewState: vs as unknown as Record<string, unknown> });
    this.viewChangeCallback?.(typeof vs.zoom === 'number' ? vs.zoom : 0);
  }

  /** The fixed top-down tilt and the current rotation of the 2D map (kept by every fit). */
  view2DOrientation(): Partial<OrbitViewState> {
    if (this.dims !== 2) return {};
    const vs = this.viewState as OrbitViewState;
    return {
      rotationX: ORBIT_2D_ROTATION_X,
      rotationOrbit: vs.rotationOrbit ?? 0,
      minRotationX: ORBIT_2D_ROTATION_X,
      maxRotationX: ORBIT_2D_ROTATION_X,
    };
  }

  /**
   * The world-space vector that a screen offset of (sx, sy) pixels (y down) covers at
   * `scale` pixels per world unit, in the current 2D orientation. Uses the live viewport
   * when there is one, so it follows deck.gl's own rotation convention.
   */
  worldPerScreenPixel(sx: number, sy: number, scale: number): [number, number] {
    const vp = this.viewport();
    if (vp && this.dims === 2) {
      const vpScale = 2 ** vp.zoom;
      const o = vp.unproject([vp.width / 2, vp.height / 2]);
      const ux = vp.unproject([vp.width / 2 + 1, vp.height / 2]);
      const uy = vp.unproject([vp.width / 2, vp.height / 2 + 1]);
      const k = vpScale / scale;
      return [(sx * (ux[0] - o[0]) + sy * (uy[0] - o[0])) * k, (sx * (ux[1] - o[1]) + sy * (uy[1] - o[1])) * k];
    }
    // No viewport yet: north-up (screen y points down, world y up).
    return [sx / scale, -sy / scale];
  }

  /**
   * The current viewport, or undefined before deck.gl has initialized (getViewports
   * asserts then; callers such as the viewer's per-frame 3D hit index run that early).
   */
  viewport(): Viewport | undefined {
    if (!this.host.hasViewManager()) return undefined;
    const vps = this.host.getViewports();
    if (!vps?.length) return undefined;
    // In grid mode, return the first panel's viewport for unproject/project operations.
    if (this.gridEnabled) return vps.find((v) => v.id === 'panel-0') ?? vps[0];
    return vps[0];
  }

  // ---- Camera movement ----------------------------------------------------

  onViewChange(cb: (zoom: number) => void): void {
    this.viewChangeCallback = cb;
  }

  /**
   * Invoke the view-change callback with the given zoom level.
   * Called by ScatterRenderer's onViewStateChange when deck.gl's controller moves the
   * camera (outside of applyViewState), so the external view-change listener is always
   * notified regardless of which code path moved the camera.
   */
  notifyViewChange(zoom: number): void {
    this.viewChangeCallback?.(zoom);
  }

  /** Fit the view to the given bounds unless the user has panned/zoomed (force overrides). */
  fit(b: [number, number, number, number], force = false, padRight = 0, padExtra = 0): void {
    if (this.userMoved && !force) return;
    if (force) this.userMoved = false;
    // In grid mode, fit to a single panel's dimensions (no toolbar offset inside panels).
    let fullW = this.host.container.clientWidth || 800;
    let fullH = this.host.container.clientHeight || 600;
    let top: number;
    if (this.gridEnabled) {
      const rects = gridViewRects(this.gridLayout, fullW, fullH, GRID_TOP_BAND_PX);
      const r = rects[0] ?? { w: fullW, h: fullH - GRID_TOP_BAND_PX };
      fullW = r.w;
      fullH = r.h;
      top = 0;
      padRight = 0;
    } else {
      // Keep the band under the plot toolbar and search box (top left) free of data.
      top = fullH > 300 ? FIT_TOP_PX : 0;
    }
    const pad = fullW - padRight > 200 ? padRight : 0;
    const w = fullW - pad;
    const h = fullH - top;
    // In 3D the camera orbits freely; ignore the current rotationOrbit so that fit() does not
    // treat the data extent as rotated and produce a spuriously small zoom after the user has
    // orbited. In 2D the map may be rotated, so the actual rotation is passed through.
    const fitRotation = this.dims === 2 ? ((this.viewState as OrbitViewState).rotationOrbit ?? 0) : 0;
    const { zoom } = computeFit2DZoom(b, w, h, fitRotation, padExtra);
    // Store args so onAfterRender can re-apply the fit if the canvas resizes.
    this._lastFitArgs = { b, padRight, padExtra };
    // Shift the target so the data sits left of the legend and below the toolbar:
    // the data centre must appear (-pad/2, +top/2) screen pixels from the screen centre.
    const scale = 2 ** zoom;
    const [ox, oy] = this.worldPerScreenPixel(-pad / 2, top / 2, scale);
    const cx = (b[0] + b[2]) / 2 - ox;
    const cy = (b[1] + b[3]) / 2 - oy;
    // In 3D: preserve the current camera orientation (rotationX, rotationOrbit) so that
    // fit() does not reset the user's tilt and pan angle, mirroring flyToPoint().
    const orientation = this.dims === 2 ? this.view2DOrientation() : (this.viewState as OrbitViewState);
    this.viewState = { ...orientation, target: [cx, cy, 0], zoom };
    this.fittedZoom = zoom; // Record overview zoom for fine-label threshold
    this.host.setDeckProps({ viewState: this.viewState as unknown as Record<string, unknown> });
  }

  /**
   * Fly to a world-space position with an animated transition.
   * Keeps the current zoom level; only the camera target moves.
   */
  flyToPoint(wx: number, wy: number, durationMs: number, reduced = false, wz = 0): void {
    const target = [wx, wy, wz];
    const zoom = this.currentZoom();
    const orientation = this.dims === 2 ? this.view2DOrientation() : (this.viewState as OrbitViewState);
    const base: OrbitViewState = { ...orientation, target, zoom } as OrbitViewState;
    if (!reduced && durationMs > 0) {
      const animated = {
        ...base,
        transitionDuration: durationMs,
        transitionInterpolator: new LinearInterpolator({
          transitionProps: { compare: ['target', 'zoom'], required: ['target', 'zoom'] },
        }),
        transitionEasing: (t: number) => 1 - (1 - t) ** 3, // cubic ease-out
      };
      this.viewState = base;
      this.host.setDeckProps({ viewState: animated as unknown as Record<string, unknown> });
    } else {
      this.viewState = base;
      this.host.setDeckProps({ viewState: base as unknown as Record<string, unknown> });
    }
    this.userMoved = true;
  }

  /**
   * Fit the 3D view to [minX, minY, minZ, maxX, maxY, maxZ] bounds.
   * Sets the target to the centroid and zoom to show all points.
   */
  fit3D(b: [number, number, number, number, number, number], force = false): void {
    if (this.userMoved && !force) return;
    if (force) this.userMoved = false;
    let w = this.host.container.clientWidth || 800;
    let h = this.host.container.clientHeight || 600;
    if (this.gridEnabled) {
      const rects = gridViewRects(this.gridLayout, w, h, GRID_TOP_BAND_PX);
      const r = rects[0] ?? { w, h: h - GRID_TOP_BAND_PX };
      w = r.w;
      h = r.h;
    }
    const { zoom, cx, cy, cz } = computeFit3DState(b, w, h);
    const orbitState: OrbitViewState = {
      target: [cx, cy, cz],
      zoom,
      rotationX: 20,
      rotationOrbit: 0,
    };
    this.applyViewState(orbitState);
  }

  /**
   * Rotate the orbit view by `degrees` around the orbit axis (Z).
   * Used by auto-rotate animation (T3).
   */
  rotateOrbit(degrees: number): void {
    if (this.dims !== 3) return;
    const vs = this.viewState as OrbitViewState;
    const next: OrbitViewState = {
      ...vs,
      rotationOrbit: ((vs.rotationOrbit ?? 0) + degrees) % 360,
    };
    this.applyViewState(next);
  }

  /** Reset the 3D camera to the initial position (T3). */
  resetCamera3D(): void {
    if (this.dims !== 3) return;
    this.userMoved = false;
    const vs = this.viewState as OrbitViewState;
    const next: OrbitViewState = { ...vs, rotationX: 20, rotationOrbit: 0 };
    this.applyViewState(next);
  }

  /** Set the 2D map rotation angle (degrees, clockwise positive). Only active in 2D mode. */
  setRotation2D(angleDeg: number): void {
    if (this.dims !== 2) return;
    const vs = this.viewState as OrbitViewState;
    const next: OrbitViewState = {
      ...vs,
      rotationOrbit: angleDeg % 360,
      minRotationX: ORBIT_2D_ROTATION_X,
      maxRotationX: ORBIT_2D_ROTATION_X,
    };
    this.applyViewState(next);
  }

  /** Adjust the 2D map rotation by a delta (degrees, positive = clockwise). Only active in 2D mode. */
  adjustRotation2D(deltaDeg: number): void {
    if (this.dims !== 2) return;
    this.userMoved = true;
    const current = (this.viewState as OrbitViewState).rotationOrbit ?? 0;
    this.setRotation2D(current + deltaDeg);
  }

  /** Return the current 2D rotation angle in degrees (0 = north-up). Returns 0 in 3D mode. */
  getRotation2D(): number {
    if (this.dims !== 2) return 0;
    return (this.viewState as OrbitViewState).rotationOrbit ?? 0;
  }

  /** Pan the view by a fraction of the viewport size (positive x = right, positive y = down). */
  panByFraction(fracX: number, fracY: number): void {
    this.userMoved = true;
    const vp = this.viewport();
    const vs = this.viewState as OrbitViewState;
    const container = this.host.container;
    if (vp) {
      const cx = container.clientWidth / 2;
      const cy = container.clientHeight / 2;
      const dx = fracX * container.clientWidth;
      const dy = fracY * container.clientHeight;
      const c = vp.unproject([cx, cy]);
      const p = vp.unproject([cx + dx, cy + dy]);
      const target = vs.target as number[];
      const next: OrbitViewState = {
        ...vs,
        target: [target[0] + (c[0] - p[0]), target[1] + (c[1] - p[1]), target[2] ?? 0] as [number, number, number],
      };
      this.applyViewState(next);
    } else {
      const scale = 2 ** (vs.zoom as number);
      const target = vs.target as number[];
      const dx = (fracX * container.clientWidth) / scale;
      const dy = (fracY * container.clientHeight) / scale;
      const next: OrbitViewState = {
        ...vs,
        target: [target[0] + dx, target[1] + dy, target[2] ?? 0] as [number, number, number],
      };
      this.applyViewState(next);
    }
  }

  /** Adjust the zoom level by `delta` deck.gl zoom units (positive = zoom in). */
  adjustZoom(delta: number): void {
    this.userMoved = true;
    const vs = this.viewState as OrbitViewState;
    const next: OrbitViewState = { ...vs, zoom: (vs.zoom as number) + delta };
    this.applyViewState(next);
  }

  /**
   * Move the camera to `zoom`, optionally recentring at `target`.
   * Sets userMoved=true so a subsequent fit() does not undo the move.
   *
   * This is the public harness-friendly API for camera control. Harness scenarios
   * call `a.renderer.zoomTo(zoom, target)` instead of writing internal state directly.
   */
  zoomTo(zoom: number, target?: [number, number, number]): void {
    this.userMoved = true;
    const vs = this.viewState as OrbitViewState;
    const next: OrbitViewState = target ? { ...vs, zoom, target } : { ...vs, zoom };
    this.applyViewState(next);
  }

  /**
   * Returns the current view state (read-only by convention).
   * Harness scenarios call `a.renderer.getViewState()` to read zoom and target
   * without accessing internal `cam` state directly.
   */
  getViewState(): OrbitViewState {
    return this.viewState;
  }

  /** Set a camera preset: top (looking down Z), front (facing Y), or side (facing X). */
  setCameraPreset(preset: 'top' | 'front' | 'side'): void {
    if (this.dims !== 3) return;
    const vs = this.viewState as OrbitViewState;
    const angles = {
      top: { rotationX: 90, rotationOrbit: 0 },
      front: { rotationX: 0, rotationOrbit: 0 },
      side: { rotationX: 0, rotationOrbit: 90 },
    };
    const next: OrbitViewState = { ...vs, ...angles[preset] };
    this.userMoved = true;
    this.applyViewState(next);
  }

  /** True when a setCameraWithTransition animation is in flight. */
  isCameraAnimating(): boolean {
    return this._camTween !== null;
  }

  /** Stop a running camera animation, leaving the camera where it is. */
  cancelCameraAnimation(): void {
    if (this._camTween !== null) cancelAnimationFrame(this._camTween);
    this._camTween = null;
  }

  /**
   * Override the per-frame time increment used by setCameraWithTransition.
   * When set to a positive number, each rAF step advances by exactly that many ms
   * instead of reading wall-clock time, making the frame count and easing curve
   * deterministic for harness stress tests.
   * Pass null to restore production (wall-clock) behaviour.
   */
  setAnimationFrameStep(ms: number | null): void {
    this._animFrameStepMs = ms;
  }

  /**
   * Animate the camera to a new 3D orientation, easing in and out over `durationMs`.
   * The orbit angle takes the shorter way around. No-op in 2D.
   */
  setCameraWithTransition(rotationX: number, rotationOrbit: number, durationMs = 450): void {
    if (this.dims !== 3) return;
    this.cancelCameraAnimation();
    this.cameraAnimSamples = [];
    const from = this.viewState as OrbitViewState;
    const x0 = from.rotationX ?? 0;
    const o0 = from.rotationOrbit ?? 0;
    const dOrbit = ((((rotationOrbit - o0) % 360) + 540) % 360) - 180;
    const dX = rotationX - x0;
    this.userMoved = true;
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
    const t0 = performance.now();
    let accMs = 0;
    const step = (now: number) => {
      if (this._animFrameStepMs !== null) accMs += this._animFrameStepMs;
      const elapsed = this._animFrameStepMs !== null ? accMs : (now - t0);
      const t = Math.min(1, elapsed / Math.max(1, durationMs));
      const k = ease(t);
      this.cameraAnimSamples.push(k);
      const vs = this.viewState as OrbitViewState;
      const next = { ...vs, rotationX: x0 + dX * k, rotationOrbit: o0 + dOrbit * k } as OrbitViewState;
      this.applyViewState(next);
      if (t < 1) {
        this._camTween = requestAnimationFrame(step);
      } else {
        this._camTween = null;
        this.cameraAnimCount++;
        const zoom = typeof next.zoom === 'number' ? next.zoom : 0;
        this.viewChangeCallback?.(zoom);
      }
    };
    this._camTween = requestAnimationFrame(step);
  }

  /**
   * Adjust the 3D orbit angle and tilt directly (used by the gizmo drag).
   * `deltaOrbit` and `deltaX` are absolute target values, not deltas.
   */
  adjustOrbit3D(rotationOrbit: number, rotationX: number): void {
    if (this.dims !== 3) return;
    const vs = this.viewState as OrbitViewState;
    const clampedX = Math.min(89, Math.max(-89, rotationX));
    const next: OrbitViewState = {
      ...vs,
      rotationOrbit: rotationOrbit % 360,
      rotationX: clampedX,
    };
    this.userMoved = true;
    this.applyViewState(next);
  }

  /** Return the current 3D camera orientation, or null when not in 3D mode. */
  getViewState3D(): { rotationX: number; rotationOrbit: number; target: [number, number, number] } | null {
    if (this.dims !== 3) return null;
    const vs = this.viewState as OrbitViewState;
    return {
      rotationX: vs.rotationX ?? 20,
      rotationOrbit: vs.rotationOrbit ?? 0,
      target: (vs.target as [number, number, number]) ?? [0, 0, 0],
    };
  }

  /** Current zoom level. */
  currentZoom(): number {
    return typeof this.viewState.zoom === 'number' ? this.viewState.zoom : 0;
  }

  // ---- Dimensionality -----------------------------------------------------

  /**
   * Switch between 2D (top-down orthographic OrbitView) and 3D (perspective OrbitView).
   * Resets the view state and rebuilds the Deck instance properties.
   */
  setDims(dims: 2 | 3): void {
    if (this.dims === dims) return;
    this.dims = dims;
    this.userMoved = false;
    if (dims === 3) {
      const orbitState: OrbitViewState = {
        target: [0, 0, 0],
        zoom: 0,
        rotationX: 20,
        rotationOrbit: 0,
      };
      this.viewState = orbitState;
      this.host.setDeckProps({
        views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: this.ortho3D }),
        viewState: orbitState,
        controller: { scrollZoom: { speed: 0.01, smooth: false }, doubleClickZoom: false, dragMode: 'rotate' },
      });
    } else {
      const orthoState: OrbitViewState = {
        target: [0, 0, 0],
        zoom: 0,
        rotationX: ORBIT_2D_ROTATION_X,
        rotationOrbit: 0,
        minRotationX: ORBIT_2D_ROTATION_X,
        maxRotationX: ORBIT_2D_ROTATION_X,
      };
      this.viewState = orthoState;
      this.host.setDeckProps({
        views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: true }),
        viewState: orthoState,
        controller: {
          scrollZoom: { speed: 0.01, smooth: false },
          doubleClickZoom: true,
          dragMode: 'pan',
        },
      });
    }
    // If grid mode is active, rebuild views with the new orthographic setting.
    if (this.gridEnabled) {
      const orthographic = dims === 2 || this.ortho3D;
      const w = this.host.container.clientWidth || 800;
      const h = this.host.container.clientHeight || 600;
      const views = buildGridViews(this.gridLayout, w, h, orthographic, GRID_TOP_BAND_PX);
      this.host.setDeckProps({ views, viewState: this.viewState });
    }
    this.host.render();
  }

  /** Set orthographic / perspective projection for 3D. No-op in 2D (always orthographic). */
  setOrtho3D(v: boolean): void {
    if (this.ortho3D === v) return;
    this.ortho3D = v;
    if (this.dims === 3) {
      this.host.setDeckProps({ views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: v }) });
    }
    this.host.render();
  }

  /** Toggle orthographic / perspective for 3D (keybinding key 5). */
  toggleOrtho3D(): void {
    this.setOrtho3D(!this.ortho3D);
  }

  /** Whether orthographic 3D is active. */
  get isOrtho3D(): boolean {
    return this.ortho3D;
  }

  /**
   * Set depth-fade strength (0 = off, 1 = full effect) for 3D mode.
   */
  setDepthFadeStrength(v: number): void {
    const clamped = Math.max(0, Math.min(1, v));
    if (this.depthFadeStrength === clamped) return;
    this.depthFadeStrength = clamped;
    if (clamped > 0) {
      this.depthFade = new DepthFadeExtension({ strength: clamped });
    }
    this.host.render();
  }

  /**
   * @deprecated Use setDepthFadeStrength instead.
   * Kept for compatibility: true → strength 1, false → strength 0.
   */
  setDepthFade(v: boolean): void {
    this.setDepthFadeStrength(v ? 1 : 0);
  }

  /**
   * Restore a 3D camera state directly (viewer blob restore).
   * Sets target, zoom, rotationX, rotationOrbit and orthographic in one call.
   */
  restoreCamera3D(state: {
    target: [number, number, number];
    zoom: number;
    rotationX: number;
    rotationOrbit: number;
    orthographic: boolean;
  }): void {
    if (this.dims !== 3) return;
    this.ortho3D = state.orthographic;
    const vs: OrbitViewState = {
      target: state.target,
      zoom: state.zoom,
      rotationX: state.rotationX,
      rotationOrbit: state.rotationOrbit,
    };
    this.viewState = vs;
    this.host.setDeckProps({
      views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: state.orthographic }),
      viewState: vs,
    });
    this.userMoved = true; // prevent auto-fit from resetting the restored camera
    this.host.render();
  }

  // ---- Navigation settings ------------------------------------------------

  /**
   * Apply navigation preset and option settings to the deck.gl controller.
   */
  setNavSettings(settings: NavigationSettings, dims: 2 | 3, getTool?: () => 'pan' | 'lasso' | 'annotate'): void {
    if (getTool) this.getTool = getTool;
    const dragMode: 'pan' | 'rotate' = dims === 3 ? 'rotate' : 'pan';
    this.host.setDeckProps({
      controller: {
        scrollZoom: settings.scrollGesture === 'pan' ? false : { speed: 0.01, smooth: false },
        doubleClickZoom: dims === 2,
        dragMode,
      },
    });

    if (this.navController) {
      this.navController.update(settings, dims);
    } else {
      this.navController = new NavController(
        {
          getDeck: () => this.host.getDeck(),
          getViewState: () => this.viewState as OrbitViewState,
          setViewState: (vs: OrbitViewState) => {
            this.applyViewState(vs);
          },
          container: this.host.container,
          getTool: () => this.getTool?.() ?? 'pan',
        },
        settings,
        dims,
      );
    }
  }

  // ---- Grid mode ----------------------------------------------------------

  /**
   * Enable or disable grid mode (small multiples).
   */
  setGrid(enabled: boolean, layout: GridLayout, panelColors: (Uint8Array | null)[]): void {
    const wasEnabled = this.gridEnabled;
    this.gridEnabled = enabled;
    this.gridLayout = layout;
    this.gridPanelColors = panelColors;

    if (enabled) {
      const w = this.host.container.clientWidth || 800;
      const h = this.host.container.clientHeight || 600;
      const orthographic = this.dims === 2 || this.ortho3D;
      const views = buildGridViews(layout, w, h, orthographic, GRID_TOP_BAND_PX);
      this.host.setDeckProps({ views, viewState: this.viewState });
    } else if (wasEnabled) {
      this.host.setDeckProps({
        views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: this.dims === 2 || this.ortho3D }),
        viewState: this.viewState,
      });
    }
    this.host.render();
  }

  // ---- Grid helpers -------------------------------------------------------

  /**
   * Rebuild the deck.gl grid views from the current container dimensions.
   * Call after the container resizes so viewport bounds stay in sync.
   * Also notifies the view-change listener so the 3D hit index is rebuilt.
   */
  rebuildGridViews(): void {
    if (!this.gridEnabled) return;
    const w = this.host.container.clientWidth || 800;
    const h = this.host.container.clientHeight || 600;
    const orthographic = this.dims === 2 || this.ortho3D;
    const views = buildGridViews(this.gridLayout, w, h, orthographic, GRID_TOP_BAND_PX);
    this.host.setDeckProps({ views });
    // Invalidate the 3D hit index — it was built for the old panel dimensions.
    if (this.dims === 3) {
      this.notifyViewChange(typeof this.viewState.zoom === 'number' ? this.viewState.zoom : 0);
    }
  }

  // ---- Lifecycle ----------------------------------------------------------

  /**
   * Destroy only the navigation controller (pointer/wheel overrides).
   * Does NOT cancel running camera animations — the renderer calls this when
   * navigation settings change, while animations may still be in flight.
   */
  destroyNavController(): void {
    this.navController?.destroy();
    this.navController = null;
  }

  /**
   * Full teardown: cancel any running camera animation and destroy the nav controller.
   * Called when the renderer itself is destroyed.
   */
  destroy(): void {
    this.cancelCameraAnimation();
    this.destroyNavController();
  }
}
