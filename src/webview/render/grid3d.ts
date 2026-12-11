/**
 * GridCanvas3D — Canvas2D overlay for the 3D floor/wall grid.
 *
 * The grid is drawn on a Canvas2D element placed *before* the deck.gl canvas in
 * DOM order so it renders behind the scatter points.  Segments are projected from
 * world space to screen space each frame using the deck.gl viewport's project()
 * function.  Face-selection (which of the six box faces is visible from the current
 * camera angle) is computed by `computeGridFaceVisibility` — a pure function that
 * can be unit-tested without any DOM or deck.gl dependency.
 */

import type { GridSeg } from './boxes';

// ---------------------------------------------------------------------------
// Pure computation (unit-testable)
// ---------------------------------------------------------------------------

/** One visible grid segment with its computed canvas alpha. */
export interface VisibleSeg {
  src: number[];
  tgt: number[];
  alpha: number;
}

/**
 * Determine which grid segments are visible from the given camera direction and
 * compute their canvas alpha.
 *
 * @param gridSegs   Full segment array (all six faces), from buildAllGridSegs().
 * @param camX       Normalised camera-to-target direction, X component.
 * @param camY       Normalised camera-to-target direction, Y component.
 * @param camZ       Normalised camera-to-target direction, Z component.
 * @param opacity    Overlay opacity multiplier (0–1) from overlayDescs.
 * @returns Array of segments that should be drawn, with their alpha values.
 */
export function computeGridFaceVisibility(
  gridSegs: GridSeg[],
  camX: number,
  camY: number,
  camZ: number,
  opacity: number,
): VisibleSeg[] {
  const gridBaseAlpha = 90; // 0–255 base alpha for normal grid lines
  const accentBaseAlpha = 170; // 0–255 base alpha for accent (major) grid lines

  // Smoothstep: 0 at x≤edge0, 1 at x≥edge1, cubic in between.
  const ss = (edge0: number, edge1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  const visible: VisibleSeg[] = [];
  for (const seg of gridSegs) {
    let isBackFace: boolean;
    let factor: number;
    if (seg.axis === 2) {
      isBackFace = (seg.side === 0 && camZ >= 0) || (seg.side === 1 && camZ < 0);
      factor = ss(0.15, 0.35, Math.abs(camZ));
    } else if (seg.axis === 1) {
      isBackFace = (seg.side === 1 && camY <= 0) || (seg.side === 0 && camY > 0);
      factor = ss(0.15, 0.35, Math.abs(camY));
    } else {
      isBackFace = (seg.side === 0 && camX >= 0) || (seg.side === 1 && camX < 0);
      factor = ss(0.15, 0.35, Math.abs(camX));
    }
    if (!isBackFace || factor <= 0) continue;
    const baseAlpha = seg.isAccent ? accentBaseAlpha : gridBaseAlpha;
    const alpha = (baseAlpha / 255) * factor * opacity;
    if (alpha > 0.004) visible.push({ src: seg.src, tgt: seg.tgt, alpha });
  }
  return visible;
}

// ---------------------------------------------------------------------------
// GridCanvas3D class
// ---------------------------------------------------------------------------

/** Viewport interface used for projection. */
interface Viewport {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  cameraPosition?: number[];
  project(p: number[]): number[];
}

/**
 * Manages the Canvas2D overlay element used to draw the 3D floor/wall grid
 * behind the deck.gl scatter canvas.
 */
export class GridCanvas3D {
  /** The canvas element (or null before first render). Exposed for harness inspection. */
  canvasEl: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  /**
   * Lazily create the Canvas2D grid canvas and insert it before the deck.gl canvas
   * in the container's DOM so that it renders behind the scatter points.
   */
  private ensureCanvas(container: HTMLElement): HTMLCanvasElement {
    if (this.canvasEl) return this.canvasEl;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none';
    canvas.setAttribute('aria-hidden', 'true');
    // Insert BEFORE deck.gl's canvas (deck.gl's canvas is in the container by now).
    // DOM paint order: earlier = behind, later = in front.  Grid should be behind points.
    const deckCanvas = container.querySelector('canvas');
    if (deckCanvas) {
      container.insertBefore(canvas, deckCanvas);
    } else {
      container.appendChild(canvas);
    }
    this.canvasEl = canvas;
    this.ctx = canvas.getContext('2d');
    return canvas;
  }

  /**
   * Project the 3D floor/wall grid segments onto the Canvas2D overlay and draw them.
   * Called from onAfterRender so the viewport used for projection is always current.
   *
   * @param show             Whether the grid should be visible at all.
   * @param gridSegs         Pre-built segment array from buildAllGridSegs().
   * @param container        The renderer's container element.
   * @param lastViewport     Viewport captured from the most-recent layerFilter call.
   * @param allViewports     All active deck.gl viewports (for multi-panel grid mode).
   * @param viewState        Current OrbitViewState (for rotationOrbit, rotationX).
   * @param lastRenderedVp   Viewport with cameraPosition (may equal lastViewport).
   * @param overlayOpacity   Opacity from the 'data-box' overlay descriptor.
   */
  render(
    show: boolean,
    gridSegs: GridSeg[] | null,
    container: HTMLElement,
    lastViewport: Viewport | null,
    allViewports: Viewport[],
    viewState: { rotationOrbit?: number; rotationX?: number; target?: number[] },
    lastRenderedVp: Viewport | null,
    overlayOpacity: number,
  ): void {
    if (!show || !gridSegs?.length) {
      if (this.ctx && this.canvasEl) {
        this.ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);
      }
      return;
    }

    const canvas = this.ensureCanvas(container);
    const ctx = this.ctx!;

    // Keep physical canvas size in sync with the container.
    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const vp = lastViewport;
    if (!vp) return;

    const orbit = viewState.rotationOrbit ?? 0;
    const rotX = viewState.rotationX ?? 20;

    // Camera direction in world space: taken from the viewport deck.gl actually rendered
    // so it always matches the drawn view.  The angle formula is only a fallback before
    // the first frame.
    let camX: number;
    let camY: number;
    let camZ: number;
    const camVp = lastRenderedVp ?? vp;
    const camPos = camVp?.cameraPosition;
    if (camPos && camPos.length >= 3) {
      const t = (viewState.target as number[] | undefined) ?? [0, 0, 0];
      const dx = camPos[0] - (t[0] ?? 0);
      const dy = camPos[1] - (t[1] ?? 0);
      const dz = camPos[2] - (t[2] ?? 0);
      const d = Math.hypot(dx, dy, dz) || 1;
      camX = dx / d;
      camY = dy / d;
      camZ = dz / d;
    } else {
      const θ = orbit * (Math.PI / 180);
      const φ = rotX * (Math.PI / 180);
      camX = Math.sin(θ) * Math.cos(φ);
      camY = -Math.cos(θ) * Math.cos(φ);
      camZ = Math.sin(φ);
    }

    const visible = computeGridFaceVisibility(gridSegs, camX, camY, camZ, overlayOpacity);

    // Draw once per rendered viewport (one per panel in grid mode).
    const viewports: Viewport[] = allViewports.length ? allViewports : [vp];
    for (const pvp of viewports) {
      const ox = pvp.x ?? 0;
      const oy = pvp.y ?? 0;
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, pvp.width ?? w, pvp.height ?? h);
      ctx.clip();
      ctx.lineWidth = 1;
      for (const seg of visible) {
        const p1 = pvp.project(seg.src);
        const p2 = pvp.project(seg.tgt);
        ctx.strokeStyle = `rgba(120,120,120,${seg.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(ox + p1[0], oy + p1[1]);
        ctx.lineTo(ox + p2[0], oy + p2[1]);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /** Remove the canvas overlay from the DOM. */
  destroy(): void {
    this.canvasEl?.remove();
    this.canvasEl = null;
    this.ctx = null;
  }
}
