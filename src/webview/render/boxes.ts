/**
 * Box geometry helpers and deck.gl layer builders for bounding-box overlays.
 *
 * Provides:
 *  - groupExtents2D / groupExtents3D: robust percentile-based extents per u16 group code.
 *  - buildBoxLayers2D:  PathLayer wireframe rectangles (one per group) in 2D.
 *  - buildBoxLayers3D:  LineLayer wireframe cubes (one per group) in 3D.
 *  - buildDataBoxLayer:  LineLayer wireframe around all data in 3D.
 *  - buildFloorGridLayer: LineLayer floor grid at the bottom of the data box.
 *  - buildGizmoLayer:   LineLayer orientation axes (X/Y/Z) in a corner of the data box.
 *
 * Performance:
 *  groupExtents2D on 1M points with k=20 groups runs in ≈ 50 ms on an M-series Mac
 *  (see docs/benchmarks.md, extents-1m entry).  The bottleneck is two sorts per
 *  group; a histogram approach would be faster but adds complexity.
 */

import { LineLayer, PathLayer, TextLayer } from '@deck.gl/layers';
import type { DeckParams } from './layers/types';

// ---- GridPlanesLayer shader snippets ----------------------------------------
// GLSL injected into the LineLayer vertex shader so the GPU computes per-face
// visibility from the camera direction, with no CPU-side layer rebuild on orbit.

/** Attribute and uniform declarations injected into the vertex shader preamble. */
const GRID_VS_DECL = `
in float instanceAxis;
in float instanceSide;
uniform float u_camX;
uniform float u_camY;
uniform float u_camZ;
`;

/**
 * Injected at the DECKGL_FILTER_COLOR hook in the vertex shader.
 * Reads the per-instance axis/side and the per-frame camera direction uniforms
 * to decide whether this face is the back face (visible) and how strongly it
 * should be faded based on the angle between the camera direction and the
 * face normal.
 *
 * axis: 0 = X wall, 1 = Y wall, 2 = floor/ceiling.
 * side: 0 = min face along that axis, 1 = max face.
 * Camera convention matches deck.gl OrbitView with orbitAxis='Z':
 *   u_camX > 0 → camera is on the +X side of the target.
 *   u_camY < 0 → camera is on the −Y side (orbit=0, typical default view).
 *   u_camZ > 0 → camera is above (elevation > 0).
 */
const GRID_VS_FILTER = `
  float gp_faceFac = 0.0;
  float gp_visF = 0.0;
  if (instanceAxis > 1.5) {
    // Z plane: floor (side=0) visible from above, ceiling (side=1) from below.
    gp_faceFac = abs(u_camZ);
    gp_visF = ((instanceSide < 0.5) == (u_camZ >= 0.0)) ? 1.0 : 0.0;
  } else if (instanceAxis > 0.5) {
    // Y plane: cam on -Y side (camY<=0) → back is +Y (side=1); vice-versa.
    gp_faceFac = abs(u_camY);
    gp_visF = ((instanceSide > 0.5) == (u_camY <= 0.0)) ? 1.0 : 0.0;
  } else {
    // X plane: cam on +X side (camX>=0) → back is -X (side=0); vice-versa.
    gp_faceFac = abs(u_camX);
    gp_visF = ((instanceSide < 0.5) == (u_camX >= 0.0)) ? 1.0 : 0.0;
  }
  // Smooth fade: 0 at |dot|<0.15, 1 at |dot|>0.35.
  float gp_t = clamp((gp_faceFac - 0.15) / 0.20, 0.0, 1.0);
  color.a *= gp_visF * gp_t * gp_t * (3.0 - 2.0 * gp_t);
`;

// ---- types ------------------------------------------------------------------

/** [minX, minY, maxX, maxY] */
export type Extent2D = [number, number, number, number];
/** [minX, minY, minZ, maxX, maxY, maxZ] */
export type Extent3D = [number, number, number, number, number, number];

/** A 2D bounding-box overlay item. */
export interface Box2D {
  extent: Extent2D;
  color: [number, number, number, number]; // RGBA 0-255
  label?: string;
}

/** A 3D bounding-box overlay item. */
export interface Box3D {
  extent: Extent3D;
  color: [number, number, number, number];
  label?: string;
}

// ---- geometry ---------------------------------------------------------------

/**
 * Pick the value at a given percentile from a sorted array.
 * Uses linear interpolation between adjacent elements.
 */
export function percentileVal(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Compute robust per-group 2D extents (percentile-clipped so outliers don't blow the box).
 *
 * @param positions Interleaved x,y (stride=2) or x,y,z (stride=3) positions of all points.
 * @param codes     u16 group code per point; codes >= k are "no group" (noise/unlabelled).
 * @param k         Number of groups.
 * @param stride    2 or 3 (number of values per point in `positions`).
 * @param pLo       Lower percentile (default 0.01).
 * @param pHi       Upper percentile (default 0.99).
 * @returns Array of length k; null for groups with no points.
 */
export function groupExtents2D(
  positions: Float32Array,
  codes: Uint16Array,
  k: number,
  stride: 2 | 3 = 2,
  pLo = 0.01,
  pHi = 0.99,
): Array<Extent2D | null> {
  const xs: number[][] = Array.from({ length: k }, () => []);
  const ys: number[][] = Array.from({ length: k }, () => []);
  const n = codes.length;
  for (let i = 0; i < n; i++) {
    const c = codes[i];
    if (c < k) {
      xs[c].push(positions[stride * i]);
      ys[c].push(positions[stride * i + 1]);
    }
  }
  return xs.map((x, ci) => {
    if (x.length === 0) return null;
    x.sort((a, b) => a - b);
    const y = ys[ci];
    y.sort((a, b) => a - b);
    return [percentileVal(x, pLo), percentileVal(y, pLo), percentileVal(x, pHi), percentileVal(y, pHi)];
  });
}

/**
 * Compute robust per-group 3D extents.
 *
 * @param positions Interleaved x,y,z positions (stride always 3).
 * @param codes     u16 group code per point; >= k means no group.
 * @param k         Number of groups.
 * @param pLo       Lower percentile (default 0.005).
 * @param pHi       Upper percentile (default 0.995).
 * @returns Array of length k; null for groups with no points.
 */
export function groupExtents3D(
  positions: Float32Array,
  codes: Uint16Array,
  k: number,
  pLo = 0.005,
  pHi = 0.995,
): Array<Extent3D | null> {
  const xs: number[][] = Array.from({ length: k }, () => []);
  const ys: number[][] = Array.from({ length: k }, () => []);
  const zs: number[][] = Array.from({ length: k }, () => []);
  const n = codes.length;
  for (let i = 0; i < n; i++) {
    const c = codes[i];
    if (c < k) {
      xs[c].push(positions[3 * i]);
      ys[c].push(positions[3 * i + 1]);
      zs[c].push(positions[3 * i + 2]);
    }
  }
  return xs.map((x, ci) => {
    if (x.length === 0) return null;
    x.sort((a, b) => a - b);
    const y = ys[ci];
    y.sort((a, b) => a - b);
    const z = zs[ci];
    z.sort((a, b) => a - b);
    return [
      percentileVal(x, pLo),
      percentileVal(y, pLo),
      percentileVal(z, pLo),
      percentileVal(x, pHi),
      percentileVal(y, pHi),
      percentileVal(z, pHi),
    ];
  });
}

/**
 * Compute axis-aligned extent of all points (min/max, no percentile clipping).
 * Used for the 3D data-bounding box.
 */
export function fullExtent3D(positions: Float32Array, n: number): Extent3D | null {
  if (n === 0) return null;
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = positions[3 * i],
      y = positions[3 * i + 1],
      z = positions[3 * i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return [minX, minY, minZ, maxX, maxY, maxZ];
}

// ---- deck.gl layer builders -------------------------------------------------

/**
 * Shared layer render parameters: depth writes off, depth compare always (so overlapping
 * lines don't cull each other).  Typed as `DeckParams` so the `parameters` prop does
 * not need a cast at every call site.
 */
const NORMAL: DeckParams = { depthWriteEnabled: false, depthCompare: 'always' };

/**
 * Build a deck.gl PathLayer showing 2D wireframe rectangles for each Box2D.
 * Returns null when the boxes array is empty.
 */
export function buildBoxLayers2D(boxes: Box2D[], opacity: number, layerIdPrefix = 'boxes-2d'): PathLayer[] {
  if (boxes.length === 0) return [];
  // One path (closed loop) per box; PathLayer renders them as anti-aliased line paths.
  return [
    new PathLayer<Box2D>({
      id: layerIdPrefix,
      data: boxes,
      getPath: (d: Box2D) => {
        const [x0, y0, x1, y1] = d.extent;
        return [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
          [x0, y0],
        ];
      },
      getColor: (d: Box2D) => d.color,
      getWidth: 1.5,
      widthUnits: 'pixels',
      capRounded: true,
      billboard: false,
      pickable: false,
      opacity,
      parameters: NORMAL,
    }),
  ];
}

/** One line segment for a LineLayer. */
interface Segment {
  src: [number, number, number];
  tgt: [number, number, number];
  color: [number, number, number, number];
}

/** Build the 12 wire edges of a 3D axis-aligned box. */
function cubeEdges(e: Extent3D, color: [number, number, number, number]): Segment[] {
  const [x0, y0, z0, x1, y1, z1] = e;
  const c = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ] as [number, number, number][];
  const edgePairs: [number, number][] = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0], // bottom
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4], // top
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7], // verticals
  ];
  return edgePairs.map(([a, b]) => ({ src: c[a], tgt: c[b], color }));
}

/**
 * Build a deck.gl LineLayer showing 3D wireframe cubes for each Box3D.
 * Returns null when the boxes array is empty.
 */
export function buildBoxLayers3D(boxes: Box3D[], opacity: number, layerIdPrefix = 'boxes-3d'): LineLayer[] {
  if (boxes.length === 0) return [];
  const segments: Segment[] = boxes.flatMap((b) => cubeEdges(b.extent, b.color));
  return [
    new LineLayer<Segment>({
      id: layerIdPrefix,
      data: segments,
      getSourcePosition: (d: Segment) => d.src,
      getTargetPosition: (d: Segment) => d.tgt,
      getColor: (d: Segment) => d.color,
      getWidth: 1.5,
      widthUnits: 'pixels',
      pickable: false,
      opacity,
      parameters: NORMAL,
    }),
  ];
}

/**
 * Build a deck.gl LineLayer showing the wireframe bounding box of the entire dataset.
 * Returns null when extent is null.
 */
export function buildDataBoxLayer(
  extent: Extent3D | null,
  opacity: number,
  color: [number, number, number, number] = [150, 150, 150, 180],
  layerId = 'data-box-frame',
): LineLayer | null {
  if (!extent) return null;
  const segments = cubeEdges(extent, color);
  return new LineLayer<Segment>({
    id: layerId,
    data: segments,
    getSourcePosition: (d: Segment) => d.src,
    getTargetPosition: (d: Segment) => d.tgt,
    getColor: (d: Segment) => d.color,
    getWidth: 1,
    widthUnits: 'pixels',
    pickable: false,
    opacity,
    parameters: NORMAL,
  });
}

// ---- Grid helpers -----------------------------------------------------------

/**
 * Pick a "nice" grid step (1, 2, or 5 × 10^k) so that `range` spans roughly
 * `targetCells` cells.  Always rounds up to the next nice value so cells are
 * never wider than `range / targetCells`.
 *
 * @param range       Total axis length to subdivide.
 * @param targetCells Desired number of cells (default 10).
 */
export function niceStep(range: number, targetCells = 10): number {
  if (range <= 0) return 1;
  const rough = range / targetCells;
  const pow = 10 ** Math.floor(Math.log10(rough));
  for (const f of [1, 2, 5, 10]) {
    if (f * pow >= rough - 1e-9 * rough) return f * pow;
  }
  return 10 * pow;
}

/**
 * Snap a 3D extent outward to multiples of `step` on every axis.
 * The returned bounds are guaranteed to contain the original extent and
 * have min/max values that are integer multiples of `step`.
 */
export function snapExtentToStep(extent: Extent3D, step: number): Extent3D {
  return [
    Math.floor(extent[0] / step) * step,
    Math.floor(extent[1] / step) * step,
    Math.floor(extent[2] / step) * step,
    Math.ceil(extent[3] / step) * step,
    Math.ceil(extent[4] / step) * step,
    Math.ceil(extent[5] / step) * step,
  ];
}

/** Grid segment with an RGBA colour so accent lines can differ from normal lines. */
/**
 * A single line segment in a 3D grid plane.
 *
 * The `axis`, `side`, and `isAccent` fields are used by the orbit-fast path
 * (`buildGridPlanesLayerFromSegs`) so the same segment array can be reused across
 * camera rotations — only the `getColor` accessor and its updateTrigger change.
 */
export interface GridSeg {
  src: [number, number, number];
  tgt: [number, number, number];
  /** Pre-baked color (used by buildGridPlanesLayer; ignored by buildGridPlanesLayerFromSegs). */
  color: [number, number, number, number];
  /** The axis perpendicular to the plane (0=X wall, 1=Y wall, 2=floor/ceiling). */
  axis: 0 | 1 | 2;
  /** 0 = min face along the fixed axis, 1 = max face. */
  side: 0 | 1;
  /** Whether this is an accent/major grid line. */
  isAccent: boolean;
}

/** Add parallel grid lines to `out` on a 2D plane embedded in 3D.
 *  `fixedAxis` = 0 (X), 1 (Y), or 2 (Z); the fixed coordinate is `fixedVal`.
 *  Lines run from `aMin` to `aMax` on the first free axis at each step of the
 *  second free axis (and vice-versa).  Accent lines at every `accentEvery`-th
 *  step (0 = none).
 *  `side` tags each segment with which face of the axis it belongs to (used by
 *  buildGridPlanesLayerFromSegs for the orbit-fast path). */
function addPlaneGrid(
  out: GridSeg[],
  fixedAxis: 0 | 1 | 2,
  fixedVal: number,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  step: number,
  color: [number, number, number, number],
  accentColor: [number, number, number, number],
  accentEvery: number,
  side: 0 | 1 = 0,
): void {
  // Lines parallel to the first free axis (sweep the second free axis)
  const freeAxes = [0, 1, 2].filter((v) => v !== fixedAxis) as [number, number];
  const aA = freeAxes[0];
  const aB = freeAxes[1];

  // Sweep axis B: draw lines parallel to A
  let pos = b0;
  let idx = 0;
  while (pos <= b1 + step * 1e-6) {
    const isAccent = accentEvery > 0 && idx % accentEvery === 0;
    const col = isAccent ? accentColor : color;
    const src: [number, number, number] = [0, 0, 0];
    const tgt: [number, number, number] = [0, 0, 0];
    src[fixedAxis] = fixedVal;
    tgt[fixedAxis] = fixedVal;
    src[aA] = a0;
    tgt[aA] = a1;
    src[aB] = pos;
    tgt[aB] = pos;
    out.push({ src, tgt, color: col, axis: fixedAxis, side, isAccent });
    pos += step;
    idx++;
  }

  // Sweep axis A: draw lines parallel to B
  pos = a0;
  idx = 0;
  while (pos <= a1 + step * 1e-6) {
    const isAccent = accentEvery > 0 && idx % accentEvery === 0;
    const col = isAccent ? accentColor : color;
    const src: [number, number, number] = [0, 0, 0];
    const tgt: [number, number, number] = [0, 0, 0];
    src[fixedAxis] = fixedVal;
    tgt[fixedAxis] = fixedVal;
    src[aB] = b0;
    tgt[aB] = b1;
    src[aA] = pos;
    tgt[aA] = pos;
    out.push({ src, tgt, color: col, axis: fixedAxis, side, isAccent });
    pos += step;
    idx++;
  }
}

/** Linear smoothstep: 0 at x≤edge0, 1 at x≥edge1, cubic interpolation between. */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Scale an RGBA color's alpha channel by `factor` (0–1). */
function fadeColor(c: [number, number, number, number], factor: number): [number, number, number, number] {
  return [c[0], c[1], c[2], Math.round(c[3] * factor)];
}

/**
 * Build the static segment array for ALL SIX faces of the grid box
 * (floor + ceiling + four walls).
 *
 * Positions depend only on the snapped extent, not on camera angle.  The
 * resulting array can be cached and reused across orbit ticks; only the color
 * accessor needs to change when the camera rotates.  Pass the returned array to
 * buildGridPlanesLayerFromSegs() together with the current camera angles.
 */
export function buildAllGridSegs(extent: Extent3D, step?: number): GridSeg[] {
  const rawDx = extent[3] - extent[0];
  const rawDy = extent[4] - extent[1];
  const rawDz = extent[5] - extent[2];
  const maxSpan = Math.max(rawDx, rawDy, rawDz, 1e-6);
  const s = step ?? niceStep(maxSpan, 10);
  const [sx0, sy0, sz0, sx1, sy1, sz1] = snapExtentToStep(extent, s);
  const ph: [number, number, number, number] = [0, 0, 0, 0]; // placeholder color
  const segs: GridSeg[] = [];
  // axis=2 (Z): floor (side=0) and ceiling (side=1)
  addPlaneGrid(segs, 2, sz0, sx0, sx1, sy0, sy1, s, ph, ph, 5, 0);
  addPlaneGrid(segs, 2, sz1, sx0, sx1, sy0, sy1, s, ph, ph, 5, 1);
  // axis=1 (Y): back (side=0, min-Y) and front (side=1, max-Y)
  addPlaneGrid(segs, 1, sy0, sx0, sx1, sz0, sz1, s, ph, ph, 5, 0);
  addPlaneGrid(segs, 1, sy1, sx0, sx1, sz0, sz1, s, ph, ph, 5, 1);
  // axis=0 (X): left (side=0, min-X) and right (side=1, max-X)
  addPlaneGrid(segs, 0, sx0, sy0, sy1, sz0, sz1, s, ph, ph, 5, 0);
  addPlaneGrid(segs, 0, sx1, sy0, sy1, sz0, sz1, s, ph, ph, 5, 1);
  return segs;
}

// ---- GridPlanesLayer ---------------------------------------------------------

/**
 * Custom LineLayer subclass for the 3-plane grid.
 *
 * Key design: face visibility is computed entirely on the GPU using per-instance
 * `instanceAxis` / `instanceSide` attributes and per-frame camera-direction
 * uniforms (`u_camX`, `u_camY`, `u_camZ`).  The layer is built ONCE per data
 * extent and NEVER rebuilt during orbit — no `deck.setProps({ layers })` call
 * happens on orbit, so grid ON overhead ≈ grid OFF.
 *
 * The `draw()` override reads `this.context.viewport.cameraPosition` each frame
 * and writes the normalised direction components to `model.props.uniforms`, which
 * luma.gl v9 applies before each `model.draw()` call.
 *
 * @internal
 */
// Extend via cast to avoid TypeScript strict-typing issues with deck.gl's
// generic `LineLayer<DataT>` and `static defaultProps` declarations.
// The class is intentionally NOT exported — callers use buildGridPlanesLayerCached.
// biome-ignore lint/suspicious/noExplicitAny: deck.gl generic layer subclassing requires this pattern; TypeScript can't extend a generic class directly
class GridPlanesLayer extends (LineLayer as unknown as new (...args: any[]) => any) {
  static layerName = 'GridPlanesLayer';

  static defaultProps = {
    getAxis: { type: 'accessor', value: (d: GridSeg) => d.axis },
    getSide: { type: 'accessor', value: (d: GridSeg) => d.side },
  };

  getShaders(): unknown {
    // biome-ignore lint/suspicious/noExplicitAny: super.getShaders() returns a plain object; no public type for shader descriptors
    const parent: any = super.getShaders();
    const parentInject: Record<string, string> = parent.inject ?? {};
    return {
      ...parent,
      inject: {
        ...parentInject,
        'vs:#decl': (parentInject['vs:#decl'] ?? '') + GRID_VS_DECL,
        'vs:DECKGL_FILTER_COLOR': (parentInject['vs:DECKGL_FILTER_COLOR'] ?? '') + GRID_VS_FILTER,
      },
    };
  }

  initializeState(context?: unknown): void {
    super.initializeState(context);
    // biome-ignore lint/suspicious/noExplicitAny: deck.gl CompositeLayer internals — getAttributeManager is not in the public API
    const am: any = (this as any).getAttributeManager?.();
    if (am) {
      am.addInstanced({
        instanceAxis: { size: 1, accessor: 'getAxis', defaultValue: 0 },
        instanceSide: { size: 1, accessor: 'getSide', defaultValue: 0 },
      });
    }
  }

  draw(params: unknown): void {
    // Inject camera direction uniforms before the model draws.
    // `this.context.viewport.cameraPosition` is the camera position in common
    // space (deck.gl OrbitView: target is [0,0,0], so direction = normalise(cam)).
    // biome-ignore lint/suspicious/noExplicitAny: deck.gl layer internals — state.model and context.viewport.cameraPosition are not in public API
    const model: any = (this as any).state?.model;
    if (model?.props?.uniforms != null) {
      // biome-ignore lint/suspicious/noExplicitAny: same as above — context.viewport is internal
      const cam = (this as any).context?.viewport?.cameraPosition as number[] | undefined;
      if (cam && cam.length >= 3) {
        const dist = Math.sqrt(cam[0] * cam[0] + cam[1] * cam[1] + cam[2] * cam[2]) || 1;
        model.props.uniforms['u_camX'] = cam[0] / dist;
        model.props.uniforms['u_camY'] = cam[1] / dist;
        model.props.uniforms['u_camZ'] = cam[2] / dist;
      }
    }
    super.draw(params);
  }
}

/**
 * Build a deck.gl `GridPlanesLayer` from a pre-cached `GridSeg` array
 * (from `buildAllGridSegs`).
 *
 * Unlike `buildGridPlanesLayerFromSegs`, this layer NEVER needs to be rebuilt
 * during orbit — the vertex shader reads the camera direction from uniforms set
 * in `draw()`, so face visibility updates at GPU speed with no CPU overhead.
 *
 * Pass the same `segs` array reference on every render for a fixed extent:
 * deck.gl sees an unchanged `data` reference and skips position re-upload.
 *
 * Returns null when `segs` is empty.
 */
export function buildGridPlanesLayerCached(
  segs: GridSeg[],
  opacity: number,
  color: [number, number, number, number],
  accentColor: [number, number, number, number],
  layerId = 'data-box-grid',
): unknown {
  if (segs.length === 0) return null;
  return new GridPlanesLayer({
    id: layerId,
    data: segs,
    getSourcePosition: (d: GridSeg) => d.src,
    getTargetPosition: (d: GridSeg) => d.tgt,
    getColor: (d: GridSeg) => (d.isAccent ? accentColor : color),
    getAxis: (d: GridSeg) => d.axis,
    getSide: (d: GridSeg) => d.side,
    getWidth: 1,
    widthUnits: 'pixels',
    pickable: false,
    opacity,
    // Only re-upload colors when the theme palette changes, not on every render.
    updateTriggers: {
      getColor: `${color.join(',')}:${accentColor.join(',')}`,
    },
    parameters: NORMAL,
  });
}

/**
 * Build a deck.gl LineLayer from a pre-cached GridSeg array (see buildAllGridSegs).
 *
 * Uses a closure-based getColor accessor and updateTriggers so that orbit updates
 * only re-upload the color attribute buffer (~66 × 4 bytes), NOT the position
 * buffers.  Pass the same `segs` array reference on every orbit tick; deck.gl sees
 * an unchanged `data` reference and skips position re-upload entirely.
 *
 * Returns null when `segs` is empty.
 */
export function buildGridPlanesLayerFromSegs(
  segs: GridSeg[],
  opacity: number,
  color: [number, number, number, number],
  accentColor: [number, number, number, number],
  rotationOrbit: number,
  rotationX: number,
  layerId = 'data-box-grid',
): LineLayer | null {
  if (segs.length === 0) return null;

  const θ = rotationOrbit * (Math.PI / 180);
  const φ = rotationX * (Math.PI / 180);
  const cosφ = Math.cos(φ);
  const camX = Math.sin(θ) * cosφ;
  const camY = -Math.cos(θ) * cosφ;
  const camZ = Math.sin(φ);

  const getColor = (d: GridSeg): [number, number, number, number] => {
    let isBackFace: boolean;
    let factor: number;
    if (d.axis === 2) {
      // Show floor (side=0) when above, ceiling (side=1) when below
      isBackFace = (d.side === 0 && camZ >= 0) || (d.side === 1 && camZ < 0);
      factor = smoothstep(0.15, 0.35, Math.abs(camZ));
    } else if (d.axis === 1) {
      // Camera on -Y (camY<=0) → back wall is +Y face (side=1)
      isBackFace = (d.side === 1 && camY <= 0) || (d.side === 0 && camY > 0);
      factor = smoothstep(0.15, 0.35, Math.abs(camY));
    } else {
      // Camera on +X (camX>=0) → back wall is -X face (side=0)
      isBackFace = (d.side === 0 && camX >= 0) || (d.side === 1 && camX < 0);
      factor = smoothstep(0.15, 0.35, Math.abs(camX));
    }
    if (!isBackFace || factor <= 0) return [0, 0, 0, 0];
    return fadeColor(d.isAccent ? accentColor : color, factor);
  };

  return new LineLayer<GridSeg>({
    id: layerId,
    data: segs,
    getSourcePosition: (d: GridSeg) => d.src,
    getTargetPosition: (d: GridSeg) => d.tgt,
    getColor,
    getWidth: 1,
    widthUnits: 'pixels',
    pickable: false,
    opacity,
    // Only the color trigger changes on orbit; positions are static for a fixed extent.
    updateTriggers: {
      getColor: `${rotationOrbit.toFixed(1)}:${rotationX.toFixed(1)}`,
    },
  });
}

/**
 * Build a deck.gl LineLayer for the 3D CAD-style grid on three planes:
 * floor (or ceiling when looking from below), and two back walls that face
 * the camera.  The camera's full 3D direction (azimuth + elevation) determines
 * which wall faces are shown and their fade opacity.
 *
 * Grid spacing is a "nice" step (1, 2, or 5 × 10ᵏ) chosen from the largest
 * axis extent so the longest axis spans ~8–12 cells.  Bounds are snapped
 * outward to multiples of the step (at most one step per side) giving cubic
 * cells, but each axis is also capped so the grid never pads an axis by more
 * than one step beyond the data extent.
 *
 * Planes that are edge-on to the camera are faded using smoothstep on
 * |dot(cameraDir, planeNormal)| — hidden below 0.15, fully visible above 0.35.
 *
 * Returns null when extent is null.
 */
export function buildGridPlanesLayer(
  extent: Extent3D | null,
  opacity: number,
  color: [number, number, number, number] = [80, 80, 80, 100],
  accentColor: [number, number, number, number] = [80, 80, 80, 180],
  rotationOrbit = 0,
  rotationX = 20,
  layerId = 'data-box-grid',
): LineLayer | null {
  if (!extent) return null;

  // Choose step from the largest axis span, aiming for ~10 cells.
  const rawDx = extent[3] - extent[0];
  const rawDy = extent[4] - extent[1];
  const rawDz = extent[5] - extent[2];
  const maxSpan = Math.max(rawDx, rawDy, rawDz, 1e-6);
  const step = niceStep(maxSpan, 10);

  // Snap all bounds outward to multiples of step.
  // Natural snap guarantees at most one step of padding per side (ceil/floor),
  // but also apply an explicit cap so the grid cannot pad beyond one step beyond
  // the raw data extent.
  const [sx0, sy0, sz0, sx1, sy1, sz1] = snapExtentToStep(extent, step);

  // ---- Camera direction (from camera toward the scene target) ----
  // deck.gl OrbitView (orbitAxis='Z'): rotationOrbit = azimuth θ (deg),
  // rotationX = elevation φ (deg; 90 = top-down looking straight down).
  // Camera position from target: (sin θ cos φ, -cos θ cos φ, sin φ).
  // We want the view DIRECTION (from camera TO target), which is the negation:
  //   vx = -sin θ cos φ,  vy = cos θ cos φ,  vz = -sin φ
  // But for dot(camera_to_scene, back-wall normal) we want the camera's
  // position direction (from target TO camera): (camX, camY, camZ).
  const θ = rotationOrbit * (Math.PI / 180);
  const φ = rotationX * (Math.PI / 180);
  const cosφ = Math.cos(φ);
  const camX = Math.sin(θ) * cosφ; // positive = camera on +X side
  const camY = -Math.cos(θ) * cosφ; // positive = camera on +Y side
  const camZ = Math.sin(φ); // positive = camera above (elevation > 0)

  // ---- Plane selection ----
  // Horizontal plane: floor (z=sz0) when above, ceiling (z=sz1) when below.
  const horizZ = camZ >= 0 ? sz0 : sz1;

  // Y back wall: the face BEHIND the data relative to the camera.
  // Camera on -Y side (camY <= 0) → back wall is the +Y face (sy1).
  const wallY = camY <= 0 ? sy1 : sy0;

  // X back wall: camera on +X side (camX >= 0) → back wall is the -X face (sx0).
  const wallX = camX >= 0 ? sx0 : sx1;

  // ---- Opacity fading for edge-on planes ----
  // |dot(camDir_normalized, planeNormal)| where the dot is the component of
  // the camera direction along the plane's normal.
  // For the horizontal plane (normal ± Z): factor = |camZ|.
  // For the Y wall (normal ± Y):           factor = |camY|.
  // For the X wall (normal ± X):           factor = |camX|.
  // All three factors satisfy |camX|² + |camY|² + |camZ|² = 1.
  const fHoriz = smoothstep(0.15, 0.35, Math.abs(camZ));
  const fY = smoothstep(0.15, 0.35, Math.abs(camY));
  const fX = smoothstep(0.15, 0.35, Math.abs(camX));

  const segs: GridSeg[] = [];

  // Horizontal plane (floor or ceiling).
  if (fHoriz > 0) {
    const c = fadeColor(color, fHoriz);
    const ac = fadeColor(accentColor, fHoriz);
    addPlaneGrid(segs, 2, horizZ, sx0, sx1, sy0, sy1, step, c, ac, 5);
  }

  // Y back wall.
  if (fY > 0) {
    const c = fadeColor(color, fY);
    const ac = fadeColor(accentColor, fY);
    addPlaneGrid(segs, 1, wallY, sx0, sx1, sz0, sz1, step, c, ac, 5);
  }

  // X back wall.
  if (fX > 0) {
    const c = fadeColor(color, fX);
    const ac = fadeColor(accentColor, fX);
    addPlaneGrid(segs, 0, wallX, sy0, sy1, sz0, sz1, step, c, ac, 5);
  }

  if (segs.length === 0) return null;

  return new LineLayer<GridSeg>({
    id: layerId,
    data: segs,
    getSourcePosition: (d: GridSeg) => d.src,
    getTargetPosition: (d: GridSeg) => d.tgt,
    getColor: (d: GridSeg) => d.color,
    getWidth: 1,
    widthUnits: 'pixels',
    pickable: false,
    opacity,
    parameters: NORMAL,
  });
}

/**
 * Build a deck.gl LineLayer for a floor grid at z = minZ of the data bounding box.
 * @deprecated Use buildGridPlanesLayer for three-plane CAD-style grid with cubic cells.
 */
export function buildFloorGridLayer(
  extent: Extent3D | null,
  _numLines = 10,
  opacity: number,
  color: [number, number, number, number] = [80, 80, 80, 120],
  layerId = 'data-box-grid',
): LineLayer | null {
  return buildGridPlanesLayer(extent, opacity, color, color, 0, 20, layerId);
}

/**
 * The in-scene orientation gizmo as a deck.gl LineLayer (X/Y/Z axes at the
 * min-corner of the data bounding box).
 * @deprecated The overlay GizmoOverlay.svelte replaces this in-scene version.
 * Returns null so the caller produces no layer when the overlay is active.
 */
export function buildGizmoLayer(
  _extent: Extent3D | null,
  _opacity: number,
  _layerId = 'data-box-gizmo',
): LineLayer | null {
  // Replaced by the GizmoOverlay HTML/SVG component.  Return null so the data-box
  // layer group emits no in-scene gizmo, leaving the overlay as the sole gizmo.
  return null;
}

/**
 * Build an optional TextLayer with group name labels at the top-right corner of each box.
 * Only added when labels are provided in the Box2D/Box3D items.
 * Uses billboard=true in 3D so labels always face the camera.
 */
export function buildBoxLabelLayer(
  boxes: Array<Box2D | Box3D>,
  is3D: boolean,
  opacity: number,
  layerId = 'boxes-labels',
): TextLayer[] {
  const labeled = boxes.filter((b) => b.label);
  if (labeled.length === 0) return [];
  return [
    new TextLayer<Box2D | Box3D>({
      id: layerId,
      data: labeled,
      getText: (d: Box2D | Box3D) => d.label ?? '',
      getPosition: (d: Box2D | Box3D) => {
        const e = d.extent;
        return is3D
          ? ([(e as Extent3D)[3], (e as Extent3D)[4], (e as Extent3D)[5]] as [number, number, number])
          : ([(e as Extent2D)[2], (e as Extent2D)[3]] as [number, number]);
      },
      getSize: 11,
      sizeUnits: 'pixels',
      getColor: (d: Box2D | Box3D) => d.color,
      fontFamily: 'sans-serif',
      characterSet: 'auto',
      fontSettings: { sdf: true, fontSize: 32, buffer: 8, radius: 8 },
      getTextAnchor: 'start',
      getAlignmentBaseline: 'bottom',
      billboard: is3D,
      pickable: false,
      opacity,
      parameters: NORMAL,
    }),
  ];
}
