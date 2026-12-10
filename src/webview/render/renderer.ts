import { Deck, OrbitView, type OrbitViewState } from '@deck.gl/core';
import { CollisionFilterExtension, DataFilterExtension } from '@deck.gl/extensions';
import { ScatterplotLayer } from '@deck.gl/layers';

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
import { type BlurClipRect, GlowBlurRenderer } from './glowBlur';
import { gridLayerFilter } from './gridViews';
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
import { CameraState, ORBIT_2D_ROTATION_X, type CameraHost } from './camera';
import { GridCanvas3D } from './grid3d';
import { premultiply } from './extensions';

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
  private version = 0;
  private pointerListeners: ((p: { x: number; y: number; world: [number, number] } | null) => void)[] = [];
  labels: MapLabel[] = [];
  private outlines: [number, number][][] = [];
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
  /** 3D data extent the box, floor grid and gizmo are drawn on. Null = none. */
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
   * GridCanvas3D which projects each visible segment to 2D and draws it on the
   * grid canvas overlay (placed behind the deck.gl canvas in DOM).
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

  // ---- Brush overlay ---
  private brushColors: Uint8Array | null = null;
  private brushPositions: Float32Array | null = null;
  private brushN = 0;

  // ---- Shapes ---
  private shapes: Shape[] = [];

  // ---- Filters ---
  /** Per-point-set filter attributes (category codes + hidden set). */
  private filters: (FilterAttribute | null)[] = [];
  /** Per-point-set search match mask (1 = match, 0 = non-match).  Null per set means no search active. */
  private searchFilters: (Float32Array | null)[] = [];

  // ---- Camera and navigation (delegated to CameraState) ----
  /** All camera/navigation state and methods. */
  private cam: CameraState;

  // ---- 3D grid canvas overlay (delegated to GridCanvas3D) ----
  private gridCanvas = new GridCanvas3D();

  private allVisible(n: number): Float32Array {
    if (this.ones.length < n) this.ones = new Float32Array(Math.max(n, this.ones.length * 2)).fill(1);
    return this.ones.subarray(0, n);
  }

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

    // Camera state is created before deck so its host callbacks can reference deck via closure.
    const cameraHost: CameraHost = {
      container,
      setDeckProps: (props) => this.deck.setProps(props as any),
      getViewports: () => this.deckEx.getViewports?.() ?? [],
      hasViewManager: () => !!this.deckEx?.viewManager,
      render: () => this.render(),
      getDeck: () => this.deck,
    };
    this.cam = new CameraState(cameraHost, initState);

    this.deck = new Deck({
      parent: container,
      views: new OrbitView({ id: 'orbit', orbitAxis: 'Z', orthographic: true }),
      viewState: initState as any,
      controller: {
        scrollZoom: { speed: 0.01, smooth: false },
        doubleClickZoom: true,
        dragMode: 'pan',
      } as any,
      onViewStateChange: ({ viewState, interactionState }: any) => {
        this.cam.viewState = viewState;
        if (interactionState?.isDragging || interactionState?.isZooming || interactionState?.isPanning) {
          this.cam.userMoved = true;
          this.cam.cancelCameraAnimation();
        }
        // The view state is controlled (passed as a prop), so deck.gl only moves the camera
        // when it is set here: without this call, drag-to-pan and controller orbits do nothing.
        this.deck.setProps({ viewState });
        const zoom = typeof viewState.zoom === 'number' ? viewState.zoom : 0;
        // Notify via the same path as applyViewState.
        this.cam.notifyViewChange(zoom);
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
          this.cam.dims === 3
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
        if (!this.cam.gridEnabled || (args.viewport as any).id === 'panel-0') {
          this._lastRenderedViewport = args.viewport;
        }
        if (this.cam.gridEnabled) return gridLayerFilter(args);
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
          if ((cw !== this.cam._lastCanvasW || ch !== this.cam._lastCanvasH) && cw > 0 && ch > 0) {
            if (!this.cam.userMoved && this.cam._lastFitArgs && this.cam.dims === 2) {
              const { b, padRight: pr, padExtra: pe } = this.cam._lastFitArgs;
              this.fit(b, false, pr, pe);
            }
            // Rebuild grid views so viewport bounds stay in sync after resize.
            if (this.cam.gridEnabled) this.cam.rebuildGridViews();
            this.cam._lastCanvasW = cw;
            this.cam._lastCanvasH = ch;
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

    // K-fix: overlay siblings (MapQuickPanel selects, FilterChips, …) have pointer-events:auto
    // and sit over the canvas.  Their mousemove events don't bubble to the canvas, so
    // deck.gl's MoveInput never fires.  Re-dispatch on the canvas when the cursor is inside it.
    let _deckMoveDispatching = false;
    document.addEventListener('mousemove', (e: MouseEvent) => {
      if (_deckMoveDispatching) return;
      const canvas = container.querySelector<HTMLCanvasElement>('canvas');
      if (!canvas || e.target === canvas) return;
      const rect = canvas.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      if (cx < 0 || cy < 0 || cx >= rect.width || cy >= rect.height) return;
      _deckMoveDispatching = true;
      canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: false, cancelable: true, clientX: e.clientX, clientY: e.clientY, buttons: e.buttons, button: e.button }));
      _deckMoveDispatching = false;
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

  /** Register a callback fired when the zoom level changes. */
  onViewChange(cb: (zoom: number) => void): void {
    this.cam.onViewChange(cb);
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
    const vp = this.cam.viewport();
    if (vp) {
      const [wx, wy] = vp.unproject([x, y]);
      return [wx, wy];
    }
    // Fallback: the orthographic view centered on target (y up, flipY false).
    const scale = 2 ** (this.cam.viewState.zoom as number);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const t = this.cam.viewState.target as number[];
    return [t[0] + (x - w / 2) / scale, t[1] - (y - h / 2) / scale];
  }

  /** World units per screen pixel at the current zoom. */
  worldPerPixel(): number {
    return 2 ** -(this.cam.viewState.zoom as number);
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
    const vp = this.cam.viewport();
    if (vp && this.cam.dims === 3 && targetWorldZ !== undefined) {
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
    return this.cam.currentZoom();
  }

  /** Project world coordinates to CSS-pixel screen coordinates (inverse of unproject).
   *  Returns null when the viewport is not ready.
   *  wz is optional; in 2D it is ignored; in 3D it is used for the perspective projection. */
  projectWorld(wx: number, wy: number, wz = 0): [number, number] | null {
    const vp = this.cam.viewport();
    if (vp) {
      const coords: [number, number] | [number, number, number] = this.cam.dims === 3 ? [wx, wy, wz] : [wx, wy];
      const [sx, sy] = vp.project(coords);
      return [sx, sy];
    }
    // Fallback: orthographic view centered on target.
    const scale = 2 ** (this.cam.viewState.zoom as number);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const t = this.cam.viewState.target as number[];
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
    if (this.cam.dims !== 3) return 0;
    const vp = this.cam.viewport();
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
   */
  setOverlayLayer(id: string, factory: ((opacity: number) => unknown) | null): void {
    if (factory) this.overlayFactories.set(id, factory);
    else this.overlayFactories.delete(id);
    this.render();
  }

  /**
   * Update the plot background colour used by the live-composite canvas.
   */
  setPlotBackground(bg: string): void {
    this._plotBg = bg || '#1e1e1e';
  }

  /**
   * Return the canvas element to use for MediaRecorder (video export).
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
   */
  setBoxes(boxes2D: Box2D[], boxes3D: Box3D[]): void {
    this.boxes2D = boxes2D.length ? boxes2D : null;
    this.boxes3D = boxes3D.length ? boxes3D : null;
    this.render();
  }

  /**
   * Set the live lasso bounding box (shown while the user is drawing a lasso selection).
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

  // ---- Runtime-accessible internals (private in TS, used by harness scenarios) ----

  /**
   * Direct access to the current view state (deck.gl OrbitViewState).
   * @internal Accessed by harness scenarios as `renderer.viewState` at runtime.
   */
  get viewState(): OrbitViewState { return this.cam.viewState; }

  /**
   * Direct access to the grid Canvas2D element.
   * @internal Accessed by harness scenarios as `renderer._gridCanvas` at runtime.
   */
  get _gridCanvas(): HTMLCanvasElement | null { return this.gridCanvas.canvasEl; }

  // ---- Camera delegation (public API — same surface as before) ----------------

  /** Zoom level set by the last fit() call. Used for zoom-dependent fine-label visibility. */
  get fittedZoom(): number { return this.cam.fittedZoom; }

  /**
   * Depth-fade strength (0–1). Moved to CameraState; re-exposed here so harness scenarios
   * that read `a.renderer.depthFadeStrength` continue to work.
   * @internal
   */
  get depthFadeStrength(): number { return this.cam.depthFadeStrength; }

  /**
   * Setter so that harness scenarios can write `a.renderer['viewState'] = vs` and have the
   * assignment propagate to CameraState (without a setter, JS creates a shadowing own property
   * that bypasses the getter and leaves cam.viewState stale).
   * @internal
   */
  set viewState(vs: OrbitViewState) { this.cam.viewState = vs; }

  /**
   * Exposes the view-change notification function so harness scenarios that call
   * `a.renderer['viewChangeCallback']?.(zoom)` continue to trigger label updates.
   * Returns a bound wrapper that calls notifyViewChange, identical to onViewStateChange.
   * @internal
   */
  get viewChangeCallback(): ((zoom: number) => void) {
    return (zoom: number) => this.cam.notifyViewChange(zoom);
  }

  /** Fit the view to the given bounds unless the user has panned/zoomed (force overrides). */
  fit(b: [number, number, number, number], force = false, padRight = 0, padExtra = 0): void {
    this.cam.fit(b, force, padRight, padExtra);
  }

  /**
   * Fly to a world-space position with an animated transition.
   * Keeps the current zoom level; only the camera target moves.
   */
  flyToPoint(wx: number, wy: number, durationMs: number, reduced = false, wz = 0): void {
    this.cam.flyToPoint(wx, wy, durationMs, reduced, wz);
  }

  /**
   * Fit the 3D view to [minX, minY, minZ, maxX, maxY, maxZ] bounds.
   * Sets the target to the centroid and zoom to show all points.
   */
  fit3D(b: [number, number, number, number, number, number], force = false): void {
    this.cam.fit3D(b, force);
  }

  /**
   * Switch between 2D (top-down orthographic OrbitView) and 3D (perspective OrbitView) (T2/T3).
   * Resets the view state and rebuilds the Deck instance properties.
   */
  setDims(dims: 2 | 3): void {
    this.version++;
    this.cam.setDims(dims);
  }

  /** Set orthographic / perspective projection for 3D. No-op in 2D (always orthographic). */
  setOrtho3D(v: boolean): void { this.cam.setOrtho3D(v); }

  /** Toggle orthographic / perspective for 3D (keybinding key 5). */
  toggleOrtho3D(): void { this.cam.toggleOrtho3D(); }

  /** Whether orthographic 3D is active. */
  get isOrtho3D(): boolean { return this.cam.isOrtho3D; }

  /**
   * Set depth-fade strength (0 = off, 1 = full effect) for 3D mode.
   */
  setDepthFadeStrength(v: number): void { this.cam.setDepthFadeStrength(v); }

  /**
   * @deprecated Use setDepthFadeStrength instead.
   */
  setDepthFade(v: boolean): void { this.cam.setDepthFade(v); }

  /**
   * Restore a 3D camera state directly (viewer blob restore).
   */
  restoreCamera3D(state: {
    target: [number, number, number];
    zoom: number;
    rotationX: number;
    rotationOrbit: number;
    orthographic: boolean;
  }): void {
    this.cam.restoreCamera3D(state);
  }

  /** Rotate the orbit view by `degrees` around the orbit axis (Z). Used by auto-rotate animation (T3). */
  rotateOrbit(degrees: number): void { this.cam.rotateOrbit(degrees); }

  /** Reset the 3D camera to the initial position (T3). */
  resetCamera3D(): void { this.cam.resetCamera3D(); }

  /** Set the 2D map rotation angle (degrees, clockwise positive). Only active in 2D mode. */
  setRotation2D(angleDeg: number): void { this.cam.setRotation2D(angleDeg); }

  /** Adjust the 2D map rotation by a delta (degrees, positive = clockwise). Only active in 2D mode. */
  adjustRotation2D(deltaDeg: number): void { this.cam.adjustRotation2D(deltaDeg); }

  /** Return the current 2D rotation angle in degrees (0 = north-up). Returns 0 in 3D mode. */
  getRotation2D(): number { return this.cam.getRotation2D(); }

  /** Pan the view by a fraction of the viewport size. */
  panByFraction(fracX: number, fracY: number): void { this.cam.panByFraction(fracX, fracY); }

  /** Adjust the zoom level by `delta` deck.gl zoom units (positive = zoom in). */
  adjustZoom(delta: number): void { this.cam.adjustZoom(delta); }

  /** Set a camera preset: top (looking down Z), front (facing Y), or side (facing X). */
  setCameraPreset(preset: 'top' | 'front' | 'side'): void { this.cam.setCameraPreset(preset); }

  /** Stop a running camera animation, leaving the camera where it is. */
  cancelCameraAnimation(): void { this.cam.cancelCameraAnimation(); }

  /**
   * Animate the camera to a new 3D orientation, easing in and out over `durationMs`.
   */
  setCameraWithTransition(rotationX: number, rotationOrbit: number, durationMs = 450): void {
    this.cam.setCameraWithTransition(rotationX, rotationOrbit, durationMs);
  }

  /**
   * Adjust the 3D orbit angle and tilt directly (used by the gizmo drag).
   */
  adjustOrbit3D(rotationOrbit: number, rotationX: number): void {
    this.cam.adjustOrbit3D(rotationOrbit, rotationX);
  }

  /**
   * Return the current 3D camera orientation, or null when not in 3D mode.
   */
  getViewState3D(): { rotationX: number; rotationOrbit: number; target: [number, number, number] } | null {
    return this.cam.getViewState3D();
  }

  /**
   * Apply navigation preset and option settings to the deck.gl controller.
   */
  setNavSettings(settings: NavigationSettings, dims: 2 | 3, getTool?: () => 'pan' | 'lasso' | 'annotate'): void {
    this.cam.setNavSettings(settings, dims, getTool);
  }

  // ---- Grid mode -----------------------------------------------

  /**
   * Enable or disable grid mode (small multiples).
   */
  setGrid(enabled: boolean, layout: GridLayout, panelColors: (Uint8Array | null)[]): void {
    this.version++;
    this.cam.setGrid(enabled, layout, panelColors);
  }

  /** Return grid mode enabled state (for PNG export and harness inspection). */
  get isGridEnabled(): boolean { return this.cam.gridEnabled; }

  /** Return current grid layout. */
  get gridLayoutValue(): GridLayout { return this.cam.gridLayout; }

  /** Return per-panel colors (for harness inspection). */
  get gridColors(): (Uint8Array | null)[] { return this.cam.gridPanelColors; }

  /** Destroy the NavController (called when the renderer is torn down). */
  destroyNavController(): void { this.cam.destroyNavController(); }

  // ---- Main render --------------------------------------------------------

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
    const density = mode === 'density' && this.cam.dims === 2; // density not supported in 3D
    const is3D = this.cam.dims === 3;
    const searchActive = this.searchFilters.some((sf) => sf !== null);
    // Depth fade extension appended when enabled (strength > 0) in 3D.
    const baseExts =
      is3D && this.cam.depthFadeStrength > 0
        ? [this.dataFilter, this.cam.depthFade]
        : [this.dataFilter];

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
      gridEnabled: this.cam.gridEnabled,
      gridPanelColors: this.cam.gridPanelColors,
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
      cameraRotationOrbit: (this.cam.viewState as OrbitViewState).rotationOrbit ?? 0,
      cameraRotationX: (this.cam.viewState as OrbitViewState).rotationX ?? 20,
      showPoints: this.style.showPoints !== false,
      glowEnabled,
      glowStyle: this.style.glowStyle ?? 'sprites',
      glowStrength: this.style.glowStrength ?? 0.4,
      glowRadius: this.style.glowRadius ?? 40,
      glowData: this._glowCache,
      depthFadeStrength: this.cam.depthFadeStrength,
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
        for (const l of buildGlowLayer(state, desc.opacity)) layers.push(l);
      } else if (desc.id === 'shadows') {
        const cw = this.container.clientWidth || 800;
        const ch = this.container.clientHeight || 600;
        for (const l of buildShadowLayer(state, desc.opacity, cw, ch)) layers.push(l);
      } else {
        const factory = this.overlayFactories.get(desc.id);
        if (factory) layers.push(factory(desc.opacity));
      }
    }

    // --- neighbor highlight rings (before hover/pin rings) ---
    for (const l of buildNeighborRingLayers(state)) layers.push(l);
    // --- hover / pin ring (system layer, always last) ---
    for (const l of buildHoverRingLayers(state)) layers.push(l);

    this.deck.setProps({ layers: layers as any });
  }

  // ---- Spatial helpers (public) -------------------------------------------

  /**
   * Convert canvas-absolute pixel coordinates to panel-local coordinates.
   * Uses actual deck.gl viewport bounds (not recomputed from clientWidth/Height —
   * the container may resize after views were built, making recomputed rects stale).
   */
  panelLocalXY(x: number, y: number): [number, number] {
    if (!this.cam.gridEnabled) return [x, y];
    for (const vp of (this.deckEx.getViewports?.() ?? [])) {
      const ox = (vp.x ?? 0) as number, oy = (vp.y ?? 0) as number;
      const vw = (vp.width ?? 0) as number, vh = (vp.height ?? 0) as number;
      if (x >= ox && x < ox + vw && y >= oy && y < oy + vh) return [x - ox, y - oy];
    }
    return [x, y];
  }

  /** Screen positions of 3D points (panel-local px); `depthOut[i]` gets normalized device z. */
  projectAll3D(xyz: Float32Array, n: number, depthOut?: Float32Array): Float32Array | null {
    const vp = this.cam.viewport();
    if (!vp) return null;
    const out = new Float32Array(n * 2);
    // Project through the view-projection matrix to normalized device coordinates, then
    // scale to this viewport's own pixels: panel-local in grid mode, the same space the hover
    // lookup uses. (The pixel-projection matrix does not match a grid panel's viewport.)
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

  // ---- Private helpers ----------------------------------------------------

  /** Find the world position of a point by its index in the latest point set. */
  private findPointPosition(idx: number): number[] | null {
    for (let si = this.sets.length - 1; si >= 0; si--) {
      const s = this.sets[si];
      const nd = s.positionStride ?? 2;
      if (idx < s.length) {
        return Array.from(s.positions.subarray(nd * idx, nd * idx + nd));
      }
    }
    return null;
  }

  /**
   * Flush any pending layer updates and re-render, then synchronise the GPU so
   * that the WebGL drawing buffer is fully populated before pixel readback.
   */
  private _flushForExport(): void {
    const lm = this.deckEx.layerManager;
    if (lm?.needsUpdate?.()) lm.updateLayers();
    this.deck.redraw('export');
    // Block until GPU work is done so drawImage() reads the finished frame.
    const gl = this.deckEx.device?.gl;
    gl?.finish();
  }

  /**
   * Render the blur glow onto the secondary canvas (called from onAfterRender).
   * No-op when blur glow is not enabled.
   */
  private _renderBlurGlow(): void {
    const enabled = this.style.glow && this.style.glowStyle === 'blur';
    if (!enabled) {
      this._glowBlur?.clear();
      return;
    }

    if (!this._glowBlur) {
      try {
        this._glowBlur = new GlowBlurRenderer(this.container);
      } catch {
        return;
      }
    }

    if (!this._glowCache) return;

    // Build u_mvp = viewProjectionMatrix (= projMatrix * viewMatrix).
    const vp = this._lastRenderedViewport ?? this.cam.viewport();
    if (!vp) return;
    const rawMvp: ArrayLike<number> | undefined = (vp as any).viewProjectionMatrix;
    if (!rawMvp || rawMvp.length < 16) return;
    const mvp = rawMvp instanceof Float32Array ? rawMvp : new Float32Array(rawMvp);

    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;
    const dpr = window.devicePixelRatio || 1;
    const strength = this.style.glowStrength ?? 0.4;
    const radius = this.style.glowRadius ?? 40;

    let clips: BlurClipRect[] | null = null;
    if (this.cam.gridEnabled) {
      const rects = gridViewRects(this.cam.gridLayout, w, h, GRID_TOP_BAND_PX);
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
   * Project the 3D floor/wall grid segments onto the Canvas2D overlay and draw them.
   * Called from onAfterRender so the viewport used for projection is always current.
   */
  private _renderGridCanvas(): void {
    const show = this.cam.dims === 3 && this.dataBoxShowGrid && (this._gridSegs?.length ?? 0) > 0;
    const opacity = this.overlayDescs.find((d) => d.id === 'data-box')?.opacity ?? 1;
    const allViewports = (this.deck as unknown as { getViewports?: () => any[] }).getViewports?.() ?? [];
    this.gridCanvas.render(
      show,
      this._gridSegs,
      this.container,
      this._lastRenderedViewport ?? this.cam.viewport(),
      allViewports,
      this.cam.viewState as OrbitViewState,
      this._lastRenderedViewport,
      opacity,
    );
  }

  // ---- PNG export ---------------------------------------------------------

  toDataURL(background: string): string {
    this._flushForExport();
    const canvas = (this.deckEx.getCanvas?.() ?? this.container.querySelector('canvas'))!;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const g = out.getContext('2d')!;
    g.fillStyle = background;
    g.fillRect(0, 0, out.width, out.height);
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
    if (this._glowBlur?.blurCanvas && this.style.glow && this.style.glowStyle === 'blur') {
      g.drawImage(this._glowBlur.blurCanvas, 0, 0);
    }
    g.drawImage(canvas, 0, 0);

    // Build annotation screen positions for compositing.
    const dpr = window.devicePixelRatio || 1;
    const annotationsWithPos = [...overlay.annotations.values()].flatMap((ann) => {
      const pt = this.projectWorld(ann.worldX, ann.worldY);
      if (!pt) return [];
      const boxPt = this.projectWorld(ann.worldX + ann.offsetX, ann.worldY + ann.offsetY) ?? pt;
      return [{ ann, screenX: pt[0], screenY: pt[1], boxX: boxPt[0], boxY: boxPt[1] }];
    });

    const gizmoVS = this.cam.dims === 3 && this.dataBoxShowGizmo ? this.getViewState3D() : null;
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

  // ---- Misc public --------------------------------------------------------

  /**
   * CPU-side count of points that would pass the current filter.
   */
  get filterPassCount(): number {
    let total = 0;
    for (let si = 0; si < this.sets.length; si++) {
      const filter = this.filters[si] ?? null;
      if (!filter || (filter.hidden.size === 0 && !filter.precomputed)) {
        total += this.sets[si]?.length ?? 0;
      } else if (filter.passCount !== undefined) {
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

  destroy(): void {
    this.cam.destroy();
    // Clean up blur glow renderer.
    this._glowBlur?.destroy();
    this._glowBlur = null;
    this._liveComposite = null;
    this._liveCompositeCtx = null;
    // Remove grid canvas overlay if present.
    this.gridCanvas.destroy();
    this.deck.finalize();
  }
}
