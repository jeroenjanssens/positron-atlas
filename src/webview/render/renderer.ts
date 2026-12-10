import { Deck, LayerExtension, LinearInterpolator, OrbitView, type OrbitViewState } from '@deck.gl/core';
import { CollisionFilterExtension, DataFilterExtension } from '@deck.gl/extensions';
import { ScatterplotLayer } from '@deck.gl/layers';

/**
 * deck.gl LayerExtension that fades far points based on view-space depth.
 * Injects into fs:DECKGL_FILTER_COLOR to scale both RGB and alpha by distance.
 * GPU-only: zero CPU overhead at any point count.
 *
 * Uses gl_FragCoord.w (= 1/w_clip) normalised by the value at the orbit target.
 *
 * Key derivation: deck.gl's OrbitView builds its view matrix as
 *   M = lookAt(eye=[0,-f,0]) * rotateX * rotateZ * scale(ps)
 * where f = focalDistance = fovyToAltitude(fov).  Because rotations and
 * scale(ps) leave the homogeneous point [0,0,0,1] unchanged, the orbit target
 * maps to eye-space [0,0,-f,1], giving w_clip = f and
 *   gl_FragCoord.w_target = 1/f
 * This is INDEPENDENT of zoom or camera position.  The perspective matrix has
 *   pm[5] = cot(fov_y/2) = 2*f  (column-major element [1][1])
 * so u_dfOrbitW = 2/pm[5] = 1/f ≈ 0.93 for the default fov=50°.
 *
 * Note: vp.cameraPosition is in world space at distance f/ps from the target,
 * so 1/|cameraPosition| = ps/f — wrong by factor ps (the projection scale).
 * The draw() callback reads projectionMatrix[5] to get the correct value.
 *
 * deck.gl uses ONE / ONE_MINUS_SRC_ALPHA blending (premultiplied-alpha blend).
 * Modifying only color.a leaves the RGB contribution unchanged.  We therefore
 * scale color.rgb by the same fade factor so far points visibly darken.
 *
 * Fade curve at strength=1 (u_dfOrbitW ≈ 0.93 for default fov=50°):
 *   - Points at or closer than the orbit target:  no fade (100 % brightness).
 *   - Points at 1.5× orbit distance behind target: ~50 % brightness.
 *   - Points at 2× orbit distance behind target:   15 % brightness (minimum).
 *
 * The fade activates as soon as a point is any distance behind the orbit target,
 * scales with zoom (larger zoom = more pronounced depth variation), and is
 * unaffected by panning/rotation.
 *
 * The strength parameter (0–1) linearly scales the fade amount; 0 = off.
 */
/**
 * Premultiplies the fragment color by its alpha. Used with max blending for faded
 * (filtered) points, so overlapping faint points do not add up to a solid color.
 */
class PremultiplyExtension extends LayerExtension {
  static override extensionName = 'PremultiplyExtension';

  override getShaders() {
    return {
      modules: [
        {
          name: 'premultiply',
          inject: {
            'fs:DECKGL_FILTER_COLOR': `
            color.rgb *= color.a;
          `,
          },
        },
      ],
    };
  }
}

/** Shared instance: extensions compare by identity, so one instance avoids shader rebuilds. */
const premultiply = new PremultiplyExtension();

class DepthFadeExtension extends LayerExtension<{ strength: number }> {
  static override extensionName = 'DepthFadeExtension';

  constructor(opts: { strength: number } = { strength: 0 }) {
    super(opts);
  }

  // deck.gl calls getShaders as extension.getShaders.call(layerInstance, extensionInstance),
  // so 'this' = layer and the extension is the first argument.
  override getShaders(extension: DepthFadeExtension) {
    const s = extension.opts.strength.toFixed(4);
    return {
      modules: [
        {
          // Module name is unique per strength so deck.gl's shader cache is correct.
          name: `depth-fade-${s}`,
          inject: {
            // Declare the per-frame reference-depth uniform at the top of the fragment shader.
            'fs:#decl': 'uniform float u_dfOrbitW;',
            'fs:DECKGL_FILTER_COLOR': `
              // Depth fade: normalise fragment depth by the orbit-target reference.
              // u_dfOrbitW = gl_FragCoord.w for a fragment AT the orbit target = 1/focalDistance.
              // norm > 1 → closer than orbit target (no fade).
              // norm < 1 → farther than orbit target (fade in).
              float _df_norm = u_dfOrbitW > 0.0 ? gl_FragCoord.w / u_dfOrbitW : 1.0;
              // Ramp: 0 at norm=1 → 1 at norm=0.5 (= 2× orbit distance).
              float _df_t = clamp((1.0 - _df_norm) / 0.5, 0.0, 1.0);
              // Scale factor: 1 for near points → 0.15 at maximum fade.
              float _df_fade = 1.0 - _df_t * ${s} * 0.85;
              // Fade both RGB and alpha so far points darken under premultiplied-alpha blending.
              color.rgb *= _df_fade;
              color.a   *= _df_fade;
            `,
          },
        },
      ],
    };
  }

  // Called each frame before the layer's own draw() call (deck.gl runs extension
  // callbacks first, then calls ScatterplotLayer.draw → model.draw).
  //
  // We write u_dfOrbitW into model.props.uniforms so that luma.gl v9's
  // _applyUniforms() picks it up and sets it on the compiled WebGLProgram,
  // even when _updatePipeline() recompiles the shader on the same frame.
  override draw(_params: unknown, extension: DepthFadeExtension): void {
    if (extension.opts.strength <= 0) return;

    const layer = this as unknown as {
      context?: {
        viewport?: {
          cameraPosition?: number[];
          projectionMatrix?: ArrayLike<number>;
        };
      };
      getModels?: () => Array<{ props?: { uniforms?: Record<string, unknown> } }>;
    };

    const vp = layer.context?.viewport;
    // Guard: cameraPosition is only defined for perspective viewports.
    if (!vp?.cameraPosition) return;

    // u_dfOrbitW must equal gl_FragCoord.w for a fragment AT the orbit target so
    // that _df_norm = 1 there (no fade).
    //
    // Derivation: for deck.gl's OrbitView, M = lookAt(eye=[0,-f,0]) * rotX * rotZ * scale(ps).
    // Because rotX, rotZ and scale(ps) all leave the homogeneous point [0,0,0,1]
    // unchanged, the orbit target maps to eye-space [0, 0, -f, 1], giving
    // w_clip = f and gl_FragCoord.w_target = 1/f.
    //
    // The perspective matrix has pm[5] = cot(fov_y/2) = 2*f (column-major [1][1]).
    // This matches deck.gl's own internal focalDistance formula:
    //   focalDistance = projectionMatrix ? projectionMatrix[5] / 2 : fovyToAltitude(fovy)
    // so u_dfOrbitW = 2/pm[5] = 1/f ≈ 0.93 for the default fov=50°.
    //
    // This value is constant (independent of zoom/pan/rotation), so the depth
    // fade curve is stable across all camera movements.
    const pm = vp.projectionMatrix;
    // pm[5] = cot(fov_y/2) = 2 * focalDistance; fallback for fov=50° ≈ 1.072
    const focalDist = pm && pm[5] ? pm[5] / 2 : 1.072;
    if (!(focalDist > 0)) return;
    const v = 1.0 / focalDist;

    // Write the value into model.props.uniforms.  luma.gl's _applyUniforms()
    // iterates shaderLayout.uniforms and calls gl.uniform1f for every entry
    // found in this dict — so this is applied on every model.draw(), including
    // the first draw after a pipeline recompile.
    const models = layer.getModels?.() ?? [];
    for (const model of models) {
      if (model.props?.uniforms != null) {
        model.props.uniforms['u_dfOrbitW'] = v;
      }
    }
  }
}

import type { AnnotationData, NavigationSettings, TitleOptions } from '../../shared/protocol';
import type { GridLayout } from '../atlas/grid';
import { GRID_TOP_BAND_PX, gridViewRects } from '../atlas/grid';
import { buildLeaderLinesLayer } from '../atlas/leaderLines';
import type { Shape } from '../atlas/shapes';
import { hexToRgb } from '../color/colormaps';
import { ensureFont } from '../fonts';
import type { AroundLabel } from '../labels/around';
import { buildAllGridSegs, niceStep, snapExtentToStep } from './boxes';
import type { Box2D, Box3D, Extent3D, GridSeg } from './boxes';
import { compositeOverlay } from './composite';
import { NavController } from './controller';
import { type BlurClipRect, GlowBlurRenderer } from './glowBlur';
import { buildGridViews, gridLayerFilter } from './gridViews';
import {
  buildBaseLayers,
  buildBoxesGroupLayer,
  buildBrushOverlayLayer,
  buildDataBoxGroupLayer,
  buildFilterValues,
  buildGlowData,
  buildGlowLayer,
  buildHoverRingLayers,
  buildNeighborRingLayers,
  buildLabelsLayers,
  buildOutlinesLayer,
  buildShadowLayer,
  buildShapesLayers,
} from './layers/index';
import type { GlowData, RenderState } from './layers/types';

/** Minimal interface from Atlas that the renderer needs for PNG compositing. */
export interface OverlayState {
  titleOverlay: TitleOptions;
  annotations: Map<string, AnnotationData>;
  /** Around-the-map labels for export (optional). */
  aroundLabels?: AroundLabel[];
  leaderStyle?: 'straight' | 'curved' | 'wedge';
  leaderColor?: 'cluster' | 'grey';
  leaderWidth?: number;
  labelFontFamily?: string;
  /** Shapes for PNG export. */
  shapes?: import('../atlas/shapes').Shape[];
}

export interface PointSet {
  id: string;
  /** Interleaved x,y (2D) or x,y,z (3D). */
  positions: Float32Array;
  /** RGBA per point. */
  colors: Uint8Array;
  length: number;
  /** Number of values per point: 2 (default) or 3 for 3D (T2). */
  positionStride?: 2 | 3;
  /** Per-point radius in pixels. When omitted the uniform pointSize is used. */
  radii?: Float32Array;
  /**
   * Layer opacity multiplier: 0–1, applied on top of the global style.opacity.
   * Default 1 (no change).
   */
  layerOpacity?: number;
  /**
   * Per-layer blending mode: 'normal' (default) or 'additive'.
   * Overrides the global density/additive logic for this point set.
   */
  layerBlending?: 'normal' | 'additive';
  /** Id of the layer this point set belongs to. Used by picking to identify the layer. */
  layerId?: string;
  /**
   * Symbol code for the entire point set (0 = circle, 1 = square, 2 = triangle, …).
   * When 0 or undefined, the fast-path ScatterplotLayer is used.
   * When > 0, IconLayer with a canvas sprite atlas is used for the whole set.
   */
  symbolCode?: number;
}

/** A text label on the map (world coordinates, size in pixels). */
export interface MapLabel {
  text: string;
  position: [number, number];
  size: number;
  color: [number, number, number, number];
  /** Higher wins when labels overlap (CollisionFilterExtension). */
  priority: number;
  /** Font weight for this label (100–900). When undefined, uses LabelStyle.fontWeight. */
  weight?: number;
  /** Badge background color (RGBA). When set, renders as a filled badge. */
  badge?: [number, number, number, number];
  /** Original group name used as the drag-offset key. */
  key?: string;
  /** World z of the group centre (3D only). Used for depth-correct drag. */
  worldZ?: number;
}

export interface LabelStyle {
  /** Outline (halo) color, usually the plot background, as RGBA. */
  outline: [number, number, number, number];
  fontFamily: string;
  /** Base font weight (100–900). Default 600. */
  fontWeight?: number;
  /** Halo/outline width multiplier passed to outlineWidth (0 = no halo). */
  haloWidth?: number;
  /** Line height multiplier. */
  lineHeight?: number;
  /** Wrap width in deck.gl em units (maxWidth). */
  maxWidth?: number;
  /**
   * When 'common', text scales with zoom (figure-like).
   * When 'pixels' (default), text stays readable at every zoom.
   */
  sizeUnits?: 'pixels' | 'common';
}

export interface RenderStyle {
  pointSize: number;
  opacity: number;
  mode: 'points' | 'density';
  /** Points removed by a filter (legend, histogram, time): 'hide' removes them, 'fade' draws them faintly. */
  hiddenPoints?: 'hide' | 'fade';
  /** 'fade': hex colour of the hidden points; '' keeps each point's own colour. */
  hiddenColor?: string;
  /** 'fade': opacity of the hidden points (0–1). */
  hiddenOpacity?: number;
  /** Enable the GPU glow halo layer (works in both 2D and 3D). */
  glow?: boolean;
  /** Glow rendering style: 'sprites' (default, max-blended) or 'blur' (density-accumulate + Gaussian). */
  glowStyle?: 'sprites' | 'blur';
  /** Glow sprite opacity / strength (0–1). Default 0.4. */
  glowStrength?: number;
  /** Glow sprite radius in pixels. Default 40. */
  glowRadius?: number;
  /** Draw a soft shadow disc beneath each point. */
  pointShadows?: boolean;
  /** Shadow peak opacity (0–1). Default 0.35. */
  pointShadowOpacity?: number;
  /** Shadow softness multiplier (1–5). Default 2. */
  pointShadowSoftness?: number;
  /** Depth-fade strength 0–1 (3D only). 0 = off. */
  depthFadeStrength?: number;
  /** Draw base scatter points. When false, only glow/shadows/labels/outlines render. Default true. */
  showPoints?: boolean;
}

/** Per-point u16 category code, used by DataFilterExtension for legend toggles. */
export interface FilterAttribute {
  /** u16 category codes per point, same length as positions / 2. */
  codes: Uint16Array;
  /** Set of hidden category indices. */
  hidden: Set<number>;
  /**
   * Pre-computed filter values (1 = visible, 0 = hidden).
   * When present, used directly instead of re-deriving from codes + hidden.
   * Supports combined legend + histogram filters.
   */
  precomputed?: Float32Array;
  /**
   * Number of points that pass the filter, computed when precomputed is built.
   * When set, filterPassCount returns this value directly instead of scanning precomputed.
   */
  passCount?: number;
}

/** Height of the plot toolbar plus the search box, kept free when fitting the view. */
const FIT_TOP_PX = 76;

/**
 * Overlay descriptor for the sorted registry.
 * Controls whether a named overlay bucket is visible in the deck.gl layer array and at what opacity.
 * Ids: 'base' (ScatterplotLayers), 'outlines' (PolygonLayer), 'labels' (TextLayers).
 * The hover/pin ring is not in this list — it is always rendered last (system layer).
 */
export interface OverlayDescriptor {
  id: string;
  visible: boolean;
  /** Opacity multiplier (0–1). */
  opacity: number;
}

/**
 * rotationX value used for the top-down 2D OrbitView (looking straight down the Z axis).
 * Empirically: orbitAxis='Z', rotationX=90 places the camera above the XY plane looking down.
 */
const ORBIT_2D_ROTATION_X = 90;

/**
 * Minimal interface for the internal deck.gl `Deck` surface that is not exposed in its
 * public TypeScript types.  Used by `ScatterRenderer.deckEx` to avoid `as any` casts when
 * accessing these well-known internals.
 *
 * @internal
 */
interface DeckInterface {
  /** Returns the WebGL canvas element used by deck.gl. */
  getCanvas?(): HTMLCanvasElement | undefined;
  /** Synchronous pick query (internal deck API). */
  pickObject?(opts: { x: number; y: number; radius: number }): unknown;
  /** Layer manager for forcing a layer update before export. */
  layerManager?: { needsUpdate?(): boolean; updateLayers?(): void };
  /** luma.gl device (deck.gl ≥ 9). Provides access to the WebGL2 context. */
  device?: { gl: WebGL2RenderingContext };
  /** Internal view manager — present once deck has initialised. */
  viewManager?: unknown;
  /** Returns all active viewports. */
  getViewports?(): Array<{ id: string; [key: string]: unknown }>;
}

/** deck.gl scatter renderer with binary attributes and a controlled orbit view (2D and 3D). */
export class ScatterRenderer {
  private deck: Deck<OrbitView>;
  /** Typed accessor for internal deck.gl properties not in the public API. */
  private get deckEx(): Deck<OrbitView> & DeckInterface { return this.deck as Deck<OrbitView> & DeckInterface; }
  private sets: PointSet[] = [];
  private style: RenderStyle = { pointSize: 3, opacity: 0.8, mode: 'points' };
  private viewState: OrbitViewState = { target: [0, 0, 0], zoom: 0 };
  /** Current output dimensionality: 2 = top-down OrbitView (orthographic), 3 = OrbitView (T2/T3). */
  private dims: 2 | 3 = 2;
  /** Use orthographic projection in 3D. No-op in 2D (always orthographic). */
  private ortho3D = false;
  /** Depth-fade strength 0–1 (3D only). 0 = off. */
  private depthFadeStrength = 0;
  /** Current depth-fade extension instance (recreated when strength changes). */
  private depthFade = new DepthFadeExtension({ strength: 0 });
  private version = 0;
  private pointerListeners: ((p: { x: number; y: number; world: [number, number] } | null) => void)[] = [];
  private userMoved = false;
  labels: MapLabel[] = [];
  private outlines: [number, number][][] = [];
  /** Zoom level set by the last fit() call. Used for zoom-dependent fine-label visibility. */
  fittedZoom: number = -Infinity;
  /** Bounds, padRight, padExtra from the last fit() call — used to re-fit on canvas resize. */
  private _lastFitArgs: { b: [number, number, number, number]; padRight: number; padExtra: number } | null = null;
  /** Canvas physical dimensions from the last onAfterRender — used to detect resizes. */
  private _lastCanvasW = 0;
  private _lastCanvasH = 0;
  private outlineColor: [number, number, number] = [200, 200, 200];
  /** Per-outline RGBA colors. Overrides outlineColor when set. */
  private outlineColors: [number, number, number, number][] | null = null;
  private labelStyle: LabelStyle = { outline: [30, 30, 30, 255], fontFamily: 'sans-serif' };
  /**
   * Sorted overlay descriptors: control draw order, visibility and opacity for
   * the deck.gl overlay buckets.  Set by setOverlayDescriptors(); defaults give the
   * original hard-coded order (base → outlines → labels).
   */
  private overlayDescs: OverlayDescriptor[] = [
    { id: 'data-box', visible: true, opacity: 1 },
    { id: 'base', visible: true, opacity: 1 },
    { id: 'outlines', visible: true, opacity: 1 },
    { id: 'boxes', visible: true, opacity: 1 },
    { id: 'labels', visible: true, opacity: 1 },
  ];
  /** Current annotations for the leader-lines deck.gl layer. */
  private annotations: Map<string, AnnotationData> = new Map();
  private readonly collision = new CollisionFilterExtension();
  private readonly dataFilter = new DataFilterExtension({ filterSize: 1 });
  /** Extra deck.gl layers (tracks, vectors). */
  /** Deck layers owned by other modules (tracks, vectors), built per render with the registry's opacity. */
  private overlayFactories = new Map<string, (opacity: number) => unknown>();
  /** Prepared-row index of the hovered point (for the ring), or -1. */
  private hoveredIdx = -1;
  /** Prepared-row index of the pinned point (for the ring), or -1. */
  private pinnedIdx = -1;
  /** Prepared-row indices for the neighbor highlight rings (query row first, then neighbors). */
  private neighborIndices: number[] = [];
  /** Shared all-ones filter values (no category hidden), grown as needed. */
  private ones = new Float32Array(0);

  // ---- Box overlay state ----
  /** Current group boxes in 2D or 3D. Null = none. */
  private boxes2D: Box2D[] | null = null;
  private boxes3D: Box3D[] | null = null;
  /** 3D data extent the box, floor grid and gizmo are drawn on. Null = none of them. */
  private dataBoxExtent: Extent3D | null = null;
  /** Show the wireframe box itself (the grid and gizmo are independent of it). */
  private dataBoxShowBox = true;
  /** Show floor grid behind the data box. */
  private dataBoxShowGrid = false;
  /** Show orientation gizmo. */
  private dataBoxShowGizmo = false;
  /** Live lasso bounding box in world coordinates. Null = none. */
  private lassoBounds: Box2D | null = null;

  // ---- GPU Glow cache ----
  /**
   * Cached subsampled glow sprite data, keyed by `${version}:${dims}`.
   * Rebuilt whenever the point data version or dimensionality changes.
   * Cleared when glow is disabled so we don't hold onto stale typed arrays.
   */
  private _glowCache: GlowData | null = null;
  private _glowCacheKey = '';

  // ---- Canvas2D grid overlay ----
  /**
   * Pre-built grid segment array (all 6 faces, positions only).
   * Rebuilt only when the snapped extent changes; stable reference used by
   * _renderGridCanvas() which projects each visible segment to 2D and draws
   * it on the grid canvas overlay (placed behind the deck.gl canvas in DOM).
   */
  private _gridSegs: GridSeg[] | null = null;
  /** Raw dataBoxExtent that _gridSegs was built for (used for change-detection). */
  private _gridExtent: Extent3D | null = null;
  /** Snapped extent that the current _gridSegs were built from (may be wider than the raw extent). */
  private _snappedGridExtent: Extent3D | null = null;

  // ---- Blur glow renderer ----
  /** WebGL2 blur glow renderer on a secondary canvas behind deck.gl. */
  private _glowBlur: GlowBlurRenderer | null = null;
  /**
   * Composite canvas kept in sync with blur-canvas + deck-canvas each frame.
   * Used by getCanvas() when blur glow is active so that video recording captures
   * the full composited output including the blur halo.
   */
  private _liveComposite: HTMLCanvasElement | null = null;
  private _liveCompositeCtx: CanvasRenderingContext2D | null = null;
  /** Plot background CSS colour, tracked so the live-composite canvas fills it correctly. */
  private _plotBg = '#1e1e1e';
  /** Canvas2D element placed before the deck.gl canvas in DOM; used to draw the 3D floor/wall grid. */
  private _gridCanvas: HTMLCanvasElement | null = null;
  /** 2D rendering context for _gridCanvas. */
  private _gridCtx: CanvasRenderingContext2D | null = null;
  /**
   * The viewport captured from the most-recent layerFilter call.
   * deck.gl calls layerFilter with the actual rendering viewport during each render pass,
   * so this is always fresh — unlike deck.getViewports()[0] which can lag by one frame
   * after setDims/fitView/resize/transitions.  _renderBlurGlow() prefers this over
   * the viewport() helper to stay aligned on every frame.
   */
  private _lastRenderedViewport: any = null;

  // ---- Label drag state ----
  private draggingLabel: MapLabel | null = null;
  private dragStartScreen: [number, number] = [0, 0];
  private labelHovered = false;
  /** Set to true when a label drag with meaningful movement ends; consumed by onClick to suppress card pinning. */
  private suppressNextClick = false;
  private labelDragCallback: {
    onStart?: (label: MapLabel, screenPos: [number, number]) => void;
    onMove?: (label: MapLabel, screenDelta: [number, number]) => void;
    onEnd?: (label: MapLabel, screenDelta: [number, number]) => void;
    onRightClick?: (label: MapLabel, screenPos: [number, number]) => void;
  } = {};

  // ---- View change callback ----
  private viewChangeCallback: ((zoom: number) => void) | null = null;

  // ---- Brush overlay ---
  private brushColors: Uint8Array | null = null;
  private brushPositions: Float32Array | null = null;
  private brushN = 0;

  // ---- Shapes ---
  private shapes: Shape[] = [];

  // ---- Grid mode ---
  /** True when grid (small multiples) mode is active. */
  private gridEnabled = false;
  /** Grid layout string (number of columns × rows). */
  private gridLayout: GridLayout = '2x2';
  /**
   * Per-panel RGBA color arrays.  Length == panel count.
   * When null for a panel, the panel's ScatterplotLayers use the PointSet's own colors.
   */
  private gridPanelColors: (Uint8Array | null)[] = [];

  // ---- Navigation settings ---
  /** Custom pointer + wheel handler for preset-specific navigation. */
  private navController: NavController | null = null;
  /** Callback to get the current tool (for CAD left-drag routing). Set by setNavSettings. */
  private getTool: (() => 'pan' | 'lasso' | 'annotate') | null = null;

  private allVisible(n: number): Float32Array {
    if (this.ones.length < n) this.ones = new Float32Array(Math.max(n, this.ones.length * 2)).fill(1);
    return this.ones.subarray(0, n);
  }

  /** Per-point-set filter attributes (category codes + hidden set). */
  private filters: (FilterAttribute | null)[] = [];
  /** Per-point-set search match mask (1 = match, 0 = non-match).  Null per set means no search active. */
  private searchFilters: (Float32Array | null)[] = [];

  constructor(private readonly container: HTMLElement) {
    // 2D uses an OrbitView in orthographic top-down mode (rotationX=90, orbitAxis='Z').
    // This keeps deck.gl's own unproject/project correct through rotation, so hover, lasso,
    // labels and annotations need no extra inverse-rotation math.
    // With dragMode:'pan' the left button pans; right button (alternateMode) rotates the orbit
    // (rotationOrbit only, since minRotationX=maxRotationX=90 locks the tilt).
    const initState: OrbitViewState = {
      target: [0, 0, 0],
      zoom: 0,
      rotationX: ORBIT_2D_ROTATION_X,
      rotationOrbit: 0,
      minRotationX: ORBIT_2D_ROTATION_X,
      maxRotationX: ORBIT_2D_ROTATION_X,
    };
    this.viewState = initState;
    this.deck = new Deck({
      parent: container,
      views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: true }),
      viewState: this.viewState as any,
      controller: {
        scrollZoom: { speed: 0.01, smooth: false },
        doubleClickZoom: true,
        dragMode: 'pan',
      } as any,
      onViewStateChange: ({ viewState, interactionState }: any) => {
        this.viewState = viewState;
        if (interactionState?.isDragging || interactionState?.isZooming || interactionState?.isPanning) {
          this.userMoved = true;
          this.cancelCameraAnimation();
        }
        // The view state is controlled (passed as a prop), so deck.gl only moves the camera
        // when it is set here: without this call, drag-to-pan and controller orbits do nothing.
        this.deck.setProps({ viewState });
        const zoom = typeof viewState.zoom === 'number' ? viewState.zoom : 0;
        this.viewChangeCallback?.(zoom);
        // In grid mode a single (non-keyed) viewState is passed so deck.gl applies
        // the same camera to every panel — the simplest way to keep cameras linked.
        // Grid face selection is updated by _renderGridCanvas() in onAfterRender.
        return viewState;
      },
      onHover: (info: any) => {
        const isLabelHit = !!(info?.layer?.id?.startsWith('labels') && info.object);
        this.labelHovered = isLabelHit;
        if (!info || info.x < 0 || !info.coordinate) {
          // biome-ignore lint/suspicious/useIterableCallbackReturn: forEach callback, return value is irrelevant
          this.pointerListeners.forEach((l) => l(null));
          return;
        }
        // In 3D mode, world is a 3D coord from OrbitView; use the screen (x, y) for picking.
        // The pointer listener receives a 2-element world tuple (x, y) for compatibility.
        const world: [number, number] =
          this.dims === 3
            ? [info.coordinate[0] ?? 0, info.coordinate[1] ?? 0]
            : [info.coordinate[0], info.coordinate[1]];
        // biome-ignore lint/suspicious/useIterableCallbackReturn: forEach callback, return value is irrelevant
        this.pointerListeners.forEach((l) => l({ x: info.x, y: info.y, world }));
      },
      // Deck-level drag: intercept label drags before the controller pans.
      onDragStart: (info: any) => {
        if (info?.layer?.id?.startsWith('labels') && info.object) {
          this.draggingLabel = info.object as MapLabel;
          this.dragStartScreen = [info.x, info.y];
          this.labelDragCallback.onStart?.(this.draggingLabel, [info.x, info.y]);
          return true; // prevent map pan
        }
        return false;
      },
      onDrag: (info: any) => {
        if (this.draggingLabel) {
          const delta: [number, number] = [info.x - this.dragStartScreen[0], info.y - this.dragStartScreen[1]];
          this.labelDragCallback.onMove?.(this.draggingLabel, delta);
        }
      },
      onDragEnd: (info: any) => {
        if (this.draggingLabel) {
          const delta: [number, number] = [info.x - this.dragStartScreen[0], info.y - this.dragStartScreen[1]];
          // If the drag moved more than 3 px, suppress the subsequent click so it doesn't pin a hover card.
          if (Math.hypot(delta[0], delta[1]) > 3) {
            this.suppressNextClick = true;
          }
          this.labelDragCallback.onEnd?.(this.draggingLabel, delta);
          this.draggingLabel = null;
        }
      },
      onClick: (info: any, event: any) => {
        if (
          info?.layer?.id?.startsWith('labels') &&
          info.object &&
          (event?.srcEvent?.button === 2 || event?.rightButton)
        ) {
          this.labelDragCallback.onRightClick?.(info.object as MapLabel, [info.x, info.y]);
        }
      },
      getCursor: ({ isDragging }: any) => {
        if (this.draggingLabel) return 'grabbing';
        if (this.labelHovered) return 'grab';
        return isDragging ? 'grabbing' : 'crosshair';
      },
      useDevicePixels: true,
      layers: [],
      // When grid mode is enabled, restrict per-panel layers (id starts with gN-)
      // to their own panel view; labels, rings etc render in all views.
      layerFilter: (args: { layer: { id: string }; viewport: { id: string } }) => {
        // Capture the actual rendering viewport each frame so _renderBlurGlow() always
        // uses the viewport deck.gl rendered with this frame, not a stale getViewports()
        // result that can lag after setDims/fitView/resize/transitions.
        if (!this.gridEnabled || (args.viewport as any).id === 'panel-0') {
          this._lastRenderedViewport = args.viewport;
        }
        if (this.gridEnabled) return gridLayerFilter(args);
        return true;
      },
      onAfterRender: () => {
        // Re-apply the last fit when the canvas resizes (e.g. RowsPanel appearing after UMAP
        // completes).  The initial fit runs synchronously while the canvas is still full-height;
        // if the DOM then shrinks the canvas, _lastFitArgs lets us correct the viewport.
        {
          const cv = this.deckEx.getCanvas?.() as HTMLCanvasElement | undefined;
          const cw = cv?.width ?? 0;
          const ch = cv?.height ?? 0;
          if ((cw !== this._lastCanvasW || ch !== this._lastCanvasH) && cw > 0 && ch > 0) {
            if (!this.userMoved && this._lastFitArgs && this.dims === 2) {
              const { b, padRight: pr, padExtra: pe } = this._lastFitArgs;
              this.fit(b, false, pr, pe);
            }
            this._lastCanvasW = cw;
            this._lastCanvasH = ch;
          }
        }
        this._renderBlurGlow();
        this._renderGridCanvas();
      },
    } as any);

    // Also listen for context-menu (right-click) events on the canvas.
    container.addEventListener('contextmenu', (e) => {
      const canvas = container.querySelector('canvas');
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const info = this.deckEx.pickObject?.({ x, y, radius: 4 });
      if (info?.layer?.id?.startsWith('labels') && info.object) {
        e.preventDefault();
        this.labelDragCallback.onRightClick?.(info.object as MapLabel, [x, y]);
      }
    });
  }

  onPointer(cb: (p: { x: number; y: number; world: [number, number] } | null) => void): void {
    this.pointerListeners.push(cb);
  }

  /** Register label drag/right-click callbacks. */
  onLabelDrag(cb: {
    onStart?: (label: MapLabel, screenPos: [number, number]) => void;
    onMove?: (label: MapLabel, screenDelta: [number, number]) => void;
    onEnd?: (label: MapLabel, screenDelta: [number, number]) => void;
    onRightClick?: (label: MapLabel, screenPos: [number, number]) => void;
  }): void {
    this.labelDragCallback = cb;
  }

  /**
   * Set the camera and tell Atlas it moved. Every camera change outside deck.gl's own controller
   * (keys, presets, animations, the navigation controller) must go through here: Atlas keeps the
   * 3D hover index in screen space and rebuilds it only on this notification, so a move that
   * skips it leaves hovering on the points' old screen positions.
   */
  private applyViewState(vs: OrbitViewState): void {
    this.viewState = vs;
    this.deck.setProps({ viewState: vs as any });
    this.viewChangeCallback?.(typeof vs.zoom === 'number' ? vs.zoom : 0);
  }

  /** Register a callback fired when the zoom level changes. */
  onViewChange(cb: (zoom: number) => void): void {
    this.viewChangeCallback = cb;
  }

  /**
   * Returns true (and clears the flag) when a label drag with meaningful movement just ended.
   * Call from onClick to suppress card pinning after a label drag.
   */
  consumeSuppressClick(): boolean {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      return true;
    }
    return false;
  }

  /** World coordinates of a point in CSS pixels relative to the plot. */
  unproject(x: number, y: number): [number, number] {
    const vp = this.viewport();
    if (vp) {
      const [wx, wy] = vp.unproject([x, y]);
      return [wx, wy];
    }
    // Fallback: the orthographic view centered on target (y up, flipY false).
    const scale = 2 ** (this.viewState.zoom as number);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const t = this.viewState.target as number[];
    return [t[0] + (x - w / 2) / scale, t[1] - (y - h / 2) / scale];
  }

  /** World units per screen pixel at the current zoom. */
  worldPerPixel(): number {
    return 2 ** -(this.viewState.zoom as number);
  }

  /**
   * Convert a screen-pixel drag delta to a world-space delta.
   * Uses the viewport's unproject so the result is correct under 2D rotation.
   * In 3D, pass targetWorldZ so the unproject is at the annotation's depth plane
   * (otherwise the perspective near-plane gives incorrect XY deltas).
   *
   * x0, y0 are the drag-start CSS pixel coordinates (relative to the canvas).
   * dx, dy are the screen-pixel displacement.
   * targetWorldZ (optional) the world Z of the annotation being dragged (3D only).
   */
  screenDeltaToWorld(x0: number, y0: number, dx: number, dy: number, targetWorldZ?: number): [number, number] {
    const vp = this.viewport();
    if (vp && this.dims === 3 && targetWorldZ !== undefined) {
      // In 3D perspective mode: unproject at the annotation's depth so the XY delta
      // is in the correct plane (not the near-plane).
      const proj0 = vp.project([0, 0, targetWorldZ]);
      const ndcZ = proj0[2] ?? 0.5; // NDC depth for this world Z
      const [wx0, wy0] = vp.unproject([x0, y0, ndcZ]);
      const [wx1, wy1] = vp.unproject([x0 + dx, y0 + dy, ndcZ]);
      return [wx1 - wx0, wy1 - wy0];
    }
    const w0 = this.unproject(x0, y0);
    const w1 = this.unproject(x0 + dx, y0 + dy);
    return [w1[0] - w0[0], w1[1] - w0[1]];
  }

  /** Current zoom level. */
  currentZoom(): number {
    return typeof this.viewState.zoom === 'number' ? this.viewState.zoom : 0;
  }

  /** Project world coordinates to CSS-pixel screen coordinates (inverse of unproject).
   *  Returns null when the viewport is not ready.
   *  wz is optional; in 2D it is ignored; in 3D it is used for the perspective projection. */
  projectWorld(wx: number, wy: number, wz = 0): [number, number] | null {
    const vp = this.viewport();
    if (vp) {
      const coords: [number, number] | [number, number, number] = this.dims === 3 ? [wx, wy, wz] : [wx, wy];
      const [sx, sy] = vp.project(coords);
      return [sx, sy];
    }
    // Fallback: orthographic view centered on target.
    const scale = 2 ** (this.viewState.zoom as number);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const t = this.viewState.target as number[];
    const sx = (wx - t[0]) * scale + w / 2;
    const sy = -(wy - t[1]) * scale + h / 2;
    return [sx, sy];
  }

  /**
   * Project a 3D world position and return the CSS depth (normalized z in [0,1]).
   * Values > 0.5 are behind the view center — used for depth fade.
   * Returns 0 when not in 3D mode or viewport not ready.
   */
  projectWorldDepth(wx: number, wy: number, wz = 0): number {
    if (this.dims !== 3) return 0;
    const vp = this.viewport();
    if (!vp) return 0;
    // vp.project returns [sx, sy, depth] in deck.gl
    const proj = vp.project([wx, wy, wz]);
    return proj[2] ?? 0;
  }

  /** Return the canvas dimensions in CSS pixels for off-screen clamping. */
  get canvasSize(): { width: number; height: number } {
    return { width: this.container.clientWidth, height: this.container.clientHeight };
  }

  /**
   * The points a filter removes, drawn as a faint layer when `hiddenPoints` is 'fade': the
   * same buffers and filter values as the base layer, with the opposite filter range, in
   * `hiddenColor` (or each point's own colour) at `hiddenOpacity`. GPU-only, so it stays
   * cheap at 10⁷ points.
   */
  private hiddenPointsLayer(
    baseId: string,
    s: PointSet,
    nd: number,
    filterValues: Float32Array,
    colors: Uint8Array,
    hasFilter: boolean,
    layerOpacity: number,
    is3D: boolean,
  ): ScatterplotLayer | null {
    const st = this.style;
    if (st.hiddenPoints !== 'fade' || !hasFilter) return null;
    const alpha = Math.min(1, Math.max(0, st.hiddenOpacity ?? 0.15)) * layerOpacity;
    if (alpha <= 0) return null;
    const own = !st.hiddenColor;
    const attributes: Record<string, any> = {
      getPosition: { value: s.positions, size: nd },
      getFilterValue: { value: filterValues, size: 1 },
    };
    if (own) attributes['getFillColor'] = { value: colors, size: 4, normalized: true };
    if (s.radii) attributes['getRadius'] = { value: s.radii, size: 1 };
    const rgb = own ? [0, 0, 0] : hexToRgb(st.hiddenColor!);
    return new ScatterplotLayer({
      id: `${baseId}-hidden`,
      data: { length: s.length, attributes } as any,
      radiusUnits: 'pixels',
      billboard: is3D,
      getRadius: s.radii ? 1 : st.pointSize / 2,
      radiusMinPixels: 0.5,
      stroked: false,
      filled: true,
      ...(own ? {} : { getFillColor: [rgb[0], rgb[1], rgb[2], 255] }),
      opacity: alpha,
      pickable: false,
      // Max blending of premultiplied color: where faded points overlap, the brightest one
      // wins instead of their opacities adding up, so they stay at `hiddenOpacity`.
      // No depth writes: in 3D a faint point must not hide a visible one behind it.
      parameters: {
        blend: true,
        blendColorOperation: 'max',
        blendAlphaOperation: 'max',
        blendColorSrcFactor: 'one',
        blendColorDstFactor: 'one',
        blendAlphaSrcFactor: 'one',
        blendAlphaDstFactor: 'one',
        ...(is3D ? { depthWriteEnabled: false, depthCompare: 'less-equal' } : {}),
      } as any,
      updateTriggers: {
        getPosition: this.version,
        getFillColor: `${this.version}-${st.hiddenColor ?? ''}`,
        getFilterValue: this.version,
      },
      extensions: [this.dataFilter, premultiply],
      // Filter values are 1 for shown points and 0 for removed ones: show only the removed.
      filterRange: [-0.5, 0.5] as [number, number],
    } as any);
  }

  setStyle(style: Partial<RenderStyle>): void {
    this.style = { ...this.style, ...style };
    this.render();
  }

  /**
   * Register (or with null remove) the deck layer for a registry id such as 'tracks'.
   * The renderer calls the factory in the registry's draw order, with its opacity, and
   * skips it while the layer is hidden.
   */
  setOverlayLayer(id: string, factory: ((opacity: number) => unknown) | null): void {
    if (factory) this.overlayFactories.set(id, factory);
    else this.overlayFactories.delete(id);
    this.render();
  }

  /**
   * Update the plot background colour used by the live-composite canvas.
   * Call this whenever the plot background changes (theme switch, custom colour).
   */
  setPlotBackground(bg: string): void {
    this._plotBg = bg || '#1e1e1e';
  }

  /**
   * Return the canvas element to use for MediaRecorder (video export).
   * When blur glow is active the live-composite canvas is returned so that the
   * video stream includes both the blur halo and the deck.gl points.
   * Falls back to the deck.gl canvas otherwise.
   */
  getCanvas(): HTMLCanvasElement | null {
    if (this._liveComposite && this.style.glow && this.style.glowStyle === 'blur') {
      return this._liveComposite;
    }
    return this.deckEx.getCanvas?.() ?? this.container.querySelector('canvas');
  }

  setPointSets(sets: PointSet[], filters?: (FilterAttribute | null)[]): void {
    this.sets = sets;
    this.filters = filters ?? sets.map(() => null);
    // Reset search filters to match new set count (clear stale entries).
    this.searchFilters = sets.map((_, i) => this.searchFilters[i] ?? null);
    this.version++;
    this.render();
  }

  /**
   * Set per-point-set search match masks (1.0 = match, 0.0 = non-match).
   * Pass null to clear the search highlight.
   */
  setSearch(sf: (Float32Array | null)[] | null): void {
    this.searchFilters = sf ?? [];
    this.render();
  }

  /** Set the prepared-row indices to highlight as neighbor rings. Pass an empty array to clear. */
  setNeighborIndices(indices: number[]): void {
    this.neighborIndices = indices;
    this.render();
  }

  /** Set the hovered/pinned point indices for the hover ring. */
  setHoverRing(hoveredIdx: number, pinnedIdx: number): void {
    if (this.hoveredIdx === hoveredIdx && this.pinnedIdx === pinnedIdx) return;
    this.hoveredIdx = hoveredIdx;
    this.pinnedIdx = pinnedIdx;
    this.render();
  }

  /**
   * Update the sorted overlay descriptors.
   * Called whenever atlas.layers changes (via atlas.updateLayer / atlas.reorderLayer).
   * Only 'base', 'outlines' and 'labels' ids are acted on; unknown ids are ignored.
   */
  setOverlayDescriptors(descs: OverlayDescriptor[]): void {
    this.overlayDescs = descs;
    this.render();
  }

  /** Update annotation data used for the leader-lines deck.gl layer. */
  setAnnotations(annotations: Map<string, AnnotationData>): void {
    this.annotations = annotations;
    this.render();
  }

  /**
   * Update the brush overlay.
   * `rgba` is a Uint8Array of n*4 RGBA values (one per kept row).
   * Pass null to `rgba` or `clearBrushOverlay()` to remove the overlay.
   */
  setBrushOverlay(rgba: Uint8Array | null, n: number, positions: Float32Array, dims: 2 | 3): void {
    this.brushColors = rgba;
    this.brushPositions = dims === 2 ? positions.subarray(0, n * 2) : positions.subarray(0, n * 3);
    this.brushN = n;
    this.render();
  }

  /** Remove the brush overlay. */
  clearBrushOverlay(): void {
    this.brushColors = null;
    this.brushPositions = null;
    this.brushN = 0;
    this.render();
  }

  /** Replace the shapes layer. */
  setShapes(shapes: Shape[]): void {
    this.shapes = shapes;
    this.render();
  }

  /** Replace the text labels (an empty list removes them). */
  setLabels(labels: MapLabel[], style?: Partial<LabelStyle>): void {
    this.labels = labels;
    if (style) {
      this.labelStyle = { ...this.labelStyle, ...style };
    }
    this.render();
  }

  /** Replace the cluster outlines (rings in world coordinates; an empty list removes them).
   *  Optionally provide per-outline RGBA colors: one entry per ring. */
  setOutlines(
    rings: [number, number][][],
    color?: [number, number, number],
    perColors?: [number, number, number, number][],
  ): void {
    if (rings.length === 0 && this.outlines.length === 0) {
      return;
    }
    this.outlines = rings;
    if (color) {
      this.outlineColor = color;
    }
    this.outlineColors = perColors ?? null;
    this.render();
  }

  /**
   * Set group bounding-box overlays.
   * Pass an empty array to remove boxes.
   * @param boxes2D  Rectangles for 2D mode.
   * @param boxes3D  Wireframe cubes for 3D mode.
   */
  setBoxes(boxes2D: Box2D[], boxes3D: Box3D[]): void {
    this.boxes2D = boxes2D.length ? boxes2D : null;
    this.boxes3D = boxes3D.length ? boxes3D : null;
    this.render();
  }

  /**
   * Set the live lasso bounding box (shown while the user is drawing a lasso selection).
   * Pass null to remove it.
   * @param worldBounds  [minX, minY, maxX, maxY] in world coordinates, or null.
   */
  setLassoBounds(worldBounds: [number, number, number, number] | null): void {
    if (worldBounds) {
      this.lassoBounds = {
        extent: worldBounds,
        color: [80, 160, 240, 160], // translucent blue
      };
    } else {
      this.lassoBounds = null;
    }
    this.render();
  }

  /**
   * Set the 3D data box, floor grid and gizmo (3D only). Each one is shown independently;
   * pass null for extent to hide all three.
   */
  setDataBox(extent: Extent3D | null, showBox: boolean, showGrid: boolean, showGizmo: boolean): void {
    this.dataBoxExtent = extent;
    this.dataBoxShowBox = showBox;
    this.dataBoxShowGrid = showGrid;
    this.dataBoxShowGizmo = showGizmo;
    this.render();
  }

  /**
   * @internal For harness tests only: returns the current 3D data box extent.
   * Returns null when no extent is set (grid/box/gizmo are all off).
   */
  getDataBoxExtent(): Extent3D | null {
    return this.dataBoxExtent;
  }

  /**
   * @internal For harness tests only: returns the current grid segment array.
   * Returns null when the floor grid is off or the extent is not set.
   */
  getGridSegs(): GridSeg[] | null {
    return this._gridSegs;
  }

  /**
   * @internal For harness tests only: returns the snapped extent that the current
   * grid segments were built from.  May be wider than `getDataBoxExtent()` because
   * `snapExtentToStep` rounds outward to the nearest grid step.
   * Returns null when no grid segs have been built.
   */
  getSnappedGridExtent(): Extent3D | null {
    return this._snappedGridExtent;
  }

  /** Fit the view to the given bounds unless the user has panned/zoomed (force overrides). */
  /**
   * @param b        World-space bounding box [minX, minY, maxX, maxY].
   * @param force    When true, reset userMoved and re-fit even after manual navigation.
   * @param padRight Reserve this many pixels on the right for the legend.
   * @param padExtra Extra fractional margin on all sides (0–1).  Pass 0.2 to leave 20 % of
   *                 the available width/height clear of the data cloud on each side, which
   *                 makes room for around-the-map label rings.
   */
  fit(b: [number, number, number, number], force = false, padRight = 0, padExtra = 0): void {
    if (this.userMoved && !force) {
      return;
    }
    if (force) {
      this.userMoved = false;
    }
    // In grid mode, fit to a single panel's dimensions (no toolbar offset inside panels).
    let fullW = this.container.clientWidth || 800;
    let fullH = this.container.clientHeight || 600;
    let top: number;
    if (this.gridEnabled) {
      // Panels start below the top band; each panel has no internal toolbar offset.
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
    const dx = Math.max(b[2] - b[0], 1e-6);
    const dy = Math.max(b[3] - b[1], 1e-6);
    // A rotated 2D map needs room for the rotated bounding box.
    const vs = this.viewState as OrbitViewState;
    const theta = this.dims === 2 ? ((vs.rotationOrbit ?? 0) * Math.PI) / 180 : 0;
    const c = Math.abs(Math.cos(theta));
    const sn = Math.abs(Math.sin(theta));
    const rw = dx * c + dy * sn;
    const rh = dx * sn + dy * c;
    // padExtra shrinks the effective viewport so the point cloud occupies only the
    // inner (1 - 2·padExtra) fraction, leaving room around it for label rings.
    const scale = Math.min(w / rw, h / rh) * 0.9 * (1 - 2 * padExtra);
    const zoom = Math.log2(scale);
    // Store args so onAfterRender can re-apply the fit if the canvas resizes.
    this._lastFitArgs = { b, padRight, padExtra };
    // Shift the target so the data sits left of the legend and below the toolbar:
    // the data centre must appear (-pad/2, +top/2) screen pixels from the screen centre.
    const [ox, oy] = this.worldPerScreenPixel(-pad / 2, top / 2, scale);
    const cx = (b[0] + b[2]) / 2 - ox;
    const cy = (b[1] + b[3]) / 2 - oy;
    // In 3D: preserve the current camera orientation (rotationX, rotationOrbit) so that
    // fit() does not reset the user's tilt and pan angle, mirroring flyToPoint().
    const orientation = this.dims === 2 ? this.view2DOrientation() : (this.viewState as OrbitViewState);
    this.viewState = { ...orientation, target: [cx, cy, 0], zoom };
    this.fittedZoom = zoom; // Record overview zoom for fine-label threshold
    this.deck.setProps({ viewState: this.viewState as any });
  }

  /**
   * Fly to a world-space position with an animated transition.
   * Keeps the current zoom level; only the camera target moves.
   * @param wx - world X coordinate
   * @param wy - world Y coordinate
   * @param durationMs - animation duration in ms
   * @param reduced - when true (prefers-reduced-motion), snap immediately
   */
  flyToPoint(wx: number, wy: number, durationMs: number, reduced = false, wz = 0): void {
    const target = [wx, wy, wz];
    const zoom = this.currentZoom();
    // In 2D: apply 2D orientation (locked tilt + current orbit rotation).
    // In 3D: spread current viewState so rotationX and rotationOrbit are preserved.
    const orientation = this.dims === 2 ? this.view2DOrientation() : (this.viewState as OrbitViewState);
    const base: OrbitViewState = { ...orientation, target, zoom } as OrbitViewState;
    if (!reduced && durationMs > 0) {
      const animated = {
        ...base,
        transitionDuration: durationMs,
        transitionInterpolator: new LinearInterpolator({
          transitionProps: { compare: ['target', 'zoom'], required: ['target', 'zoom'] },
        }),
        transitionEasing: (t: number) => 1 - Math.pow(1 - t, 3), // cubic ease-out
      };
      this.viewState = base;
      this.deck.setProps({ viewState: animated as any });
    } else {
      this.viewState = base;
      this.deck.setProps({ viewState: base as any });
    }
    this.userMoved = true;
  }

  /** The fixed top-down tilt and the current rotation of the 2D map (kept by every fit). */
  private view2DOrientation(): Partial<OrbitViewState> {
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
  private worldPerScreenPixel(sx: number, sy: number, scale: number): [number, number] {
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
   * Apply an orbit viewState update to deck.gl.
   *
   * When the 3D floor/wall grid is active and a cached layer array is available,
   * splices a freshly-built standard LineLayer (CPU-computed face colors, same stable
   * segs reference) into a shallow copy of the cached layers and calls
   * deck.setProps({ viewState, layers: spliced }).  All base ScatterplotLayer
   * instances stay IDENTICAL across the splice so deck.gl skips attribute re-uploads
   * for the 1 M-point layers; only the grid's color attribute (~96 × 4 B) is re-uploaded.
   *
   * Falls back to deck.setProps({ viewState }) when the grid is off or the cache is empty.
   */
  private render(): void {
    const { mode } = this.style;
    const density = mode === 'density' && this.dims === 2; // density not supported in 3D
    const is3D = this.dims === 3;
    const searchActive = this.searchFilters.some((sf) => sf !== null);
    // Depth fade extension appended when enabled (strength > 0) in 3D.
    const baseExts = is3D && this.depthFadeStrength > 0 ? [this.dataFilter, this.depthFade] : [this.dataFilter];

    // ---- Rebuild grid segs when extent changes ----
    // The segs reference is kept stable across orbit frames so deck.gl can skip position
    // attribute re-uploads.  Segs are recomputed only when the raw extent changes.
    if (this.dataBoxShowGrid && this.dataBoxExtent) {
      const e = this.dataBoxExtent;
      const eq = this._gridExtent;
      const extentChanged =
        !this._gridSegs ||
        !eq ||
        eq[0] !== e[0] ||
        eq[1] !== e[1] ||
        eq[2] !== e[2] ||
        eq[3] !== e[3] ||
        eq[4] !== e[4] ||
        eq[5] !== e[5];
      if (extentChanged) {
        const rawDx = e[3] - e[0];
        const rawDy = e[4] - e[1];
        const rawDz = e[5] - e[2];
        const maxSpan = Math.max(rawDx, rawDy, rawDz, 1e-6);
        const step = niceStep(maxSpan, 10);
        const snapped = snapExtentToStep(e, step);
        this._gridSegs = buildAllGridSegs(snapped);
        this._snappedGridExtent = snapped;
        this._gridExtent = [...e] as Extent3D;
      }
    } else {
      this._gridSegs = null;
      this._gridExtent = null;
      this._snappedGridExtent = null;
    }

    // ---- GPU glow data: rebuild when version or dimensionality changes ----
    const glowEnabled = !!this.style.glow;
    if (glowEnabled) {
      const cacheKey = `${this.version}:${is3D ? 3 : 2}`;
      if (cacheKey !== this._glowCacheKey) {
        this._glowCacheKey = cacheKey;
        this._glowCache = buildGlowData(this.sets, this.filters, is3D);
      }
    } else {
      this._glowCache = null;
      this._glowCacheKey = '';
    }

    // Build a state snapshot so the pure layer builders don't access this directly.
    const state: RenderState = {
      is3D,
      density,
      searchActive,
      baseExts,
      style: this.style,
      sets: this.sets,
      filters: this.filters,
      searchFilters: this.searchFilters,
      version: this.version,
      gridEnabled: this.gridEnabled,
      gridPanelColors: this.gridPanelColors,
      labels: this.labels,
      labelStyle: this.labelStyle,
      collision: this.collision,
      outlines: this.outlines,
      outlineColor: this.outlineColor,
      outlineColors: this.outlineColors,
      brushColors: this.brushColors,
      brushPositions: this.brushPositions,
      brushN: this.brushN,
      shapes: this.shapes,
      boxes2D: this.boxes2D,
      boxes3D: this.boxes3D,
      lassoBounds: this.lassoBounds,
      dataBoxExtent: this.dataBoxExtent,
      dataBoxShowGrid: this.dataBoxShowGrid,
      dataBoxShowBox: this.dataBoxShowBox,
      dataBoxShowGizmo: this.dataBoxShowGizmo,
      cameraRotationOrbit: (this.viewState as OrbitViewState).rotationOrbit ?? 0,
      cameraRotationX: (this.viewState as OrbitViewState).rotationX ?? 20,
      showPoints: this.style.showPoints !== false,
      glowEnabled,
      glowStyle: this.style.glowStyle ?? 'sprites',
      glowStrength: this.style.glowStrength ?? 0.4,
      glowRadius: this.style.glowRadius ?? 40,
      glowData: this._glowCache,
      depthFadeStrength: this.depthFadeStrength,
      pointShadowsEnabled: !!this.style.pointShadows,
      pointShadowOpacity: this.style.pointShadowOpacity ?? 0.35,
      pointShadowSoftness: this.style.pointShadowSoftness ?? 2,
      hoveredIdx: this.hoveredIdx,
      pinnedIdx: this.pinnedIdx,
      neighborIndices: this.neighborIndices,
      allVisible: (n) => this.allVisible(n),
      hiddenPointsLayer: (baseId, s, nd, filterValues, colors, hasFilter, layerOpacity, is3DArg) =>
        this.hiddenPointsLayer(baseId, s, nd, filterValues, colors, hasFilter, layerOpacity, is3DArg),
      findPointPosition: (idx) => this.findPointPosition(idx),
    };

    // --- build the deck.gl layer array in descriptor order ---
    // The overlay descriptors control draw order, visibility and opacity for the named
    // buckets.  Any id not recognised is silently skipped.  The hover/pin ring is always
    // appended last (system layer, non-reorderable, always visible on top).
    const layers: unknown[] = [];

    for (const desc of this.overlayDescs) {
      if (!desc.visible) continue;
      if (desc.id === 'base') {
        for (const l of buildBaseLayers(state)) layers.push(l);
      } else if (desc.id === 'outlines') {
        for (const l of buildOutlinesLayer(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'labels') {
        for (const l of buildLabelsLayers(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'leader-lines' && this.annotations.size > 0) {
        // Leader lines as deck.gl LineLayer so they orbit correctly in 3D.
        layers.push(buildLeaderLinesLayer(this.annotations, is3D, desc.opacity, 1.5));
      } else if (desc.id === 'boxes') {
        for (const l of buildBoxesGroupLayer(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'data-box') {
        for (const l of buildDataBoxGroupLayer(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'brush-overlay') {
        for (const l of buildBrushOverlayLayer(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'shapes') {
        for (const l of buildShapesLayers(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'glow') {
        // GPU glow: Gaussian-falloff sprites drawn with additive blending.
        // Order=-5 means glow is drawn BEFORE the base layer, so points (drawn
        // after with normal blending) always appear on top of the glow.
        for (const l of buildGlowLayer(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'shadows') {
        // Point shadows: soft Gaussian discs drawn before the base layer.
        const cw = this.container.clientWidth || 800;
        const ch = this.container.clientHeight || 600;
        for (const l of buildShadowLayer(state, desc.opacity, cw, ch)) layers.push(l);
      } else {
        const factory = this.overlayFactories.get(desc.id);
        if (factory) layers.push(factory(desc.opacity));
      }
      // 'annotations', 'around-labels' are HTML overlays – not deck.gl layers.
    }

    // --- neighbor highlight rings (before hover/pin rings) ---
    for (const l of buildNeighborRingLayers(state)) layers.push(l);
    // --- hover / pin ring (system layer, always last) ---
    for (const l of buildHoverRingLayers(state)) layers.push(l);

    this.deck.setProps({ layers: layers as any });
  }

  /**
   * Switch between 2D (top-down orthographic OrbitView) and 3D (perspective OrbitView) (T2/T3).
   * Resets the view state and rebuilds the Deck instance properties.
   *
   * Both modes use OrbitView, so we only change the view props and controller options.
   * In 2D: orthographic=true, rotationX locked to ORBIT_2D_ROTATION_X, dragMode:'pan'
   *         → left drag pans, right drag rotates the 2D map (rotationOrbit only).
   * In 3D: perspective, standard 20° tilt, dragMode:'rotate'
   *         → left drag orbits, Shift-drag/right-drag pans.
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
      this.deck.setProps({
        views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: this.ortho3D }),
        viewState: orbitState as any,
        // Drag rotates; Shift-drag/right-drag pans; scroll zooms.
        controller: { scrollZoom: { speed: 0.01, smooth: false }, doubleClickZoom: false, dragMode: 'rotate' } as any,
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
      this.deck.setProps({
        views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: true }),
        viewState: orthoState as any,
        controller: {
          scrollZoom: { speed: 0.01, smooth: false },
          doubleClickZoom: true,
          dragMode: 'pan',
        } as any,
      });
    }
    this.version++;
    // If grid mode is active, rebuild views with the new orthographic setting.
    if (this.gridEnabled) {
      const orthographic = dims === 2 || this.ortho3D;
      const w = this.container.clientWidth || 800;
      const h = this.container.clientHeight || 600;
      const views = buildGridViews(this.gridLayout, w, h, orthographic, GRID_TOP_BAND_PX);
      // Single (non-keyed) viewState so all panels share one camera.
      this.deck.setProps({ views: views as any, viewState: this.viewState });
    }
    this.render();
  }

  /**
   * Set orthographic / perspective projection for 3D.
   * No-op in 2D (always orthographic).
   */
  setOrtho3D(v: boolean): void {
    if (this.ortho3D === v) return;
    this.ortho3D = v;
    if (this.dims === 3) {
      this.deck.setProps({ views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: v }) });
    }
    this.render();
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
   * Replaces the old boolean setDepthFade; 0 is equivalent to false, >0 to true.
   */
  setDepthFadeStrength(v: number): void {
    const clamped = Math.max(0, Math.min(1, v));
    if (this.depthFadeStrength === clamped) return;
    this.depthFadeStrength = clamped;
    if (clamped > 0) {
      this.depthFade = new DepthFadeExtension({ strength: clamped });
    }
    this.render();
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
    this.deck.setProps({
      views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: state.orthographic }),
      viewState: vs as any,
    });
    this.userMoved = true; // prevent auto-fit from resetting the restored camera
    this.render();
  }

  /**
   * Fit the 3D view to [minX, minY, minZ, maxX, maxY, maxZ] bounds.
   * Sets the target to the centroid and zoom to show all points.
   */
  fit3D(b: [number, number, number, number, number, number], force = false): void {
    if (this.userMoved && !force) return;
    if (force) this.userMoved = false;
    const cx = (b[0] + b[3]) / 2;
    const cy = (b[1] + b[4]) / 2;
    const cz = (b[2] + b[5]) / 2;
    const dx = Math.max(b[3] - b[0], 1e-6);
    const dy = Math.max(b[4] - b[1], 1e-6);
    const dz = Math.max(b[5] - b[2], 1e-6);
    // Use the full 3-D bounding-sphere diagonal so the whole box is always
    // in front of the near plane regardless of camera angle (including the
    // front-face corners, which are closer to the camera and subtend a larger
    // angle than the max single-axis extent alone would account for).
    const size = Math.sqrt(dx * dx + dy * dy + dz * dz);
    let w = this.container.clientWidth || 800;
    let h = this.container.clientHeight || 600;
    // In grid mode, use a single panel's dimensions for the zoom calculation.
    if (this.gridEnabled) {
      const rects = gridViewRects(this.gridLayout, w, h, GRID_TOP_BAND_PX);
      const r = rects[0] ?? { w, h: h - GRID_TOP_BAND_PX };
      w = r.w;
      h = r.h;
    }
    const zoom = Math.log2((Math.min(w, h) * 0.75) / size);
    const orbitState: OrbitViewState = {
      target: [cx, cy, cz],
      zoom,
      rotationX: 20,
      rotationOrbit: 0,
    };
    this.applyViewState(orbitState);
  }

  /**
   * Project all 3D points to screen space via the current OrbitViewport.
   * Returns a flat Float32Array of [sx0, sy0, sx1, sy1, ...], or null when the viewport is not ready.
   */
  /**
   * The current viewport, or undefined before deck.gl has initialized (getViewports
   * asserts then; callers such as the viewer's per-frame 3D hit index run that early).
   */
  private viewport(): any {
    if (!this.deckEx?.viewManager) return undefined;
    const vps = this.deckEx.getViewports?.();
    if (!vps?.length) return undefined;
    // In grid mode, return the first panel's viewport for unproject/project operations.
    if (this.gridEnabled) return vps.find((v: any) => v.id === 'panel-0') ?? vps[0];
    return vps[0];
  }

  /**
   * Convert canvas-absolute pixel coordinates to panel-local coordinates.
   *
   * In 3D grid mode every panel shares the same camera, so `projectAll3D` builds
   * the ScreenHitIndex using panel-0's pixelProjectionMatrix (which outputs viewport-local
   * [0..panelW, 0..panelH] coordinates, **not** canvas-absolute).
   * To hit-test correctly against canvas-absolute mouse coordinates the caller must
   * subtract the panel's canvas offset before querying the index.
   *
   * In non-grid mode the single viewport starts at (0,0), so canvas-absolute equals
   * viewport-local — no adjustment needed.
   */
  panelLocalXY(x: number, y: number): [number, number] {
    if (!this.gridEnabled) return [x, y];
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const rects = gridViewRects(this.gridLayout, w, h, GRID_TOP_BAND_PX);
    for (const r of rects) {
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) {
        return [x - r.x, y - r.y];
      }
    }
    // Pointer is in the top band (above all panels) — return unchanged.
    return [x, y];
  }

  /** Screen positions of 3D points (panel-local px); `depthOut[i]` gets normalized device z. */
  projectAll3D(xyz: Float32Array, n: number, depthOut?: Float32Array): Float32Array | null {
    const vp = this.viewport();
    if (!vp) return null;
    const out = new Float32Array(n * 2);
    // Project through the view-projection matrix to normalized device coordinates, then
    // scale to this viewport's own pixels: panel-local in grid mode, the same space the hover
    // lookup uses. (The pixel-projection matrix does not match a grid panel's viewport.)
    // One multiply and divide per point, no allocation.
    const m: number[] | undefined = (vp as any).viewProjectionMatrix;
    const vw = (vp as any).width as number;
    const vh = (vp as any).height as number;
    if (m && m.length === 16 && vw > 0 && vh > 0) {
      const hw = vw / 2;
      const hh = vh / 2;
      for (let i = 0; i < n; i++) {
        const x = xyz[3 * i];
        const y = xyz[3 * i + 1];
        const z = xyz[3 * i + 2];
        // Column-major 4×4 multiply: clip = m * [x, y, z, 1]ᵀ
        const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
        const rcw = 1 / cw;
        out[2 * i] = (cx * rcw + 1) * hw;
        out[2 * i + 1] = (1 - cy * rcw) * hh;
        if (depthOut) depthOut[i] = (m[2] * x + m[6] * y + m[10] * z + m[14]) * rcw;
      }
      return out;
    }
    // Fallback: use vp.project (allocates a temporary array per point).
    for (let i = 0; i < n; i++) {
      const proj = vp.project([xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]]);
      out[2 * i] = proj[0];
      out[2 * i + 1] = proj[1];
      if (depthOut) depthOut[i] = proj[2] ?? 0;
    }
    return out;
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

  /**
   * Reset the 3D camera to the initial position (T3).
   */
  resetCamera3D(): void {
    if (this.dims !== 3) return;
    this.userMoved = false;
    const vs = this.viewState as OrbitViewState;
    const next: OrbitViewState = { ...vs, rotationX: 20, rotationOrbit: 0 };
    this.applyViewState(next);
  }

  // ---- 2D rotation ---------------------------------------------------

  /**
   * Set the 2D map rotation angle (degrees, clockwise positive).
   * Only active in 2D mode; no-op in 3D.
   */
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

  /**
   * Adjust the 2D map rotation by a delta (degrees, positive = clockwise).
   * Only active in 2D mode.
   */
  adjustRotation2D(deltaDeg: number): void {
    if (this.dims !== 2) return;
    this.userMoved = true;
    const current = (this.viewState as OrbitViewState).rotationOrbit ?? 0;
    this.setRotation2D(current + deltaDeg);
  }

  /**
   * Return the current 2D rotation angle in degrees (0 = north-up).
   * Returns 0 in 3D mode.
   */
  getRotation2D(): number {
    if (this.dims !== 2) return 0;
    return (this.viewState as OrbitViewState).rotationOrbit ?? 0;
  }

  // ---- Keyboard pan / zoom helpers (used by InputDispatcher) --------------------

  /**
   * Pan the view by a fraction of the viewport size (positive x = right, positive y = down).
   * Works in both 2D and 3D.
   */
  panByFraction(fracX: number, fracY: number): void {
    this.userMoved = true;
    const vp = this.viewport();
    const vs = this.viewState as OrbitViewState;
    if (vp) {
      const cx = this.container.clientWidth / 2;
      const cy = this.container.clientHeight / 2;
      const dx = fracX * this.container.clientWidth;
      const dy = fracY * this.container.clientHeight;
      // Unproject center and center+delta to get world-space delta.
      const c = vp.unproject([cx, cy]);
      const p = vp.unproject([cx + dx, cy + dy]);
      const target = vs.target as number[];
      const next: OrbitViewState = {
        ...vs,
        target: [target[0] + (c[0] - p[0]), target[1] + (c[1] - p[1]), target[2] ?? 0] as [number, number, number],
      };
      this.applyViewState(next);
    } else {
      // Fallback: use zoom to compute world units.
      const scale = 2 ** (vs.zoom as number);
      const target = vs.target as number[];
      const dx = (fracX * this.container.clientWidth) / scale;
      const dy = (fracY * this.container.clientHeight) / scale;
      const next: OrbitViewState = {
        ...vs,
        target: [target[0] + dx, target[1] + dy, target[2] ?? 0] as [number, number, number],
      };
      this.applyViewState(next);
    }
  }

  /**
   * Adjust the zoom level by `delta` deck.gl zoom units (positive = zoom in).
   */
  adjustZoom(delta: number): void {
    this.userMoved = true;
    const vs = this.viewState as OrbitViewState;
    const next: OrbitViewState = {
      ...vs,
      zoom: (vs.zoom as number) + delta,
    };
    this.applyViewState(next);
  }

  /**
   * Set a camera preset: top (looking down Z), front (facing Y), or side (facing X).
   */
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

  /** requestAnimationFrame id of a running camera animation (null when idle). */
  private _camTween: number | null = null;

  /** Stop a running camera animation, leaving the camera where it is. */
  cancelCameraAnimation(): void {
    if (this._camTween !== null) cancelAnimationFrame(this._camTween);
    this._camTween = null;
  }

  /**
   * Animate the camera to a new 3D orientation, easing in and out over `durationMs`.
   * The orbit angle takes the shorter way around. Every frame updates the stored view
   * state too, so redraws during the animation (labels, grid, gizmo) never jump it to the
   * end. Grabbing the map stops the animation. No-op in 2D.
   */
  setCameraWithTransition(rotationX: number, rotationOrbit: number, durationMs = 450): void {
    if (this.dims !== 3) return;
    this.cancelCameraAnimation();
    const from = this.viewState as OrbitViewState;
    const x0 = from.rotationX ?? 0;
    const o0 = from.rotationOrbit ?? 0;
    const dOrbit = ((((rotationOrbit - o0) % 360) + 540) % 360) - 180;
    const dX = rotationX - x0;
    this.userMoved = true;
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / Math.max(1, durationMs));
      const k = ease(t);
      const vs = this.viewState as OrbitViewState;
      const next = { ...vs, rotationX: x0 + dX * k, rotationOrbit: o0 + dOrbit * k } as OrbitViewState;
      this.applyViewState(next);
      if (t < 1) {
        this._camTween = requestAnimationFrame(step);
      } else {
        this._camTween = null;
        const zoom = typeof (next as any).zoom === 'number' ? (next as any).zoom : 0;
        this.viewChangeCallback?.(zoom);
      }
    };
    this._camTween = requestAnimationFrame(step);
  }

  /**
   * Adjust the 3D orbit angle and tilt directly (used by the gizmo drag).
   * `deltaOrbit` and `deltaX` are absolute target values, not deltas — the
   * caller tracks the drag start state.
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

  /**
   * Return the current 3D camera orientation, or null when not in 3D mode.
   * Used by GizmoOverlay to read the view state each frame.
   */
  getViewState3D(): { rotationX: number; rotationOrbit: number; target: [number, number, number] } | null {
    if (this.dims !== 3) return null;
    const vs = this.viewState as OrbitViewState;
    return {
      rotationX: vs.rotationX ?? 20,
      rotationOrbit: vs.rotationOrbit ?? 0,
      target: (vs.target as [number, number, number]) ?? [0, 0, 0],
    };
  }

  /**
   * Apply navigation preset and option settings to the deck.gl controller.
   *
   * Preset controls the primary drag button behavior per 2D/3D mode:
   *   dataMap/molecular  2D: left=pan, right=rotate  3D: left=orbit, right/shift=pan
   *   cad                2D: left=pan (middle=pan via emulateMiddleButton)  3D: left=orbit
   *   design             2D: left=lasso (tool is set at the Atlas level), drag pan via Space
   *
   * invertZoom and scrollGesture are applied via a non-passive wheel interceptor installed
   * on the deck.gl canvas.  When both are default (zoom, not inverted) the interceptor is
   * removed so deck.gl handles the wheel natively.
   */
  setNavSettings(settings: NavigationSettings, dims: 2 | 3, getTool?: () => 'pan' | 'lasso' | 'annotate'): void {
    if (getTool) this.getTool = getTool;
    // ── deck.gl controller props ──────────────────────────────────────────────
    // 2D: left-drag pans (dragMode:'pan'), right-drag rotates via alternateMode.
    // 3D: left-drag orbits (dragMode:'rotate'), right-drag pans via alternateMode.
    // scrollZoom is disabled when scrollGesture=pan (NavController handles the wheel).
    const dragMode: 'pan' | 'rotate' = dims === 3 ? 'rotate' : 'pan';
    this.deck.setProps({
      controller: {
        scrollZoom: settings.scrollGesture === 'pan' ? false : { speed: 0.01, smooth: false },
        doubleClickZoom: dims === 2,
        dragMode,
      } as any,
    });

    // ── NavController: preset-specific pointer and wheel behaviour ───────────
    if (this.navController) {
      this.navController.update(settings, dims);
    } else {
      this.navController = new NavController(
        {
          getDeck: () => this.deck,
          getViewState: () => this.viewState as OrbitViewState,
          setViewState: (vs: OrbitViewState) => {
            this.applyViewState(vs);
          },
          container: this.container,
          getTool: () => this.getTool?.() ?? 'pan',
        },
        settings,
        dims,
      );
    }
  }

  // ---- Grid mode -----------------------------------------------

  /**
   * Enable or disable grid mode (small multiples).
   *
   * When enabled, the deck.gl Deck switches to a multi-view layout with one
   * OrbitView per panel.  All views share the same OrbitViewState so cameras are
   * linked.  Per-panel layers (id prefix `gN-`) are restricted to their panel
   * via `layerFilter`; labels, outlines and the hover ring render in all views.
   *
   * @param enabled       Whether grid mode is active.
   * @param layout        Grid layout string (e.g. '2x2').
   * @param panelColors   Per-panel RGBA arrays (length == panel count).
   *                      Pass null for a panel to fall back to the PointSet's own colors.
   */
  setGrid(enabled: boolean, layout: GridLayout, panelColors: (Uint8Array | null)[]): void {
    const wasEnabled = this.gridEnabled;
    this.gridEnabled = enabled;
    this.gridLayout = layout;
    this.gridPanelColors = panelColors;

    if (enabled) {
      const w = this.container.clientWidth || 800;
      const h = this.container.clientHeight || 600;
      const orthographic = this.dims === 2 || this.ortho3D;
      const views = buildGridViews(layout, w, h, orthographic, GRID_TOP_BAND_PX);
      // Single (non-keyed) viewState so deck.gl applies the same camera to all panels.
      this.deck.setProps({ views: views as any, viewState: this.viewState });
    } else if (wasEnabled) {
      // Restore single-view mode.
      this.deck.setProps({
        views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: this.dims === 2 || this.ortho3D }),
        viewState: this.viewState as any,
      });
    }
    this.version++;
    this.render();
  }

  /** Return grid mode enabled state (for PNG export and harness inspection). */
  get isGridEnabled(): boolean {
    return this.gridEnabled;
  }

  /** Return current grid layout. */
  get gridLayoutValue(): GridLayout {
    return this.gridLayout;
  }

  /** Return per-panel colors (for harness inspection). */
  get gridColors(): (Uint8Array | null)[] {
    return this.gridPanelColors;
  }

  /** Destroy the NavController (called when the renderer is torn down). */
  destroyNavController(): void {
    this.navController?.destroy();
    this.navController = null;
  }

  /** Find the world position of a point by its index in the latest point set. */
  private findPointPosition(idx: number): number[] | null {
    // Search the sets in reverse (last set is drawn on top).
    for (let si = this.sets.length - 1; si >= 0; si--) {
      const s = this.sets[si];
      const nd = s.positionStride ?? 2;
      if (idx < s.length) {
        // x, y (and z in 3D), so the hover ring sits on the point in both views.
        return Array.from(s.positions.subarray(nd * idx, nd * idx + nd));
      }
    }
    return null;
  }

  /**
   * Flush any pending layer updates and re-render, then synchronise the GPU so
   * that the WebGL drawing buffer is fully populated before pixel readback.
   *
   * Without this, two separate races can produce an all-black export canvas:
   *
   * 1. Pending layer updates: deck.setProps({ layers }) stores new layers in
   *    layerManager._nextLayers (processed only in the next RAF via updateLayers()).
   *    deck.redraw('export') bypasses updateLayers(), so a readback immediately
   *    after setPointSets / setHoverRing / toggleCategory uses stale layers.
   *
   * 2. GPU asynchrony: WebGL commands are queued to the GPU process and may not
   *    be complete when drawImage() reads the drawing buffer.  gl.finish() blocks
   *    the CPU until the GPU has executed all queued commands, guaranteeing the
   *    drawing buffer is fully rendered before we read it.
   *    (luma.gl sets preserveDrawingBuffer:true by default, so the buffer itself
   *    is preserved — but its contents must still be GPU-flushed before readback.)
   */
  private _flushForExport(): void {
    const lm = this.deckEx.layerManager;
    if (lm?.needsUpdate?.()) lm.updateLayers();
    this.deck.redraw('export');
    // Block until GPU work is done so drawImage() reads the finished frame.
    const gl = this.deckEx.device?.gl;
    gl?.finish();
  }

  toDataURL(background: string): string {
    this._flushForExport();
    const canvas = (this.deckEx.getCanvas?.() ?? this.container.querySelector('canvas'))!;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const g = out.getContext('2d')!;
    g.fillStyle = background;
    g.fillRect(0, 0, out.width, out.height);
    // Blur glow is on a secondary canvas behind deck — composite it first.
    if (this._glowBlur?.blurCanvas && this.style.glow && this.style.glowStyle === 'blur') {
      g.drawImage(this._glowBlur.blurCanvas, 0, 0);
    }
    g.drawImage(canvas, 0, 0);
    return out.toDataURL('image/png');
  }

  /** Render the current frame to a PNG and resolve with its bytes. */
  toPngBytes(background: string): Promise<Uint8Array> {
    this._flushForExport();
    const canvas = (this.deckEx.getCanvas?.() ?? this.container.querySelector('canvas'))!;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const g = out.getContext('2d')!;
    g.fillStyle = background;
    g.fillRect(0, 0, out.width, out.height);
    // Blur glow is on a secondary canvas behind deck — composite it first.
    if (this._glowBlur?.blurCanvas && this.style.glow && this.style.glowStyle === 'blur') {
      g.drawImage(this._glowBlur.blurCanvas, 0, 0);
    }
    g.drawImage(canvas, 0, 0);
    return new Promise<Uint8Array>((resolve, reject) => {
      out.toBlob((blob) => {
        if (!blob) {
          reject(new Error('canvas.toBlob returned null'));
          return;
        }
        blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      }, 'image/png');
    });
  }

  /** Like toPngBytes, but also composites the title overlay and annotations. */
  async toPngBytesWithOverlay(background: string, overlay: OverlayState): Promise<Uint8Array> {
    // Load the title font before compositing so it is available on the canvas.
    const fontFamily = overlay.titleOverlay?.fontFamily?.trim();
    if (fontFamily) {
      try {
        await ensureFont(fontFamily, [400, 700]);
        const fontSize = overlay.titleOverlay?.fontSize ?? 24;
        await document.fonts.load(`700 ${fontSize}px '${fontFamily}'`);
      } catch {
        // Font unavailable — fall back to sans-serif silently.
      }
    }

    this._flushForExport();
    const canvas = (this.deckEx.getCanvas?.() ?? this.container.querySelector('canvas'))!;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const g = out.getContext('2d')!;
    g.fillStyle = background;
    g.fillRect(0, 0, out.width, out.height);
    // Blur glow is on a secondary canvas behind deck — composite it first.
    if (this._glowBlur?.blurCanvas && this.style.glow && this.style.glowStyle === 'blur') {
      g.drawImage(this._glowBlur.blurCanvas, 0, 0);
    }
    g.drawImage(canvas, 0, 0);

    // Build annotation screen positions for compositing.
    // Box position = projectWorld(worldX + offsetX, worldY + offsetY) (world-unit offsets).
    const dpr = window.devicePixelRatio || 1;
    const annotationsWithPos = [...overlay.annotations.values()].flatMap((ann) => {
      const pt = this.projectWorld(ann.worldX, ann.worldY);
      if (!pt) return [];
      const boxPt = this.projectWorld(ann.worldX + ann.offsetX, ann.worldY + ann.offsetY) ?? pt;
      return [{ ann, screenX: pt[0], screenY: pt[1], boxX: boxPt[0], boxY: boxPt[1] }];
    });

    const gizmoVS = this.dims === 3 && this.dataBoxShowGizmo ? this.getViewState3D() : null;
    await compositeOverlay(g, {
      cssWidth: this.container.clientWidth,
      cssHeight: this.container.clientHeight,
      dpr,
      title: overlay.titleOverlay,
      annotations: annotationsWithPos,
      aroundLabels: overlay.aroundLabels,
      leaderStyle: overlay.leaderStyle,
      leaderColor: overlay.leaderColor,
      leaderWidth: overlay.leaderWidth,
      labelFontFamily: overlay.labelFontFamily,
      shapes: overlay.shapes,
      projectWorld: (wx, wy) => this.projectWorld(wx, wy),
      gizmo: gizmoVS ? { rotationOrbit: gizmoVS.rotationOrbit, rotationX: gizmoVS.rotationX } : undefined,
    });

    return new Promise<Uint8Array>((resolve, reject) => {
      out.toBlob((blob) => {
        if (!blob) {
          reject(new Error('canvas.toBlob returned null'));
          return;
        }
        blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      }, 'image/png');
    });
  }

  /**
   * CPU-side count of points that would pass the current filter (useful for test assertions
   * without needing GPU pixel reads).  Returns the total point count when no filter is active.
   * O(sets) when passCount is stored on each FilterAttribute (set by filterForCodes).
   */
  get filterPassCount(): number {
    let total = 0;
    for (let si = 0; si < this.sets.length; si++) {
      const filter = this.filters[si] ?? null;
      // A filter with a precomputed array must always be counted precisely,
      // even when hidden.size === 0 (the precomputed values carry histogram bits).
      if (!filter || (filter.hidden.size === 0 && !filter.precomputed)) {
        total += this.sets[si]?.length ?? 0;
      } else if (filter.passCount !== undefined) {
        // passCount stored when the precomputed array was built — no O(n) scan needed.
        total += filter.passCount;
      } else {
        const vals = buildFilterValues(filter);
        for (const v of vals) {
          if (v > 0.5) total++;
        }
      }
    }
    return total;
  }

  /**
   * Render the blur glow onto the secondary canvas (called from onAfterRender).
   * No-op when blur glow is not enabled.
   */
  private _renderBlurGlow(): void {
    const enabled = this.style.glow && this.style.glowStyle === 'blur';
    if (!enabled) {
      // Clear the blur canvas if it exists (switching back to sprites or disabling glow).
      this._glowBlur?.clear();
      return;
    }

    // Lazily create the blur renderer.
    if (!this._glowBlur) {
      try {
        this._glowBlur = new GlowBlurRenderer(this.container);
      } catch {
        // WebGL2 not available (e.g. some test environments).
        return;
      }
    }

    if (!this._glowCache) return;

    // Build u_mvp = viewProjectionMatrix (= projMatrix * viewMatrix).
    //
    // Deck.gl's offset-mode clip formula resolves to:
    //   clip_deck = projMatrix * viewMatrix * [worldPos, 1]
    //             = viewProjectionMatrix * [worldPos, 1]
    // where viewMatrix = viewMatrixUncentered * T(-target).
    // Dividing clip.xy / clip.w in SPLAT_VS gives NDC that exactly matches where
    // deck rasterises each point, for both 2D (orthographic, clip.w=1) and 3D
    // (perspective, clip.w = focal-distance term > 0 for visible points).
    //
    // Prefer _lastRenderedViewport (captured from layerFilter this frame) over the
    // viewport() helper which calls deck.getViewports() and can be stale by one frame
    // after setDims/fitView/resize/transitions.
    const vp = this._lastRenderedViewport ?? this.viewport();
    if (!vp) return;
    const rawMvp: ArrayLike<number> | undefined = (vp as any).viewProjectionMatrix;
    if (!rawMvp || rawMvp.length < 16) return;
    const mvp = rawMvp instanceof Float32Array ? rawMvp : new Float32Array(rawMvp);

    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;
    const dpr = window.devicePixelRatio || 1;
    const strength = this.style.glowStrength ?? 0.4;
    const radius = this.style.glowRadius ?? 40;

    // Build clip rects for grid mode.
    let clips: BlurClipRect[] | null = null;
    if (this.gridEnabled) {
      const rects = gridViewRects(this.gridLayout, w, h, GRID_TOP_BAND_PX);
      clips = rects.map((r: any) => ({ x: r.x ?? 0, y: r.y ?? 0, w: r.w, h: r.h }));
    }

    this._glowBlur.render(this._glowCache, mvp, w, h, strength, radius, clips, dpr);

    // Maintain the live-composite canvas so video recording includes the blur halo.
    const deckCanvas = this.deckEx.getCanvas?.() ?? this.container.querySelector('canvas');
    if (deckCanvas) {
      if (!this._liveComposite) {
        this._liveComposite = document.createElement('canvas');
        this._liveCompositeCtx = this._liveComposite.getContext('2d');
      }
      const lc = this._liveComposite;
      if (lc.width !== deckCanvas.width || lc.height !== deckCanvas.height) {
        lc.width = deckCanvas.width;
        lc.height = deckCanvas.height;
      }
      const ctx = this._liveCompositeCtx!;
      ctx.fillStyle = this._plotBg;
      ctx.fillRect(0, 0, lc.width, lc.height);
      ctx.drawImage(this._glowBlur.blurCanvas, 0, 0);
      ctx.drawImage(deckCanvas, 0, 0);
    }
  }

  /**
   * Lazily create the Canvas2D grid canvas and insert it before the deck.gl canvas
   * in the container's DOM so that it renders behind the scatter points.
   */
  private _ensureGridCanvas(): HTMLCanvasElement {
    if (this._gridCanvas) return this._gridCanvas;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none';
    canvas.setAttribute('aria-hidden', 'true');
    // Insert BEFORE deck.gl's canvas (deck.gl's canvas is in the container by now).
    // DOM paint order: earlier = behind, later = in front.  Grid should be behind points.
    const deckCanvas = this.container.querySelector('canvas');
    if (deckCanvas) {
      this.container.insertBefore(canvas, deckCanvas);
    } else {
      this.container.appendChild(canvas);
    }
    this._gridCanvas = canvas;
    this._gridCtx = canvas.getContext('2d');
    return canvas;
  }

  /**
   * Project the 3D floor/wall grid segments onto the Canvas2D overlay and draw them.
   * Called from onAfterRender so the viewport used for projection is always current.
   *
   * The Canvas2D canvas is placed BEFORE the deck.gl canvas in DOM order so it renders
   * behind the scatter points (deck.gl canvas has a transparent background).
   * Face selection (which planes are visible) uses the same smoothstep logic as the
   * GPU shader, computed here on the CPU from the current viewState.
   */
  private _renderGridCanvas(): void {
    const show = this.dims === 3 && this.dataBoxShowGrid && (this._gridSegs?.length ?? 0) > 0;
    if (!show) {
      if (this._gridCtx && this._gridCanvas) {
        this._gridCtx.clearRect(0, 0, this._gridCanvas.width, this._gridCanvas.height);
      }
      return;
    }

    const canvas = this._ensureGridCanvas();
    const ctx = this._gridCtx!;

    // Keep physical canvas size in sync with the container.
    const dpr = window.devicePixelRatio || 1;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    // Use CSS-pixel coordinate space (scale transform by dpr).
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Use the viewport captured during this frame's layerFilter pass.
    const vp = this._lastRenderedViewport ?? this.viewport();
    if (!vp) return;

    const vs = this.viewState as OrbitViewState;
    const orbit = vs.rotationOrbit ?? 0;
    const rotX = vs.rotationX ?? 20;

    // Camera direction in world space: taken from the viewport deck.gl actually rendered
    // (camera position minus the orbit target), so it always matches the drawn view.
    // The angle formula is only a fallback before the first frame.
    let camX: number;
    let camY: number;
    let camZ: number;
    const camVp = this._lastRenderedViewport ?? vp;
    const camPos = (camVp as { cameraPosition?: number[] } | null)?.cameraPosition;
    if (camPos && camPos.length >= 3) {
      const t = (vs.target as number[] | undefined) ?? [0, 0, 0];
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

    const opacity = this.overlayDescs.find((d) => d.id === 'data-box')?.opacity ?? 1;
    const gridBaseAlpha = 90; // 0–255 base alpha for normal grid lines
    const accentBaseAlpha = 170; // 0–255 base alpha for accent (major) grid lines

    // Smoothstep: 0 at x≤edge0, 1 at x≥edge1, cubic in between.
    const ss = (edge0: number, edge1: number, x: number): number => {
      const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
      return t * t * (3 - 2 * t);
    };

    // Which segments are visible, and how strongly, depends only on the (shared) camera.
    const visible: { src: number[]; tgt: number[]; alpha: number }[] = [];
    for (const seg of this._gridSegs!) {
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

    // Draw once per rendered viewport (one per panel in grid mode). Each viewport projects
    // to its own local pixels, so shift by its offset and clip to its area.
    const viewports: { x?: number; y?: number; width?: number; height?: number; project: (p: number[]) => number[] }[] =
      (this.deck as unknown as { getViewports?: () => typeof viewports }).getViewports?.() ?? [vp];
    for (const pvp of viewports.length ? viewports : [vp]) {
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

  destroy(): void {
    this.cancelCameraAnimation();
    // Clean up NavController before finalizing.
    this.navController?.destroy();
    this.navController = null;
    // Clean up blur glow renderer.
    this._glowBlur?.destroy();
    this._glowBlur = null;
    this._liveComposite = null;
    this._liveCompositeCtx = null;
    // Remove grid canvas overlay if present.
    this._gridCanvas?.remove();
    this._gridCanvas = null;
    this._gridCtx = null;
    this.deck.finalize();
  }
}
