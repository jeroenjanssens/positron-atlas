/**
 * Atlas: the top-level reactive state container and public API.
 *
 * This file holds all $state declarations and thin method delegates.
 * Business logic lives in the atlas/* sub-modules.
 */

import type {
  AnnotationData,
  AnimateOptions,
  CategoricalColorMeta,
  ColorMeta,
  ExactEngine,
  LabelOptions,
  NavigationSettings,
  SelectionComparison,
  PanelState,
  PrepareOptions,
  PrepareResult,
  Settings,
  TitleOptions,
  ToWebview,
  TooltipOptions,
  TracksOptions,
  TracksResult,
  UmapParams,
  DescribeResult,
  JobStatus,
  VideoExportOptions,
} from '../shared/protocol';
import { DEFAULT_ANIMATE_SPEED, DEFAULT_WINDOW_SIZE } from './atlas/animate';
import {
  requestTimeValues as requestTimeValuesImpl,
  onTimeValues as onTimeValuesImpl,
  setAnimateWindow as setAnimateWindowImpl,
  togglePlay as togglePlayImpl,
  startAnimation as startAnimationImpl,
  stopAnimation as stopAnimationImpl,
  exportVideo as exportVideoImpl,
} from './atlas/animateOps';
import {
  requestTracks as requestTracksImpl,
  onTracks as onTracksImpl,
  setTracksOptions as setTracksOptionsImpl,
  saveLayoutForComparison as saveLayoutForComparisonImpl,
  setShowVectors as setShowVectorsImpl,
} from './atlas/tracksOps';
import { vscode, isVsCodeWebview, float32ToBytes } from './vscode';
import { initFonts } from './fonts';
import { ScatterRenderer } from './render/renderer';
import { HitIndex } from './render/hitIndex';
import { ClusterFinder } from './labels/clusterWorker';
import { KMeans3DWorker } from './workers/KMeans3DWorker';
import { detectImageColumns, guessImageWidth, type ImageColumns, formatCount } from './logic';
import { DEFAULT_UMAP } from './defaults';
import { DEFAULT_LABELS } from './atlas/labels-defaults';
import { LruCache, type CachedRow } from './hover/cache';
import { TextsStore } from './hover/texts';

// Sub-module imports
import { detectCoordsColumns } from './atlas/coords';
import { onInit as onInitImpl } from './atlas/init';
import {
  runPrepare as runPrepareImpl,
  onPrepared as onPreparedImpl,
  onStatus as onStatusImpl,
} from './atlas/prepare.svelte';
import {
  startUmap as startUmapImpl,
  umapChanged as umapChangedImpl,
  stopUmap as stopUmapImpl,
  pauseUmap as pauseUmapImpl,
  resumeUmap as resumeUmapImpl,
  stepUmap as stepUmapImpl,
  stopWorker as stopWorkerImpl,
  createWorker as createWorkerImpl,
} from './atlas/umap.svelte';
import {
  project as projectImpl,
  runExact as runExactImpl,
  onProjected as onProjectedImpl,
  cancelKernel as cancelKernelImpl,
  onXYChunk as onXYChunkImpl,
  runKernelAnchors as runKernelAnchorsImpl,
  onAnchorXY as onAnchorXYImpl,
} from './atlas/projection.svelte';
import {
  setColorColumn as setColorColumnImpl,
  requestColors as requestColorsImpl,
  onColors as onColorsImpl,
  recolor as recolorImpl,
  categoryColor as categoryColorImpl,
  updateMapColors as updateMapColorsImpl,
  toggleCategory as toggleCategoryImpl,
  setColorByCluster as setColorByClusterImpl,
  recolorByClusters as recolorByClustersImpl,
  setSizeColumn as setSizeColumnImpl,
  requestSizes as requestSizesImpl,
  onSizes as onSizesImpl,
  setHistColumn as setHistColumnImpl,
  requestHistogram as requestHistogramImpl,
  onHistogram as onHistogramImpl,
  onHistValues as onHistValuesImpl,
  setHistRange as setHistRangeImpl,
} from './atlas/colors';
import {
  setLabelSource as setLabelSourceImpl,
  setLabelColumn as setLabelColumnImpl,
  setLabelOptions as setLabelOptionsImpl,
  requestLabelCodes as requestLabelCodesImpl,
  onLabelCodes as onLabelCodesImpl,
  scheduleLabels as scheduleLabelsImpl,
  updateLabels as updateLabelsImpl,
  setDragOffset as setDragOffsetImpl,
  freezeAroundLayout as freezeAroundLayoutImpl,
  thawAroundLayout as thawAroundLayoutImpl,
} from './atlas/labels';
import {
  refreshClusters as refreshClustersImpl,
  nameClusters as nameClustersImpl,
  onGroupNames as onGroupNamesImpl,
} from './atlas/clusters';
import {
  onPointer as onPointerImpl,
  onRows as onRowsImpl,
  onTexts as onTextsImpl,
  onImageUri as onImageUriImpl,
  onClick as onClickImpl,
  closePinnedCard as closePinnedCardImpl,
  openPinnedLink as openPinnedLinkImpl,
} from './atlas/hover';
import {
  applyLasso as applyLassoImpl,
  setSelection as setSelectionImpl,
  clearSelection as clearSelectionImpl,
  invertSelection as invertSelectionImpl,
  compareSelection as compareSelectionImpl,
  selectionToFrame as selectionToFrameImpl,
} from './atlas/selection';
import {
  tagSelection as tagSelectionImpl,
  clustersToFrame as clustersToFrameImpl,
  onLabelsWritten as onLabelsWrittenImpl,
} from './atlas/tags';
import {
  addAnnotation as addAnnotationImpl,
  addAnnotationFromCard as addAnnotationFromCardImpl,
  removeAnnotation as removeAnnotationImpl,
  clearAnnotations as clearAnnotationsImpl,
  updateAnnotationOffset as updateAnnotationOffsetImpl,
  updateAnnotationText as updateAnnotationTextImpl,
  updateAnnotationStyle as updateAnnotationStyleImpl,
  updateAnnotationClamp as updateAnnotationClampImpl,
  exportAnnotationsJson as exportAnnotationsJsonImpl,
  importAnnotationsJson as importAnnotationsJsonImpl,
  handleAnnotateClick as handleAnnotateClickImpl,
  DEFAULT_TITLE,
} from './atlas/annotations';
import {
  setView as setViewImpl,
  render as renderImpl,
  fitView as fitViewImpl,
  legendWidth as legendWidthImpl,
  plotBackground as plotBackgroundImpl,
} from './atlas/render';
import {
  addCoordinates as addCoordinatesImpl,
  savePng as savePngImpl,
  copyPython as copyPythonImpl,
  copyPolarsUmap as copyPolarsUmapImpl,
  copyDataMapPlot as copyDataMapPlotImpl,
  exportDataMapPlot as exportDataMapPlotImpl,
  reload as reloadImpl,
  persist as persistImpl,
  setSession as setSessionImpl,
  showError as showErrorImpl,
  flash as flashImpl,
} from './atlas/actions.svelte';
import {
  exportHtml as exportHtmlImpl,
  assembleHtmlExport,
  estimateExportBytes as estimateExportBytesImpl,
  type HtmlExportOptions,
} from './atlas/exportHtml';
import {
  runSearch as runSearchImpl,
  clearSearch as clearSearchImpl,
  zoomToSearchMatches as zoomToSearchMatchesImpl,
  onSearchResults as onSearchResultsImpl,
  onSearchEmpty as onSearchEmptyImpl,
  searchColumn as searchColumnImpl,
} from './atlas/search';
import { probeWebGpu } from './atlas/utils';
import { CommandStack } from './atlas/history';
import type { HistoryEntry } from './atlas/history';
import {
  recordHistory as recordHistoryImpl,
  undo as undoImpl,
  redo as redoImpl,
  clearHistory as clearHistoryImpl,
  moveLabel as moveLabelImpl,
  resetLabel as resetLabelImpl,
  resetAllLabels as resetAllLabelsImpl,
  changeHiddenCategories as changeHiddenCategoriesImpl,
  setTitleOverlay as setTitleOverlayImpl,
} from './atlas/undo';
import type { SelectMode } from './select/lasso';
import {
  startAutoRotate as startAutoRotateImpl,
  stopAutoRotate as stopAutoRotateImpl,
  on3DViewChange as on3DViewChangeImpl,
  setCameraPreset as setCameraPresetImpl,
  rebuild3DHitIndex as rebuild3DHitIndexImpl,
  type CameraPreset,
} from './atlas/view3d';
import {
  createInitialLayers,
  updateLayer as updateLayerImpl,
  reorderLayer as reorderLayerImpl,
  removeLayer as removeLayerImpl,
  deckLayerDescriptors,
  type LayerState,
} from './atlas/layers';
import {
  onOverlayPrepared as onOverlayPreparedImpl,
  onOverlayXYChunk as onOverlayXYChunkImpl,
  onOverlayRemoved as onOverlayRemovedImpl,
  onOverlayRows as onOverlayRowsImpl,
} from './atlas/overlay';
import {
  setSymbolColumn as setSymbolColumnImpl,
  onSymbolCodes as onSymbolCodesImpl,
  reapplySymbols as reapplySymbolsImpl,
} from './atlas/symbolsColumn';
import {
  runSearchOverlay as runSearchOverlayImpl,
  onSearchOverlayResults as onSearchOverlayResultsImpl,
  onSearchOverlayEmpty as onSearchOverlayEmptyImpl,
  clearSearchOverlay as clearSearchOverlayImpl,
  requestHistOverlay as requestHistOverlayImpl,
  onHistValuesOverlay as onHistValuesOverlayImpl,
} from './atlas/searchOverlay';
import { InputDispatcher } from './input/dispatcher';
import type { ActionId } from './input/bindings';
import {
  createGridState,
  setGridLayout as setGridLayoutImpl,
  requestGridColors as requestGridColorsImpl,
  onGridColors as onGridColorsImpl,
  buildPanelColors as buildPanelColorsImpl,
  type GridState,
  type GridLayout,
  type GridColorCache,
} from './atlas/grid';
import { enqueueApiCommand as enqueueApiCommandImpl } from './atlas/api';
import { createBrushState, adjustBrushSize as adjustBrushSizeImpl, type BrushState } from './atlas/brush';
import {
  applyBrushStroke as applyBrushStrokeImpl,
  commitBrush as commitBrushImpl,
  cancelBrush as cancelBrushImpl,
  fillBrushAtPoint as fillBrushAtPointImpl,
} from './atlas/brushOps';
import type { Shape } from './atlas/shapes';
import {
  addShape as addShapeImpl,
  removeShape as removeShapeImpl,
  updateShape as updateShapeImpl,
  commitShapeEdit as commitShapeEditImpl,
  tagPointsInShape as tagPointsInShapeImpl,
  exportShapes as exportShapesImpl,
  importShapes as importShapesImpl,
  bringToFront as bringToFrontImpl,
  sendToBack as sendToBackImpl,
} from './atlas/shapeOps';

// Re-export types and constants for backward compatibility with components
export type { ViewOptions, Phase, SidebarTab, UiState } from './atlas/types';
export { MAX_LABELS } from './atlas/types';
export type { LayerState } from './atlas/layers';
export { DEFAULT_LABELS };
export { DEFAULT_UMAP };
export { contrastText, labelTextColor, themeBackground, dominantNames } from './atlas/utils';

type ViewOptions = import('./atlas/types').ViewOptions;
type Phase = import('./atlas/types').Phase;
type SidebarTab = import('./atlas/types').SidebarTab;
type UiState = import('./atlas/types').UiState;

/** Auto-place all rows after UMAP when the estimate is below this many seconds. */
const AUTO_PROJECT_SECONDS = 20;

export class Atlas {
  // ---- reactive UI state -------------------------------------------------------
  phase = $state<Phase>('loading');
  variable = $state('');
  describe = $state.raw<DescribeResult | null>(null);
  settings = $state.raw<Settings | null>(null);
  prepare = $state<PrepareOptions>({
    features: [],
    samplePct: 100,
    standardize: true,
    pca: false,
    pcaDims: 50,
    nanPolicy: 'drop',
    seed: 42,
    maxAnchors: 100_000,
    anchorBudget: 10_000_000,
  });
  applied = $state.raw<PrepareOptions | null>(null);
  umap = $state<UmapParams>({ ...DEFAULT_UMAP });
  view = $state<ViewOptions>({
    pointSize: 3,
    opacity: 0.8,
    mode: 'points',
    colormap: 'viridis',
    background: '',
    images: false,
    imageWidth: 0,
    imageInvert: false,
    palette: 'map',
    hiddenPoints: 'hide',
    hiddenColor: '',
    hiddenOpacity: 0.15,
  });
  ui = $state<UiState>({ tab: 'map', closed: [] });
  labels = $state<LabelOptions>({ ...DEFAULT_LABELS });
  clusterCount = $state(0);
  clusterNames = $state.raw<string[]>([]);
  clustering = $state(false);
  labelMeta = $state.raw<CategoricalColorMeta | null>(null);
  labelCount = $state(0);
  tool = $state<'pan' | 'lasso' | 'annotate'>('pan');
  /**
   * Active sub-tool within the Annotate tool (item 7+8, B4).
   * null = default annotation mode (callouts); 'brush' = brush tagging; 'shapes' = shape drawing.
   */
  annotateTool = $state<'brush' | 'shapes' | null>(null);
  /** Brush tool settings (item 7, B4). */
  brush = $state<BrushState>(createBrushState());
  /** Pending brush codes per kept row (u16; 65535 = no pending tag).  Null = brush not started. */
  pendingBrushCodes = $state.raw<Uint16Array | null>(null);
  /** Shape draw type (item 8, B4): which shape the next drag will create. */
  shapeDrawType = $state<import('./atlas/shapes').ShapeType>('rect');
  /** ID of the currently selected shape (kept in sync by ShapeLayer). Used by dispatcher for order commands. */
  shapesSelectedId = $state<string | null>(null);
  /** Shapes on the map (item 8, B4).  Persisted in panel state. */
  shapes = $state.raw<Shape[]>([]);
  selection = $state.raw<Uint8Array | null>(null);
  selectedCount = $state(0);
  selectionOnAnchors = $state(false);
  comparison = $state.raw<SelectionComparison | null>(null);
  dataVariable = $state('');
  comparing = $state(false);
  colorColumn = $state<number | null>(null);
  forceCategorical = $state(false);
  colorMeta = $state.raw<ColorMeta | null>(null);
  /** Time from Python's comm.send to the webview for the last Python API command (ms). */
  apiLatencyMs = 0;
  mapColors = $state.raw<string[] | null>(null);
  colorRange = $state<[number, number] | null>(null);
  /** True when coloring by automatic cluster codes (A6). */
  colorByCluster = $state(false);
  /**
   * The k-length colour palette computed by recolorByClusters (A6).
   * Single source of truth for cluster colours used by legend, labels, and outlines.
   */
  clusterPalette = $state.raw<string[] | null>(null);
  /**
   * Incremented each time render() calls renderer.setPointSets so that the ExploreTab's
   * `renderVisibleCount` expression re-evaluates (the renderer's internal state is not
   * reactive; this tick gives Svelte a reactive dependency to track).
   */
  _renderTick = $state(0);
  /** Column index for size-by-column (A10), or null for uniform size. */
  sizeColumn = $state<number | null>(null);
  /** Per-kept-row float32 sizes (A10), scaled to pixel radii. Null = uniform. */
  sizeValues = $state.raw<Float32Array | null>(null);
  /** Active histogram column + brush range (A13). */
  histFilter = $state.raw<{ column: number; range: [number, number] } | null>(null);
  /** Pre-computed histogram bins for the histFilter column (A13). */
  histData = $state.raw<import('../shared/protocol').HistogramData | null>(null);
  // ---- C2: Animate ----------------------------------------------------------------
  animate = $state<AnimateOptions>({
    column: null,
    windowPos: 0,
    windowSize: DEFAULT_WINDOW_SIZE,
    speed: DEFAULT_ANIMATE_SPEED,
    loop: true,
  });
  animatePlaying = $state(false);
  animateValues: Float32Array | null = $state.raw(null);
  animateMin = $state(0);
  animateMax = $state(1);
  animateFilter: Float32Array | null = $state.raw(null);
  videoRecording = $state(false);
  // ---- C2: Tracks + Vectors -------------------------------------------------------
  tracks = $state<TracksOptions>({ idColumn: null, timeColumn: null, colorBy: 'id', fadingTail: false });
  trackData: TracksResult | null = $state.raw(null);
  showVectors = $state(false);
  savedXY: Float32Array | null = $state.raw(null);
  prepared = $state.raw<PrepareResult | null>(null);
  kernelStatus = $state.raw<{ task: string; stage: string; progress: number; message: string } | null>(null);
  umapProgress = $state.raw<{ stage: string; progress: number; epoch: number; total: number } | null>(null);
  projection = $state<'none' | 'stale' | 'running' | 'done'>('none');
  projectProgress = $state(0);
  estimate = $state.raw<{ seconds: number; rows: number } | null>(null);
  error = $state.raw<{ message: string; detail?: string; fatal?: boolean } | null>(null);
  /** Capability set from the kernel helper (R3). null = not yet received. */
  capabilities = $state.raw<{ functions: string[] } | null>(null);
  /** Language of the kernel session (R3): 'python' | 'r'. Set on init. */
  _languageId = $state('python');
  tooltip = $state.raw<{
    x: number;
    y: number;
    row: number;
    values: [string, string][];
    image?: (number | null)[];
    title?: string;
    linkValue?: string;
    imageUri?: string;
    /** Layer the hovered point belongs to (A2). 'base' for the main map; B3 extends this. */
    layerId?: string;
  } | null>(null);
  timings = $state.raw<Record<string, number>>({});
  toast = $state<string | null>(null);
  /** Whether the HTML export dialog is open. */
  htmlExportOpen = $state(false);
  useGpu = $state(false);
  paused = $state(false);
  placementBackend = $state<'rust' | 'numpy' | null>(null);
  gpuAvailable = $state(false);
  computeMode = $state<'browser' | ExactEngine | 'kernel-anchors'>('browser');
  layoutEngine = $state<string>('');
  /** Output dimensionality of the UMAP layout: 2 (default, full features) or 3 (T2). */
  dims = $state<2 | 3>(2);
  /** Layout mode: 'umap' uses the browser/kernel UMAP; 'columns' reads precomputed coords. */
  layoutMode = $state<'umap' | 'columns'>('umap');
  /** True when 3D auto-rotate is active (T3). */
  autoRotate = $state(false);

  // ---- C1: Grid mode (item 4) ------------------------------------------------
  /** Grid configuration (small multiples). Persisted in panel state. */
  grid = $state<GridState>(createGridState('2x2'));
  /**
   * Per-column RGBA color cache for grid panels.
   * Non-reactive; keyed by column index; populated as `colors` responses arrive.
   */
  gridColorCache: GridColorCache = new Map();

  // ---- A2: layer model ---------------------------------------------------------
  /** Point-layer list: base layer (and future overlay-frame layers).  Persisted. */
  layers = $state<LayerState[]>(createInitialLayers());
  /** True when running inside VS Code / Positron (acquireVsCodeApi was available). */
  readonly isPositron = isVsCodeWebview;

  // ---- fullscreen state -----------------------------------------------------------
  /** True when the panel/document is in full-screen mode (toggled via view.toggleFullScreen). */
  fullscreen = $state(false);

  // ---- navigation / input state (item 1, item 14) --------------------------------
  /** Current 2D map rotation angle in degrees (0 = north-up). Kept in sync with renderer. */
  rotation2D = $state(0);
  /** Active navigation settings received from the host (item 1). */
  navSettings = $state<NavigationSettings>({
    preset: 'dataMap',
    scrollGesture: 'zoom',
    zoomToCursor: true,
    invertZoom: false,
    emulateMiddleButton: false,
  });
  /** Whether the controls cheat sheet is visible (item 2). */
  cheatSheetVisible = $state(false);
  /** Platform string from the host (item 2): 'darwin' | 'win32' | 'linux'. */
  platform = $state<string>('linux');
  /** User-overridden keybindings from the host's keybindings.json (item 2). Null = not yet received. */
  userKeybindings = $state<Array<{ command: string; key: string; mac?: string }> | null>(null);
  /** Whether to show the first-run "Press ? for controls" hint (item 2). */
  showHint = $state(false);

  // ---- overlay / annotation state (A1, A4) ------------------------------------
  titleOverlay = $state<TitleOptions>({ ...DEFAULT_TITLE });
  annotations = $state.raw<Map<string, AnnotationData>>(new Map());
  /** Column index used as the annotation ID key; null = row index. */
  annotateIdColumn = $state<number | null>(null);

  // ---- A11: around-the-map labels ---------------------------------------------
  /** World-space group data for the AroundLabelsOverlay; null when labelStyle is 'over'. */
  aroundLabelGroups = $state.raw<import('./labels/around').AroundLabelGroup[] | null>(null);
  /**
   * B5/Q14: When true, the AroundLabelsOverlay should call atlas.freezeAroundLayout(positions)
   * on its next tick with the current screen positions, then reset this flag.
   */
  _pendingFreezeAroundLayout = false;

  // ---- A12: glow overlay -------------------------------------------------------
  /**
   * Incremented each time the glow overlay should redraw (view change, settings change,
   * or new point data).  The GlowOverlay component watches this value.
   */
  glowVersion = $state(0);

  // ---- hover / legend reactive state (H2–H8, L1) --------------------------------
  /** Pinned hover card: set by onClick, cleared by closePinnedCard (H7). */
  pinnedCard = $state.raw<{
    x: number;
    y: number;
    row: number;
    values: [string, string][];
    image?: (number | null)[];
    title?: string;
    linkValue?: string;
    imageUri?: string;
    preparedIdx: number;
    /** Layer the pinned point belongs to (A2). 'base' for the main map; B3 extends this. */
    layerId?: string;
  } | null>(null);
  /** Column/field settings for the hover tooltip (H6). */
  tooltipOpts = $state<TooltipOptions>({
    titleColumn: undefined,
    fieldMode: 'all',
    fieldColumns: [],
    linkColumn: undefined,
    imageUrlColumn: undefined,
  });
  /** Hidden category indices per color column (L1). Map<colorColumn, Set<categoryIndex>>. */
  hiddenCategories = $state.raw<Map<number, Set<number>>>(new Map());
  /** Whether to load images from URLs: 'always', 'never', or 'ask' (H8). */
  loadImagesFromUrls = $state<'always' | 'never' | 'ask'>('ask');

  // ---- search state (A7) -------------------------------------------------------
  /** Current search query string (empty = no search). */
  searchQuery = $state('');
  /** Number of matching rows for the current search. */
  searchMatchCount = $state(0);
  /** True while waiting for the kernel search response. */
  searchPending = $state(false);

  // ---- undo / redo (plan item 6, wave A3) ----------------------------------------
  /**
   * Session-only command stack.  Not persisted: a reload clears history.
   * Plain (non-reactive) field; undoLabel/redoLabel are the reactive signals.
   */
  readonly history = new CommandStack();
  /** Non-empty label = can undo; shown in toolbar tooltip. */
  undoLabel = $state('');
  /** Non-empty label = can redo; shown in toolbar tooltip. */
  redoLabel = $state('');

  // ---- B3/Item 9: symbol by column -----------------------------------------------
  /** Column index used for per-point symbol codes (null = circle-only fast path). */
  symbolColumn = $state<number | null>(null);
  /** Per-kept-row u16 symbol codes (nKept length). Null until loaded. */
  symbolValues = $state.raw<Uint16Array | null>(null);
  /** Category labels for symbolValues codes (index = code, value = label string). */
  symbolCategories = $state.raw<string[]>([]);
  /** Anchor-only subset of symbolValues (mirrors colorsAnchors). Non-reactive. */
  symbolValuesAnchors: Uint16Array | null = null;

  // ---- B3/Item 3: overlay describe + search/filter targeting -------------------
  /** Column metadata per overlay layer (from describeOverlay). Non-reactive. */
  overlayDescribes = new Map<string, import('../shared/protocol').ColumnInfo[]>();
  /** Id of the overlay layer currently targeted by the search box (null = base). */
  searchLayerId = $state<string | null>(null);
  /** Per-overlay search result masks (Uint8Array over position indices). Non-reactive. */
  overlaySearchMasks = new Map<string, Uint8Array>();
  /** Id of the overlay layer whose histogram filter is active (null = base). */
  histFilterLayerId = $state<string | null>(null);
  /** Cached float32 column values per overlay layer for histogram filtering. Non-reactive. */
  histValuesOverlayData = new Map<string, { column: number; values: Float32Array }>();

  // ---- B3: overlay layer data -------------------------------------------------
  /** XY positions per overlay layer (Float32Array of n*dims values). Non-reactive. */
  overlayXY = new Map<string, Float32Array>();
  /** RGBA colors per overlay layer (Uint8Array of n*4 values). Non-reactive. */
  overlayColors = new Map<string, Uint8Array>();
  /** Total row count per overlay layer (after NaN-drop). Non-reactive. */
  overlayNKept = new Map<string, number>();
  /** Number of rows filled so far per overlay layer. Non-reactive. */
  overlayFilled = new Map<string, number>();
  /** Spatial hit indices for overlay layers (built after XY is complete). Non-reactive. */
  overlayHits = new Map<string, HitIndex>();
  /** Sequence counter for overlay row fetching (B3 hover). Non-reactive. */
  overlayHoverSeq = 0;
  /** Cached row values for overlay points, keyed by layerId+':'+posIdx. Non-reactive. */
  overlayRowCache = new Map<string, [string, string][]>();
  /**
   * B3: Per-overlay lasso selection bitmask (packed bits over overlay position indices).
   * Populated by applyLasso when the lasso intersects overlay points.
   */
  overlaySelection = new Map<string, Uint8Array>();

  // ---- non-reactive data -------------------------------------------------------
  // Not marked private so atlas/* sub-modules can access them.
  // Treat as internal: do not use directly outside this module tree.
  renderer: ScatterRenderer | null = null;
  worker: Worker | null = null;
  runId = 0;
  appliedUmap: UmapParams | null = null;
  exactEngine: ExactEngine = 'umap-learn';
  anchors: Float32Array | null = null;
  anchorPos: Uint32Array | null = null;
  anchorXY: Float32Array | null = null;
  allXY: Float32Array | null = null;
  placedRows = 0;
  colorValues: Float32Array | Uint16Array | null = null;
  colorsAll: Uint8Array | null = null;
  /** Raw float32 values for the histogram filter column (A13). */
  histRawValues: Float32Array | null = null;
  histRawColumn: number | null = null;
  colorsAnchors: Uint8Array | null = null;
  labelCodes: Uint16Array | null = null;
  labelCodesAnchors: Uint16Array | null = null;
  labelTimer: ReturnType<typeof setTimeout> | undefined;
  /** Fine (secondary) label codes for A8 column multi-level. */
  fineLabelCodes: Uint16Array | null = null;
  fineLabelCodesAnchors: Uint16Array | null = null;
  fineLabelMeta: import('../shared/protocol').CategoricalColorMeta | null = null;
  cluster: {
    codes: Uint16Array;
    codesAnchors: Uint16Array;
    k: number;
    counts: number[];
    outlines: [number, number][][][];
  } | null = null;
  /** Fine (second level) cluster result for A8 multi-level cluster labels. */
  clusterFine: {
    codes: Uint16Array;
    codesAnchors: Uint16Array;
    k: number;
    counts: number[];
    outlines: [number, number][][][];
  } | null = null;
  clusterFineNames: string[] = [];
  clusterFinder: ClusterFinder | null = null;
  /** Worker for off-main-thread 3D k-means clustering (B2 / item 16). */
  kmeans3dWorker: KMeans3DWorker | null = null;
  clusterSeq = 0;
  nameSeq = 0;
  compareSeq = 0;
  clusterRunning = 0;
  nameSource: { column: number; codes: Uint16Array; meta: CategoricalColorMeta } | null = null;
  labelAt = 0;
  hit: { index: HitIndex; map: (i: number) => number } | null = null;
  /**
   * Screen-space XY coordinates of all points in 3D mode (n*2 flat Float32Array),
   * populated by view3d.ts when the camera stops. Null in 2D mode.
   */
  _3dScreenXY: Float32Array | null = null;
  hoverTimer: ReturnType<typeof setTimeout> | undefined;
  hoverSeq = 0;
  /** Extended: includes prepIdx for hover ring and cache lookups.
   * When overlayLayerId is set, the hovered point is in an overlay (B3). */
  pendingHover: { x: number; y: number; prepIdx?: number; overlayLayerId?: string; overlayPosIdx?: number } | null =
    null;
  autoFit = true;
  /** Overview zoom set by the last fit() call; used for zoom-dependent fine-label visibility (A8). */
  fittedZoom: number = -Infinity;
  liveRun = false;
  inbox: Promise<void> = Promise.resolve();
  gpuProbe: Promise<boolean> = probeWebGpu();

  // ---- search non-reactive state (A7) -----------------------------------------
  /** Per-prepared-row search mask (1 = match, 0 = no match).  Null = no search. */
  searchMask: Uint8Array | null = null;
  /** Cache of search masks by "column:query" key. */
  searchCache = new Map<string, Uint8Array>();

  // ---- hover non-reactive state (H2–H8) ----------------------------------------
  /** LRU cache of fetched row values, keyed by prepared-row index (H2). */
  rowCache = new LruCache<CachedRow>(1000);
  /** Sequence number of the in-flight `rows` request (0 = none). */
  hoverInflight = 0;
  /** Monotonically increasing sequence for `rows` requests. */
  hoverRowsSeq = 0;
  /** Sequence counter for annotation-image rows requests (separate from hover). */
  annRowsSeq = 0;
  /** Callbacks waiting for pixel data for a given prepared-row index (A4 image annotations). */
  annotationPixelPending = new Map<number, Array<(pixels: (number | null)[]) => void>>();
  /** Callbacks waiting for imageUri for a given prepared-row index (D5 image-URL annotations). */
  annotationImageUriPending = new Map<number, Array<(uri: string) => void>>();
  /** Callbacks waiting for row values for a given prepared-row index (D5 image-URL annotations). */
  annotationRowsPending = new Map<number, Array<(cached: import('./hover/cache').CachedRow) => void>>();
  /** Lazy UTF-8 title decoder (H3). */
  textsStore = new TextsStore();

  // ---- input dispatcher (item 1) -----------------------------------------------
  dispatcher: InputDispatcher | null = null;

  // ---- lifecycle ---------------------------------------------------------------
  attach(container: HTMLElement): void {
    // D11 + A1: initialise the font module once; bridge vscode.post → postMessage interface.
    initFonts({ postMessage: (msg: unknown) => vscode.post(msg as import('../shared/protocol').ToHost) });
    this.renderer = new ScatterRenderer(container);
    this.renderer.setStyle(this.view);
    this.renderer.onPointer((p) => this.onPointer(p));
    // Label drags and resets are undoable (A3/B5).
    // Store drag start to convert screen delta → world delta (B5: map-coordinate offsets).
    let _labelDragStart: [number, number] = [0, 0];
    let _labelDragWorldZ: number | undefined;
    this.renderer.onLabelDrag({
      onStart: (label, screenPos) => {
        _labelDragStart = screenPos;
        _labelDragWorldZ = label.worldZ; // B5: used for depth-correct 3D drag
      },
      onEnd: (label, screenDelta) => {
        // Convert screen-pixel delta to world-coordinate delta through the viewport.
        // In 3D, pass worldZ so the unproject is at the label's depth plane (B5).
        const worldDelta = this.renderer!.screenDeltaToWorld(
          _labelDragStart[0],
          _labelDragStart[1],
          screenDelta[0],
          screenDelta[1],
          _labelDragWorldZ,
        );
        moveLabelImpl(this, label.key ?? label.text, worldDelta);
      },
      onRightClick: (label) => resetLabelImpl(this, label.key ?? label.text),
    });
    // A8: re-schedule labels when zoom changes.  A12: also invalidate glow.
    this.renderer.onViewChange((_zoom) => {
      scheduleLabelsImpl(this);
      if (this.view.glow && this.dims === 2) this.glowVersion++;
      if (this.dims === 3) on3DViewChangeImpl(this);
    });
    createWorkerImpl(this);
    this.dispatcher = new InputDispatcher(this);
    window.addEventListener('message', (ev: MessageEvent<ToWebview>) => {
      this.inbox = this.inbox
        .then(() => this.handle(ev.data))
        .catch((e) => this.showError(e instanceof Error ? e.message : String(e)));
    });
    void this.gpuProbe.then((ok) => {
      this.gpuAvailable = ok;
      vscode.post({ type: 'ready' });
    });
  }

  destroy(): void {
    clearTimeout(this.labelTimer);
    this.clusterFinder?.destroy();
    this.kmeans3dWorker?.destroy();
    this.worker?.terminate();
    this.renderer?.destroy();
    this.dispatcher?.destroy();
  }

  // ---- computed properties -----------------------------------------------------
  /** Language of the kernel session: 'python' or 'r'. Set from the init message. */
  get languageId(): string {
    return this._languageId;
  }

  /** True when the session is an R session (R3 capability gating). */
  get isRSession(): boolean {
    return this._languageId === 'r';
  }

  get nKept(): number {
    return this.prepared?.nKept ?? 0;
  }

  get nAnchors(): number {
    return this.prepared?.nAnchors ?? 0;
  }

  get prepareDirty(): boolean {
    if (!this.applied) return true;
    return !_shallowEqualPrepare(this.applied, $state.snapshot(this.prepare) as PrepareOptions);
  }

  /** Pixel columns detected in the DataFrame (largest prefix+number group), if any. */
  get imageColumns(): ImageColumns | null {
    return this.describe ? detectImageColumns(this.describe.columns) : null;
  }

  /** Effective image size [width, height] for the detected pixel columns. */
  get imageShape(): [number, number] | null {
    const cols = this.imageColumns;
    if (!cols) return null;
    const n = cols.indices.length;
    const w = this.view.imageWidth > 0 ? Math.min(this.view.imageWidth, n) : guessImageWidth(n);
    return [w, Math.ceil(n / w)];
  }

  get numericColumns() {
    return (this.describe?.columns ?? []).filter((c) => c.kind === 'numeric' || c.kind === 'bool');
  }

  /** True when any categories are hidden for the current color column (L1). */
  get anyHidden(): boolean {
    if (this.colorColumn === null) return false;
    const h = this.hiddenCategories.get(this.colorColumn);
    return !!(h && h.size > 0);
  }

  /**
   * CPU-side count of points that pass the current filter (legend + histogram).
   * Returns the total anchor count when no filter is active.
   * Useful for scenario assertions without needing GPU pixel reads.
   * Reads _renderTick to create a reactive dependency so the ExploreTab UI updates (A13).
   */
  get renderVisibleCount(): number {
    void this._renderTick; // reactive dependency; incremented by render()
    return this.renderer?.filterPassCount ?? 0;
  }

  // ---- message dispatch --------------------------------------------------------
  private async handle(msg: ToWebview): Promise<void> {
    switch (msg.type) {
      case 'init':
        setSessionImpl(this, msg.sessionId, msg.languageId ?? 'python', msg.variable);
        this._languageId = msg.languageId ?? 'python';
        this.platform = msg.platform ?? 'linux';
        this.userKeybindings = msg.userKeybindings ?? null;
        this.showHint = msg.showHint ?? false;
        this.capabilities = msg.capabilities ?? null;
        this.onInit(msg.describe, msg.settings, msg.variable, msg.state);
        break;
      case 'status':
        onStatusImpl(this, msg.task, msg.status as JobStatus);
        break;
      case 'prepared':
        await onPreparedImpl(this, msg.result, msg.anchors, msg.anchorPos);
        break;
      case 'estimate':
        this.estimate = { seconds: msg.seconds, rows: msg.rows };
        if (msg.seconds <= AUTO_PROJECT_SECONDS && this.projection === 'stale' && this.phase === 'ready') {
          this.project();
        }
        break;
      case 'xyChunk':
        if (msg.layerId) {
          await onOverlayXYChunkImpl(this, msg.layerId, msg.file);
        } else {
          await onXYChunkImpl(this, msg.file);
        }
        break;
      case 'projected':
        this.placementBackend = msg.backend ?? null;
        onProjectedImpl(this, msg.seconds, !!msg.exact);
        break;
      case 'colors':
        await onColorsImpl(this, msg.column, msg.file, msg.meta);
        // C1: also cache colors for grid panels that use this column.
        if (this.grid.enabled && this.grid.panels.some((p) => p.colorColumn === msg.column)) {
          await onGridColorsImpl(this, msg.column, msg.file, msg.meta, this.gridColorCache);
          this.applyGridToRenderer();
        }
        break;
      case 'sizes':
        await onSizesImpl(this, msg.column, msg.file, msg.meta);
        break;
      case 'histValues':
        await onHistValuesImpl(this, msg.column, msg.file);
        break;
      case 'histogram':
        onHistogramImpl(this, msg.column, msg.data);
        break;
      case 'anchorXY':
        await onAnchorXYImpl(this, msg.file, msg.seconds);
        break;
      case 'labelCodes':
        await onLabelCodesImpl(this, msg.column, msg.file, msg.meta, msg.purpose ?? 'labels');
        break;
      case 'groupNames':
        onGroupNamesImpl(this, msg.seq, msg.names);
        break;
      case 'labelsWritten':
        onLabelsWrittenImpl(this, msg.variable, msg.column, msg.rows, msg.describe);
        break;
      case 'comparison':
        if (msg.seq === this.compareSeq) {
          this.comparing = false;
          this.comparison = this.selection ? msg.result : null;
        }
        break;
      case 'selectionFrame':
        this.flash(`Created ${msg.variable} with ${formatCount(msg.rows)} rows`);
        break;
      case 'row':
        if (this.pendingHover) {
          this.tooltip = { ...this.pendingHover, row: msg.row, values: msg.values, image: msg.image };
        }
        break;
      case 'rows':
        onRowsImpl(this, msg);
        break;
      case 'texts':
        onTextsImpl(this, msg);
        break;
      case 'imageUri':
        onImageUriImpl(this, msg.row, msg.uri);
        break;
      case 'imagePermission':
        this.loadImagesFromUrls = msg.granted ? 'always' : 'never';
        break;
      case 'error':
        this.error = { message: msg.message, detail: msg.detail, fatal: msg.fatal };
        this.comparing = false;
        if (msg.fatal) {
          this.phase = 'error';
        } else if (this.phase === 'preparing' || (this.phase === 'embedding' && this.computeMode !== 'browser')) {
          this.phase = this.prepared ? 'ready' : 'error';
          this.umapProgress = null;
        }
        if (this.projection === 'running') {
          this.projection = 'stale';
        }
        break;
      case 'coordsAdded':
        this.dataVariable = msg.variable;
        this.flash(`Added ${msg.columns.join(', ')} to ${msg.variable}`);
        break;
      case 'searchResults':
        await onSearchResultsImpl(this, msg);
        break;
      case 'searchEmpty':
        onSearchEmptyImpl(this, msg);
        break;
      case 'datamapplotSaved':
        this.flash(`Saved to ${msg.path}`);
        break;
      case 'exportHtmlAssembly':
        // Assemble the final HTML in the webview (packing, gzip, base64, HTML string)
        // then post exportHtmlReady back to the host.
        assembleHtmlExport(msg).catch((e: unknown) => {
          this.flash(`HTML export failed: ${e instanceof Error ? e.message : String(e)}`);
          this.htmlExportOpen = false;
        });
        break;
      case 'htmlExportSaved':
        this.htmlExportOpen = false;
        if (msg.path) this.flash(`HTML export saved to ${msg.path}`);
        break;
      // --- Navigation command forwarded from VS Code (item 1) ---
      case 'command':
        this.dispatcher?.dispatch(msg.id as ActionId);
        break;
      // --- Navigation settings changed (item 1) ---
      case 'settingsChanged':
        this.navSettings = msg.nav;
        this.applyPresetDefaults(msg.nav.preset);
        this.renderer?.setNavSettings(msg.nav, this.dims, () => this.tool);
        break;
      // --- Python API commands (C3) ---
      case 'apiCommand':
        enqueueApiCommandImpl(this, msg.commandId, msg.name, msg.args);
        break;
      // --- B3: overlay layers ---
      case 'overlayPrepared':
        onOverlayPreparedImpl(this, msg.layerId, msg.nKept, msg.variable);
        break;
      case 'overlayRemoved':
        onOverlayRemovedImpl(this, msg.layerId);
        break;
      case 'overlayRows':
        onOverlayRowsImpl(this, msg.seq, msg.layerId, msg.values);
        break;
      // --- B3/Item 9: symbol by column ---
      case 'symbolCodes':
        await onSymbolCodesImpl(this, msg.column, msg.file, msg.categories);
        break;
      // --- B3/Item 3: overlay describe + search/filter targeting ---
      case 'overlayDescribe':
        this.overlayDescribes.set(msg.layerId, msg.columns);
        break;
      case 'searchOverlayResults':
        await onSearchOverlayResultsImpl(this, msg);
        break;
      case 'searchOverlayEmpty':
        onSearchOverlayEmptyImpl(this, msg);
        break;
      case 'histValuesOverlay':
        await onHistValuesOverlayImpl(this, msg);
        break;
      // --- C2: animate, tracks ---
      case 'timeValues':
        await onTimeValuesImpl(this, msg);
        break;
      case 'tracks':
        await onTracksImpl(this, msg);
        break;
      // --- C2: video saved confirmation ---
      case 'videoSaved':
        this.flash(`Video saved to ${(msg as Extract<ToWebview, { type: 'videoSaved' }>).path}`);
        break;
    }
  }

  // ---- public API --------------------------------------------------------------

  /** @internal Accessible via a['onInit'] in harness tests. */
  onInit(d: DescribeResult, settings: Settings, variable: string, state?: PanelState): void {
    clearHistoryImpl(this);
    onInitImpl(this, d, settings, variable, state);
  }

  // ---- prepare -----------------------------------------------------------------
  runPrepare(): void {
    runPrepareImpl(this);
  }

  // ---- UMAP --------------------------------------------------------------------
  startUmap(paused = false): void {
    startUmapImpl(this, paused);
  }
  umapChanged(): void {
    umapChangedImpl(this);
  }
  /** Set the output dimensionality (2D/3D) and rebuild the layout (T2). */
  setDims(d: 2 | 3): void {
    if (this.dims === d) return;
    this.dims = d;
    this.renderer?.setDims(d);
    // Re-apply navigation settings for the new dimensionality (item 1).
    this.renderer?.setNavSettings(this.navSettings, d, () => this.tool);
    // Clear 3D-specific state when switching to 2D.
    if (d === 2) this._3dScreenXY = null;
    if (this.phase === 'ready' || this.phase === 'embedding') {
      if (this.layoutMode === 'columns') {
        // In coords mode, changing dims means changing the z column; trigger reprepare.
        this.runPrepare();
      } else {
        this.startUmap();
      }
    }
  }

  /**
   * Switch between UMAP layout and precomputed column layout.
   * Auto-detects default coord columns when switching to 'columns'.
   * Marks prepareDirty; caller should click Apply (or the UI can auto-trigger).
   */
  setLayoutMode(mode: 'umap' | 'columns'): void {
    if (this.layoutMode === mode) return;
    this.layoutMode = mode;
    if (mode === 'columns') {
      // Auto-detect coord columns if none are set yet.
      if (!this.prepare.coordsColumns) {
        const detected = this.describe ? detectCoordsColumns(this.describe.columns) : null;
        this.prepare = { ...this.prepare, coordsColumns: detected };
      }
    } else {
      // Switching back to UMAP: clear coordsColumns.
      this.prepare = { ...this.prepare, coordsColumns: null };
    }
  }
  stopUmap(): void {
    stopUmapImpl(this);
  }
  pauseUmap(): void {
    pauseUmapImpl(this);
  }
  resumeUmap(): void {
    resumeUmapImpl(this);
  }
  stepUmap(epochs: number): void {
    stepUmapImpl(this, epochs);
  }
  stopWorker(): void {
    stopWorkerImpl(this);
  }

  // ---- projection --------------------------------------------------------------
  project(): void {
    projectImpl(this);
  }
  runExact(): void {
    runExactImpl(this);
  }
  cancelKernel(): void {
    cancelKernelImpl(this);
  }
  /** Run polars-umap on anchors only in the kernel (P3). */
  runKernelAnchors(): void {
    runKernelAnchorsImpl(this);
  }

  // ---- colors ------------------------------------------------------------------
  setColorColumn(c: number | null): void {
    setColorColumnImpl(this, c);
  }
  requestColors(): void {
    requestColorsImpl(this);
  }
  recolor(): void {
    recolorImpl(this);
  }
  categoryColor(i: number): string {
    return categoryColorImpl(this, i);
  }
  updateMapColors(recolor = true): void {
    updateMapColorsImpl(this, recolor);
  }
  /** Toggle color-by-cluster mode (A6). When on, cluster codes drive the color. */
  setColorByCluster(on: boolean): void {
    setColorByClusterImpl(this, on);
  }
  /** Recolor using the current cluster codes (A6). */
  recolorByClusters(): void {
    recolorByClustersImpl(this);
  }
  // ---- size by column (A10) ----------------------------------------------------
  setSizeColumn(c: number | null): void {
    setSizeColumnImpl(this, c);
  }
  requestSizes(): void {
    requestSizesImpl(this);
  }
  // ---- histogram filter (A13) --------------------------------------------------
  setHistColumn(c: number | null): void {
    setHistColumnImpl(this, c);
  }
  requestHistogram(): void {
    requestHistogramImpl(this);
  }
  setHistRange(range: [number, number] | null): void {
    setHistRangeImpl(this, range);
  }

  // ---- legend toggles (L1) -----------------------------------------------------
  /** Toggle visibility of a category; solo=true (alt-click) isolates that one. */
  toggleCategory(catIndex: number, solo: boolean): void {
    toggleCategoryImpl(this, catIndex, solo);
  }
  /** Whether a given category index is hidden for the current color column (L1). */
  isCategoryHidden(catIndex: number): boolean {
    if (this.colorColumn === null) return false;
    return this.hiddenCategories.get(this.colorColumn)?.has(catIndex) ?? false;
  }
  /** Show all hidden categories for the current color column. */
  showAllCategories(): void {
    const col = this.colorColumn;
    if (col === null) return;
    changeHiddenCategoriesImpl(this, 'Show all categories', () => {
      const next = new Map(this.hiddenCategories);
      next.delete(col);
      this.hiddenCategories = next;
      this.render();
    });
  }

  // ---- labels ------------------------------------------------------------------
  setLabelSource(source: number | 'clusters' | null): void {
    setLabelSourceImpl(this, source);
  }
  setLabelColumn(c: number | null): void {
    setLabelColumnImpl(this, c);
  }
  setLabelOptions(o: Partial<LabelOptions>): void {
    setLabelOptionsImpl(this, o);
  }
  requestLabelCodes(): void {
    requestLabelCodesImpl(this);
  }
  scheduleLabels(): void {
    scheduleLabelsImpl(this);
  }
  updateLabels(): void {
    updateLabelsImpl(this);
  }
  /** Set/clear a drag offset for a label group (A3/B5: map-coordinate offset). key = group name. */
  setDragOffset(key: string, offset: [number, number] | null): void {
    setDragOffsetImpl(this, key, offset);
  }
  /** Clear all drag offsets (A3). Records an undo entry. */
  resetAllDragOffsets(): void {
    resetAllLabelsImpl(this);
  }
  /**
   * Freeze the around-labels ring at its current screen positions (Q14/B5).
   * The overlay calls this with the current rendered screen positions keyed by group name.
   * Pass an empty record to call this from the UI — the overlay will pass positions next render.
   * When no around-label data is available, this is a no-op.
   */
  freezeAroundLayout(screenPositions?: Record<string, [number, number]>): void {
    if (screenPositions) {
      freezeAroundLayoutImpl(this, screenPositions);
    } else {
      // Signal the overlay to call with positions on next tick.
      this._pendingFreezeAroundLayout = true;
    }
  }
  thawAroundLayout(): void {
    thawAroundLayoutImpl(this);
  }

  // ---- clusters ----------------------------------------------------------------
  refreshClusters(): void {
    refreshClustersImpl(this);
  }
  nameClusters(): void {
    nameClustersImpl(this);
  }

  // ---- hover -------------------------------------------------------------------
  /** @internal Accessible via a['onPointer'] in harness tests. */
  onPointer(p: { x: number; y: number; world: [number, number] } | null): void {
    onPointerImpl(this, p);
  }
  onClick(e: MouseEvent): void {
    // Suppress click if it follows a label drag (the mouse-up after dragging a label would
    // otherwise be treated as a point click and pin a hover card — H7).
    if (this.renderer?.consumeSuppressClick()) return;
    onClickImpl(this, e);
  }
  closePinnedCard(): void {
    closePinnedCardImpl(this);
  }
  openPinnedLink(): void {
    openPinnedLinkImpl(this);
  }
  copyCardValue(value: string): void {
    vscode.post({ type: 'copyText', text: value });
  }
  post(msg: import('../shared/protocol').ToHost): void {
    vscode.post(msg);
  }

  // ---- C1: Grid mode (item 4) --------------------------------------------------

  /**
   * Toggle grid mode on or off.
   * When turning on: use the current state's layout and request missing panel colors.
   * When turning off: restore single-view mode.
   */
  toggleGrid(): void {
    const enabled = !this.grid.enabled;
    this.grid = { ...this.grid, enabled };
    this.applyGridToRenderer();
    if (enabled) {
      requestGridColorsImpl(this, this.grid, this.gridColorCache);
      // Re-fit so each panel's camera is sized to the panel dimensions, not the full canvas.
      fitViewImpl(this);
    }
  }

  /** Set the grid layout (1x2 | 2x2 | 2x3 | 3x3), resizing the panels array. */
  setGridLayout(layout: GridLayout): void {
    this.grid = setGridLayoutImpl(this.grid, layout);
    this.applyGridToRenderer();
    if (this.grid.enabled) requestGridColorsImpl(this, this.grid, this.gridColorCache);
  }

  /** Set the color column for a specific panel (0-based index). */
  setPanelColorColumn(panelIndex: number, colorColumn: number | null): void {
    const panels = this.grid.panels.map((p, i) => (i === panelIndex ? { ...p, colorColumn } : p));
    this.grid = { ...this.grid, panels };
    this.applyGridToRenderer();
    if (this.grid.enabled && colorColumn !== null && !this.gridColorCache.has(colorColumn)) {
      requestGridColorsImpl(this, this.grid, this.gridColorCache);
    }
  }

  /**
   * Push the current grid configuration and per-panel colors to the renderer.
   * Called after any grid state change and after new panel colors arrive.
   */
  applyGridToRenderer(): void {
    if (!this.renderer) return;
    const panelColors = buildPanelColorsImpl(this.grid, this.colorsAll, this.gridColorCache);
    this.renderer.setGrid(this.grid.enabled, this.grid.layout, panelColors);
    this._renderTick++;
  }

  // ---- C2: animate, video, tracks, vectors (atlas/animateOps.ts, atlas/tracksOps.ts) ----
  requestTimeValues(column: number): void {
    requestTimeValuesImpl(this, column);
  }
  setAnimateWindow(windowPos: number, windowSize: number): void {
    setAnimateWindowImpl(this, windowPos, windowSize);
  }
  togglePlay(): void {
    togglePlayImpl(this);
  }
  startAnimation(): void {
    startAnimationImpl(this);
  }
  stopAnimation(): void {
    stopAnimationImpl(this);
  }
  startVideoExport(opts: VideoExportOptions): Promise<void> {
    return exportVideoImpl(this, opts);
  }
  requestTracks(idColumn: number, timeColumn: number): void {
    requestTracksImpl(this, idColumn, timeColumn);
  }
  setTracksOptions(opts: Partial<TracksOptions>): void {
    setTracksOptionsImpl(this, opts);
  }
  saveLayoutForComparison(): void {
    saveLayoutForComparisonImpl(this);
  }
  setShowVectors(show: boolean): void {
    setShowVectorsImpl(this, show);
  }

  /** Auto-activate the lasso tool when switching to Design, restore pan when leaving. */
  applyPresetDefaults(preset: string): void {
    if (preset === 'design' && this.tool === 'pan') this.tool = 'lasso';
    if (preset !== 'design' && this.tool === 'lasso') this.tool = 'pan';
  }

  /** Dismiss the first-run hint and tell the host to persist that it was seen. */
  hintSeen(): void {
    this.post({ type: 'hintSeen' });
    this.showHint = false;
  }

  // ---- selection ---------------------------------------------------------------
  applyLasso(screen: [number, number][], mode: SelectMode): void {
    applyLassoImpl(this, screen, mode);
  }

  /**
   * Update the live lasso bounding-box overlay from screen-space polygon vertices (B2).
   * Pass null to remove it. Called by LassoLayer.svelte on every pointer move.
   */
  setLassoBounds(screenPoly: [number, number][] | null): void {
    if (!this.renderer) return;
    if (!screenPoly || screenPoly.length < 2) {
      this.renderer.setLassoBounds(null);
      return;
    }
    // Convert screen vertices to world coordinates and compute axis-aligned bounding box.
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const [sx, sy] of screenPoly) {
      const [wx, wy] = this.renderer.unproject(sx, sy);
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }
    this.renderer.setLassoBounds(isFinite(minX) ? [minX, minY, maxX, maxY] : null);
  }
  setSelection(mask: Uint8Array | null): void {
    setSelectionImpl(this, mask);
  }
  clearSelection(): void {
    clearSelectionImpl(this);
  }
  invertSelection(): void {
    invertSelectionImpl(this);
  }
  compareSelection(): void {
    compareSelectionImpl(this);
  }
  selectionToFrame(): void {
    selectionToFrameImpl(this);
  }

  // ---- tags / write-back -------------------------------------------------------
  tagSelection(tag: string, column: string): void {
    tagSelectionImpl(this, tag, column);
  }
  clustersToFrame(column: string): void {
    clustersToFrameImpl(this, column);
  }

  // ---- rendering ---------------------------------------------------------------
  setView(v: Partial<ViewOptions>): void {
    setViewImpl(this, v);
  }
  render(): void {
    renderImpl(this);
  }
  fitView(): void {
    fitViewImpl(this);
  }
  legendWidth(): number {
    return legendWidthImpl(this);
  }
  plotBackground(): string {
    return plotBackgroundImpl(this);
  }

  // ---- 3D camera (T3) ----------------------------------------------------------
  /** Toggle auto-rotation in 3D mode. */
  toggleAutoRotate(): void {
    this.autoRotate = !this.autoRotate;
    if (this.autoRotate) startAutoRotateImpl(this);
    else stopAutoRotateImpl();
  }
  /** Set a camera preset (top/front/side) in 3D mode. */
  setCameraPreset(preset: CameraPreset): void {
    setCameraPresetImpl(this, preset);
  }
  /** Rebuild the screen-space hit index for 3D hover (T4). */
  rebuild3DHitIndex(): void {
    rebuild3DHitIndexImpl(this);
  }

  // ---- A2 layer model ----------------------------------------------------------

  /**
   * Push the current sorted deck.gl overlay descriptors to the renderer.
   * Call after any change to atlas.layers so the renderer rebuilds its layer array
   * in the right order and with the right visibility/opacity for outlines and labels.
   */
  syncOverlayDescriptors(): void {
    this.renderer?.setOverlayDescriptors(deckLayerDescriptors(this.layers));
  }

  /** Update a layer (visibility, opacity, blending, order). */
  updateLayer(id: string, patch: Partial<LayerState>): void {
    this.layers = updateLayerImpl(this.layers, id, patch);
    this.syncOverlayDescriptors();
    this.render();
    this.persist();
  }
  /** Reorder a layer by moving it to `newIndex`. */
  reorderLayer(id: string, newIndex: number): void {
    this.layers = reorderLayerImpl(this.layers, id, newIndex);
    this.syncOverlayDescriptors();
    this.render();
    this.persist();
  }

  // ---- B3/Item 9: symbol by column ---------------------------------------------
  /** Set the column to use for per-point symbol codes (null = circle-only fast path). */
  setSymbolColumn(c: number | null): void {
    setSymbolColumnImpl(this, c);
  }
  /** Rebuild anchor-only symbol codes after prepare/projection changes. */
  reapplySymbols(): void {
    reapplySymbolsImpl(this);
  }

  // ---- B3/Item 3: overlay search + histogram targeting -------------------------
  /** Search within an overlay layer's column. When layerId is null, falls back to base search. */
  runSearchOverlay(layerId: string, col: number, q: string): void {
    runSearchOverlayImpl(this, layerId, col, q);
  }
  /** Clear overlay search state and reset the renderer. */
  clearSearchOverlay(): void {
    clearSearchOverlayImpl(this);
  }
  /** Request histogram values for an overlay layer's column. */
  requestHistOverlay(layerId: string, col: number): void {
    requestHistOverlayImpl(this, layerId, col);
  }

  // ---- B3: overlay layers ------------------------------------------------------

  /** Request the host to prepare an overlay from a Python variable. */
  addOverlay(variable: string): void {
    const layerId = `overlay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    vscode.post({ type: 'prepareOverlay', layerId, variable });
  }

  /** Remove an overlay layer: tells the host, then cleans up local state. */
  removeOverlay(layerId: string): void {
    vscode.post({ type: 'removeOverlay', layerId });
    // Local cleanup handled via the overlayRemoved response from the host.
  }

  // ---- sidebar -----------------------------------------------------------------
  setTab(tab: SidebarTab): void {
    this.ui.tab = tab;
  }
  setSectionOpen(id: string, open: boolean): void {
    const closed = this.ui.closed.includes(id);
    if (open && closed) {
      this.ui.closed = this.ui.closed.filter((x) => x !== id);
    } else if (!open && !closed) {
      this.ui.closed = [...this.ui.closed, id];
    }
  }

  // ---- annotations (A1, A4) ----------------------------------------------------
  addAnnotation(prepIdx: number, row: number, worldX: number, worldY: number, text: string): AnnotationData | null {
    return addAnnotationImpl(this, prepIdx, row, worldX, worldY, text);
  }
  removeAnnotation(id: string): void {
    removeAnnotationImpl(this, id);
  }
  clearAnnotations(): void {
    clearAnnotationsImpl(this);
  }
  updateAnnotationOffset(id: string, offsetX: number, offsetY: number): void {
    updateAnnotationOffsetImpl(this, id, offsetX, offsetY);
  }
  updateAnnotationText(id: string, text: string): void {
    updateAnnotationTextImpl(this, id, text);
  }
  updateAnnotationStyle(id: string, style: AnnotationData['style']): void {
    updateAnnotationStyleImpl(this, id, style);
  }
  /** Toggle Q12 "keep box near point on screen" per annotation. */
  updateAnnotationClamp(id: string, clamp: boolean): void {
    updateAnnotationClampImpl(this, id, clamp);
  }
  exportAnnotationsJson(): string {
    return exportAnnotationsJsonImpl(this);
  }
  importAnnotationsJson(json: string): void {
    importAnnotationsJsonImpl(this, json);
  }
  /** Handle a click in annotate-tool mode; returns the new annotation or null. */
  handleAnnotateClick(titleText = ''): AnnotationData | null {
    return handleAnnotateClickImpl(this, titleText);
  }
  /** Create an annotation from the pinned hover card. */
  addAnnotationFromCard(card: {
    row: number;
    title?: string;
    preparedIdx: number;
    x: number;
    y: number;
    image?: (number | null)[];
    imageUri?: string;
  }): AnnotationData | null {
    return addAnnotationFromCardImpl(this, card);
  }

  // ---- brush tagging (item 7, B4) -----------------------------------------------
  /** Set the active annotate sub-tool and notify the host (for context key). */
  setAnnotateTool(tool: 'brush' | 'shapes' | null): void {
    this.annotateTool = tool;
    vscode.post({ type: 'annotateToolChanged', tool });
  }
  adjustBrushSize(delta: number): void {
    this.brush = { ...this.brush, sizePx: adjustBrushSizeImpl(this.brush.sizePx, delta) };
  }
  applyBrushStroke(cx: number, cy: number): void {
    applyBrushStrokeImpl(this, cx, cy);
  }
  commitBrush(column: string): void {
    commitBrushImpl(this, column);
  }
  cancelBrush(): void {
    cancelBrushImpl(this);
  }
  fillBrushAtPoint(prepIdx: number): void {
    fillBrushAtPointImpl(this, prepIdx);
  }

  // ---- shapes (item 8, B4) ------------------------------------------------------
  addShape(shape: Shape): void {
    addShapeImpl(this, shape);
  }
  removeShape(id: string): void {
    removeShapeImpl(this, id);
  }
  updateShape(id: string, patch: Partial<Shape>): void {
    updateShapeImpl(this, id, patch);
  }
  commitShapeEdit(id: string, origShape: Shape, finalPatch: Partial<Shape>): void {
    commitShapeEditImpl(this, id, origShape, finalPatch);
  }
  tagPointsInShape(shapeId: string, column: string): void {
    tagPointsInShapeImpl(this, shapeId, column);
  }
  exportShapes(): string {
    return exportShapesImpl(this);
  }
  importShapes(json: string): void {
    importShapesImpl(this, json);
  }
  bringToFront(id: string): void {
    bringToFrontImpl(this, id);
  }
  sendToBack(id: string): void {
    sendToBackImpl(this, id);
  }

  // ---- undo / redo (A3) --------------------------------------------------------
  recordHistory(entry: HistoryEntry): void {
    recordHistoryImpl(this, entry);
  }
  undo(): void {
    undoImpl(this);
  }
  redo(): void {
    redoImpl(this);
  }
  /** Change the title overlay as one undoable step (AnnotateTab uses this). */
  setTitleOverlay(partial: Partial<TitleOptions>): void {
    setTitleOverlayImpl(this, partial);
  }

  // ---- actions -----------------------------------------------------------------
  addCoordinates(): void {
    addCoordinatesImpl(this);
  }
  savePng(): void {
    savePngImpl(this);
  }
  copyPython(): void {
    copyPythonImpl(this);
  }
  copyPolarsUmap(): void {
    copyPolarsUmapImpl(this);
  }
  copyDataMapPlot(): void {
    copyDataMapPlotImpl(this);
  }
  exportDataMapPlot(): void {
    exportDataMapPlotImpl(this);
  }
  exportHtml(opts: HtmlExportOptions): void {
    exportHtmlImpl(this, opts);
  }
  estimateExportBytes(opts: Pick<HtmlExportOptions, 'tooltipColumns' | 'maxChars'>): number {
    return estimateExportBytesImpl(this, opts);
  }
  reload(): void {
    reloadImpl(this);
  }
  persist(): void {
    persistImpl(this);
  }
  setSession(sessionId: string, languageId: string, variable: string): void {
    setSessionImpl(this, sessionId, languageId, variable);
  }
  showError(message: string): void {
    showErrorImpl(this, message);
  }
  flash(message: string): void {
    flashImpl(this, message);
  }

  // ---- search (A7) -------------------------------------------------------------
  /** The column to search (title column, or first text column). */
  get searchColumnIndex(): number | null {
    return searchColumnImpl(this);
  }
  /** Run a search for `query`. Pass empty string to clear. */
  search(query: string, regex = false): void {
    const col = this.searchColumnIndex;
    if (!query.trim()) {
      clearSearchImpl(this);
      return;
    }
    if (col === null) return;
    runSearchImpl(this, query, col, regex);
  }
  /** Clear the search and restore normal rendering. */
  clearSearch(): void {
    clearSearchImpl(this);
  }
  /** Zoom the view to the matching points (called on Enter). */
  zoomToSearchMatches(): void {
    zoomToSearchMatchesImpl(this);
  }

  /** Request full-screen mode (N5 / F1).  In Positron, posts a ToHost message so the host
   *  runs workbench.action.maximizeEditorHideSidebar.  In a plain browser the caller uses
   *  the browser Fullscreen API instead (PlotToolbar.svelte checks isPositron). */
  setFullscreen(on: boolean): void {
    vscode.post({ type: 'fullscreen', on });
  }

  /** Toggle full-screen mode.  Dispatches to both Positron (ToHost message) and browser
   *  (Fullscreen API).  Keeps `this.fullscreen` in sync so callers can read it. */
  toggleFullscreen(): void {
    if (this.isPositron) {
      this.fullscreen = !this.fullscreen;
      this.setFullscreen(this.fullscreen);
    } else {
      if (!document.fullscreenElement) {
        document.documentElement
          .requestFullscreen()
          .then(() => {
            this.fullscreen = true;
          })
          .catch(() => {});
      } else {
        document
          .exitFullscreen()
          .then(() => {
            this.fullscreen = false;
          })
          .catch(() => {});
      }
    }
  }

  // ---- 2D rotation (item 14) ---------------------------------------------------

  /** Set the 2D rotation angle in degrees (0 = north-up). */
  setRotation2D(angleDeg: number): void {
    this.renderer?.setRotation2D(angleDeg);
    this.rotation2D = angleDeg % 360;
    this.persist();
  }

  /** Reset the 2D rotation to north-up (0°). */
  resetRotation2D(): void {
    this.setRotation2D(0);
  }
}

// ---------------------------------------------------------------------------
// Helpers (P7: avoid JSON.stringify in prepareDirty)
// ---------------------------------------------------------------------------

/** Field-by-field equality for PrepareOptions, avoiding JSON.stringify on each reactive read. */
function _shallowEqualPrepare(a: PrepareOptions, b: PrepareOptions): boolean {
  if (a.features.length !== b.features.length) return false;
  for (let i = 0; i < a.features.length; i++) {
    if (a.features[i] !== b.features[i]) return false;
  }
  const ca = a.coordsColumns ?? null;
  const cb = b.coordsColumns ?? null;
  if (ca !== cb) {
    if (!ca || !cb) return false;
    if (ca.x !== cb.x || ca.y !== cb.y || (ca.z ?? undefined) !== (cb.z ?? undefined)) return false;
  }
  return (
    a.samplePct === b.samplePct &&
    a.standardize === b.standardize &&
    a.pca === b.pca &&
    a.pcaDims === b.pcaDims &&
    a.nanPolicy === b.nanPolicy &&
    a.seed === b.seed &&
    a.maxAnchors === b.maxAnchors &&
    a.anchorBudget === b.anchorBudget
  );
}
