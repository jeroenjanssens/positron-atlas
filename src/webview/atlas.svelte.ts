/**
 * Atlas: the top-level reactive state container and public API.
 *
 * This file holds all $state declarations and thin one-line method delegates.
 * Business logic lives in the atlas/* sub-modules.
 */

import type {
  AnimateOptions,
  AnnotationData,
  CategoricalColorMeta,
  ColorMeta,
  DescribeResult,
  ExactEngine,
  LabelOptions,
  NavigationSettings,
  PanelState,
  PrepareOptions,
  PrepareResult,
  SelectionComparison,
  Settings,
  TitleOptions,
  TooltipOptions,
  TracksOptions,
  TracksResult,
  UmapParams,
  VideoExportOptions,
} from '../shared/protocol';
import {
  addCoordinates as addCoordinatesImpl,
  copyDataMapPlot as copyDataMapPlotImpl,
  copyPolarsUmap as copyPolarsUmapImpl,
  copyPython as copyPythonImpl,
  exportDataMapPlot as exportDataMapPlotImpl,
  flash as flashImpl,
  persist as persistImpl,
  reload as reloadImpl,
  savePng as savePngImpl,
  setSession as setSessionImpl,
  showError as showErrorImpl,
  copyRGgumap as copyRGgumapImpl,
} from './atlas/actions.svelte';
import { DEFAULT_ANIMATE_SPEED, DEFAULT_WINDOW_SIZE } from './atlas/animate';
import {
  exportVideo as exportVideoImpl,
  requestTimeValues as requestTimeValuesImpl,
  setAnimateWindow as setAnimateWindowImpl,
  startAnimation as startAnimationImpl,
  stopAnimation as stopAnimationImpl,
  togglePlay as togglePlayImpl,
} from './atlas/animateOps';
import {
  addAnnotationFromCard as addAnnotationFromCardImpl,
  addAnnotation as addAnnotationImpl,
  clearAnnotations as clearAnnotationsImpl,
  DEFAULT_TITLE,
  exportAnnotationsJson as exportAnnotationsJsonImpl,
  handleAnnotateClick as handleAnnotateClickImpl,
  importAnnotationsJson as importAnnotationsJsonImpl,
  removeAnnotation as removeAnnotationImpl,
  setAnnotateTool as setAnnotateToolImpl,
  updateAnnotationClamp as updateAnnotationClampImpl,
  updateAnnotationOffset as updateAnnotationOffsetImpl,
  updateAnnotationStyle as updateAnnotationStyleImpl,
  updateAnnotationText as updateAnnotationTextImpl,
} from './atlas/annotations';
import { adjustBrushSize as adjustBrushSizeImpl, type BrushState, createBrushState } from './atlas/brush';
import {
  applyBrushStroke as applyBrushStrokeImpl,
  applyBrushStrokeGesture as applyBrushStrokeGestureImpl,
  cancelBrush as cancelBrushImpl,
  commitBrush as commitBrushImpl,
  commitBrushDrag as commitBrushDragImpl,
  fillBrushAtPoint as fillBrushAtPointImpl,
} from './atlas/brushOps';
import {
  nameClusters as nameClustersImpl,
  refreshClusters as refreshClustersImpl,
} from './atlas/clusters';
import {
  categoryColor as categoryColorImpl,
  isCategoryHidden as isCategoryHiddenImpl,
  recolorByClusters as recolorByClustersImpl,
  recolor as recolorImpl,
  requestColors as requestColorsImpl,
  requestHistogram as requestHistogramImpl,
  requestSizes as requestSizesImpl,
  setColorByCluster as setColorByClusterImpl,
  setColorColumn as setColorColumnImpl,
  setHistColumn as setHistColumnImpl,
  setHistRange as setHistRangeImpl,
  setSizeColumn as setSizeColumnImpl,
  showAllCategories as showAllCategoriesImpl,
  toggleCategory as toggleCategoryImpl,
  updateMapColors as updateMapColorsImpl,
  flyToCategory as flyToCategoryImpl,
} from './atlas/colors';
import {
  estimateExportBytes as estimateExportBytesImpl,
  exportHtml as exportHtmlImpl,
  type HtmlExportOptions,
} from './atlas/exportHtml';
import {
  applyGridToRenderer as applyGridToRendererImpl,
  changeGridLayout,
  changePanelColorColumn,
  createGridState,
  type GridColorCache,
  type GridLayout,
  type GridState,
  toggleGrid as toggleGridImpl,
} from './atlas/grid';
import type { HistoryEntry } from './atlas/history';
import { CommandStack } from './atlas/history';
import {
  closePinnedCard as closePinnedCardImpl,
  onClick as onClickImpl,
  onPointer as onPointerImpl,
  openPinnedLink as openPinnedLinkImpl,
} from './atlas/hover';
import {
  attach as attachImpl,
  destroy as destroyImpl,
  hintSeen as hintSeenImpl,
  onInitFull as onInitFullImpl,
  setSectionOpen as setSectionOpenImpl,
} from './atlas/init';
import {
  freezeAroundLayoutMaybeDeferred as freezeAroundLayoutMaybeDeferredImpl,
  requestLabelCodes as requestLabelCodesImpl,
  scheduleLabels as scheduleLabelsImpl,
  setDragOffset as setDragOffsetImpl,
  setLabelColumn as setLabelColumnImpl,
  setLabelOptions as setLabelOptionsImpl,
  setLabelSource as setLabelSourceImpl,
  thawAroundLayout as thawAroundLayoutImpl,
  updateLabels as updateLabelsImpl,
} from './atlas/labels';
import { DEFAULT_LABELS } from './atlas/labels-defaults';
import {
  createInitialLayers,
  deckLayerDescriptors,
  type LayerState,
  reorderLayerAndSync as reorderLayerAndSyncImpl,
  updateLayerAndSync as updateLayerAndSyncImpl,
} from './atlas/layers';
import {
  requestNeighbors as requestNeighborsImpl,
  requestSortRows as requestSortRowsImpl,
} from './atlas/neighbors';
import {
  prepareDirty as prepareDirtyImpl,
  runPrepare as runPrepareImpl,
  setLayoutMode as setLayoutModeImpl,
} from './atlas/prepare.svelte';
import {
  cancelKernel as cancelKernelImpl,
  project as projectImpl,
  runExact as runExactImpl,
  runKernelAnchors as runKernelAnchorsImpl,
  setDims as setDimsImpl,
  setRefinePlacement as setRefinePlacementImpl,
} from './atlas/projection.svelte';
import {
  fitView as fitViewImpl,
  legendWidth as legendWidthImpl,
  plotBackground as plotBackgroundImpl,
  render as renderImpl,
  setRotation2D as setRotation2DImpl,
  setView as setViewImpl,
} from './atlas/render';
import {
  clearSearch as clearSearchImpl,
  search as searchImpl,
  searchColumn as searchColumnImpl,
  stepToNextMatch as stepToNextMatchImpl,
  zoomToSearchMatches as zoomToSearchMatchesImpl,
} from './atlas/search';
import {
  clearSearchOverlay as clearSearchOverlayImpl,
  requestHistOverlay as requestHistOverlayImpl,
  runSearchOverlay as runSearchOverlayImpl,
} from './atlas/searchOverlay';
import {
  clearSettingsQuery as clearSettingsQueryImpl,
  EMPTY_SEARCH_RESULT,
  searchSettings,
  setSettingsQuery as setSettingsQueryImpl,
  type SettingsSearchResult,
} from './atlas/settingsSearch';
import { HELP } from './help';
import {
  clearNeighbors as clearNeighborsImpl,
  showNeighbors as showNeighborsImpl,
  type NeighborState,
} from './atlas/showNeighbors';
import {
  applyLasso as applyLassoImpl,
  clearSelection as clearSelectionImpl,
  compareSelection as compareSelectionImpl,
  flyToPrepIdx as flyToPrepIdxImpl,
  invertSelection as invertSelectionImpl,
  rowToFrame as rowToFrameImpl,
  selectionToFrame as selectionToFrameImpl,
  setLassoBounds as setLassoBoundsImpl,
  setSelection as setSelectionImpl,
} from './atlas/selection';
import type { ByteMask } from './select/lasso';
import {
  applySelection as applySelectionImpl,
  compareAvsB as compareAvsBImpl,
  deleteSelectionAndPersist as deleteSelectionImpl,
  renameSelectionAndPersist as renameSelectionImpl,
  saveSelectionAndPersist as saveSelectionImpl,
  tagSavedSelection as tagSavedSelectionImpl,
  type SavedSelection,
} from './atlas/selections';
import {
  addShape as addShapeImpl,
  bringToFront as bringToFrontImpl,
  commitShapeEdit as commitShapeEditImpl,
  exportShapes as exportShapesImpl,
  importShapes as importShapesImpl,
  removeShape as removeShapeImpl,
  sendToBack as sendToBackImpl,
  tagPointsInShape as tagPointsInShapeImpl,
  updateShape as updateShapeImpl,
} from './atlas/shapeOps';
import type { Shape, ShapePatch } from './atlas/shapes';
import {
  reapplySymbols as reapplySymbolsImpl,
  setSymbolColumn as setSymbolColumnImpl,
} from './atlas/symbolsColumn';
import {
  clustersToFrame as clustersToFrameImpl,
  tagSelection as tagSelectionImpl,
} from './atlas/tags';
import {
  requestTracks as requestTracksImpl,
  saveLayoutForComparison as saveLayoutForComparisonImpl,
  setShowVectors as setShowVectorsImpl,
  setTracksOptions as setTracksOptionsImpl,
} from './atlas/tracksOps';
import {
  pauseUmap as pauseUmapImpl,
  resumeUmap as resumeUmapImpl,
  startUmap as startUmapImpl,
  stepUmap as stepUmapImpl,
  stopUmap as stopUmapImpl,
  stopWorker as stopWorkerImpl,
  umapChanged as umapChangedImpl,
} from './atlas/umap.svelte';
import {
  recordHistory as recordHistoryImpl,
  redo as redoImpl,
  resetAllLabels as resetAllLabelsImpl,
  setTitleOverlay as setTitleOverlayImpl,
  undo as undoImpl,
} from './atlas/undo';
import { probeWebGpu } from './atlas/utils';
import {
  applyPresetDefaults as applyPresetDefaultsImpl,
  type CameraPreset,
  rebuild3DHitIndex as rebuild3DHitIndexImpl,
  setCameraPreset as setCameraPresetImpl,
  setFullscreen as setFullscreenImpl,
  toggleAutoRotate as toggleAutoRotateImpl,
  toggleFullscreen as toggleFullscreenImpl,
} from './atlas/view3d';
import { DEFAULT_UMAP } from './defaults';
import { type CachedRow, LruCache } from './hover/cache';
import { TextsStore } from './hover/texts';
import type { ClusterFinder } from './labels/clusterWorker';
import { detectImageColumns, guessImageWidth, type ImageColumns } from './logic';
import type { HitIndex } from './render/hitIndex';
import { ScatterRenderer } from './render/renderer';
import type { SelectMode } from './select/lasso';
import { isVsCodeWebview, vscode } from './vscode';
import type { KMeans3DWorker } from './workers/KMeans3DWorker';

export type { LayerState } from './atlas/layers';
// Re-export types and constants for backward compatibility with components
export type { Phase, SidebarTab, UiState, ViewOptions } from './atlas/types';
export { MAX_LABELS } from './atlas/types';
export { contrastText, dominantNames, labelTextColor, themeBackground } from './atlas/utils';
export { DEFAULT_LABELS, DEFAULT_UMAP };

type ViewOptions = import('./atlas/types').ViewOptions;
type Phase = import('./atlas/types').Phase;
type SidebarTab = import('./atlas/types').SidebarTab;
type UiState = import('./atlas/types').UiState;


export class Atlas {
  // ---- reactive UI state -------------------------------------------------------
  phase = $state<Phase>('loading');
  variable = $state('');
  describe = $state.raw<DescribeResult | null>(null);
  settings = $state.raw<Settings | null>(null);
  prepare = $state<PrepareOptions>({
    features: [],
    samplePct: 100,
    standardize: 'auto',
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
  ui = $state<UiState>({ tab: 'explore', closed: [] });
  labels = $state<LabelOptions>({ ...DEFAULT_LABELS });
  clusterCount = $state(0);
  clusterNames = $state.raw<string[]>([]);
  clustering = $state(false);
  labelMeta = $state.raw<CategoricalColorMeta | null>(null);
  labelCount = $state(0);
  tool = $state<'pan' | 'lasso' | 'annotate'>('pan');
  /**
   * Active sub-tool within the Annotate tool.
   * null = default annotation mode (callouts); 'brush' = brush tagging; 'shapes' = shape drawing.
   */
  annotateTool = $state<'brush' | 'shapes' | null>(null);
  /** Brush tool settings. */
  brush = $state<BrushState>(createBrushState());
  /** Pending brush codes per kept row (u16; 65535 = no pending tag).  Null = brush not started. */
  pendingBrushCodes = $state.raw<Uint16Array | null>(null);
  /** Shape draw type: which shape the next drag will create. */
  shapeDrawType = $state<import('./atlas/shapes').ShapeType>('rect');
  /** ID of the currently selected shape (kept in sync by ShapeLayer). Used by dispatcher for order commands. */
  shapesSelectedId = $state<string | null>(null);
  /** Shapes on the map.  Persisted in panel state. */
  shapes = $state.raw<Shape[]>([]);
  selection = $state.raw<ByteMask | null>(null);
  selectedCount = $state(0);
  selectionOnAnchors = $state(false);
  /** Named (saved) selections for this panel. Persisted in panel state. */
  savedSelections = $state<SavedSelection[]>([]);
  comparison = $state.raw<SelectionComparison | null>(null);
  /** Human-readable label describing the last comparison (e.g. "GrpA vs GrpB" or "selection vs all rows"). */
  comparisonLabel = $state<string>('');
  dataVariable = $state('');
  comparing = $state(false);
  colorColumn = $state<number | null>(null);
  forceCategorical = $state(false);
  colorMeta = $state.raw<ColorMeta | null>(null);
  /** Time from Python's comm.send to the webview for the last Python API command (ms). */
  apiLatencyMs = 0;
  mapColors = $state.raw<string[] | null>(null);
  colorRange = $state<[number, number] | null>(null);
  /** True when coloring by automatic cluster codes. */
  colorByCluster = $state(false);
  /**
   * The k-length colour palette computed by recolorByClusters.
   * Single source of truth for cluster colours used by legend, labels, and outlines.
   */
  clusterPalette = $state.raw<string[] | null>(null);
  /**
   * Incremented each time render() calls renderer.setPointSets so that the ExploreTab's
   * `renderVisibleCount` expression re-evaluates (the renderer's internal state is not
   * reactive; this tick gives Svelte a reactive dependency to track).
   */
  _renderTick = $state(0);
  /** Column index for size-by-column, or null for uniform size. */
  sizeColumn = $state<number | null>(null);
  /** Per-kept-row float32 sizes, scaled to pixel radii. Null = uniform. */
  sizeValues = $state.raw<Float32Array | null>(null);
  /** Active histogram column + brush range. */
  histFilter = $state.raw<{ column: number; range: [number, number] } | null>(null);
  /** Pre-computed histogram bins for the histFilter column. */
  histData = $state.raw<import('../shared/protocol').HistogramData | null>(null);
  // ---- Animate ----------------------------------------------------------------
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
  // ---- Tracks + Vectors -------------------------------------------------------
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
  /** Refine placed rows with UMAP's optimizer (anchors fixed) after the nearest-anchor placement. */
  refinePlacement = $state(true);
  error = $state.raw<{
    message: string;
    detail?: string;
    fatal?: boolean;
    kind?: import('../shared/protocol').ErrorKind;
  } | null>(null);
  /** Capability set from the kernel helper. null = not yet received. */
  capabilities = $state.raw<{ functions: string[] } | null>(null);
  /** Language of the kernel session: 'python' | 'r'. Set on init. */
  _languageId = $state('python');
  tooltip = $state.raw<{
    x: number;
    y: number;
    row: number;
    /** The row's label in the DataFrame ('…' until it arrives; absent for overlay points). */
    rowLabel?: string;
    values: [string, string][];
    image?: (number | null)[];
    title?: string;
    linkValue?: string;
    imageUri?: string;
    /** Layer the hovered point belongs to. 'base' for the main map; overlay layers use their id. */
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
  /** The user picked the engine in the Compute menu; cpuEngine must not override it. */
  computeModeChosen = false;
  layoutEngine = $state<string>('');
  /** Output dimensionality of the UMAP layout: 2 (default, full features) or 3 (T2). */
  dims = $state<2 | 3>(2);
  /** Layout mode: 'umap' uses the browser/kernel UMAP; 'columns' reads precomputed coords. */
  layoutMode = $state<'umap' | 'columns'>('umap');
  /** True when 3D auto-rotate is active (T3). */
  autoRotate = $state(false);

  // ---- Grid mode (small multiples) ------------------------------------------------
  /** Grid configuration (small multiples). Persisted in panel state. */
  grid = $state<GridState>(createGridState('2x2'));
  /**
   * Per-column RGBA color cache for grid panels.
   * Non-reactive; keyed by column index; populated as `colors` responses arrive.
   */
  gridColorCache: GridColorCache = new Map();

  // ---- Layer model ---------------------------------------------------------
  /** Point-layer list: base layer (and future overlay-frame layers).  Persisted. */
  layers = $state<LayerState[]>(createInitialLayers());
  /** True when running inside VS Code / Positron (acquireVsCodeApi was available). */
  readonly isPositron = isVsCodeWebview;

  // ---- fullscreen state -----------------------------------------------------------
  /** True when the panel/document is in full-screen mode (toggled via view.toggleFullScreen). */
  fullscreen = $state(false);

  // ---- navigation / input state --------------------------------
  /** Current 2D map rotation angle in degrees (0 = north-up). Kept in sync with renderer. */
  rotation2D = $state(0);
  /** Active navigation settings received from the host. */
  navSettings = $state<NavigationSettings>({
    preset: 'dataMap',
    scrollGesture: 'zoom',
    zoomToCursor: true,
    invertZoom: false,
    emulateMiddleButton: false,
  });
  /** Whether the controls cheat sheet is visible. */
  cheatSheetVisible = $state(false);
  /** Platform string from the host: 'darwin' | 'win32' | 'linux'. */
  platform = $state<string>('linux');
  /** User-overridden keybindings from the host's keybindings.json. Null = not yet received. */
  userKeybindings = $state<Array<{ command: string; key: string; mac?: string }> | null>(null);
  /** Whether to show the first-run "Press ? for controls" hint. */
  showHint = $state(false);

  // ---- overlay / annotation state ------------------------------------
  titleOverlay = $state<TitleOptions>({ ...DEFAULT_TITLE });
  annotations = $state.raw<Map<string, AnnotationData>>(new Map());
  /** Column index used as the annotation ID key; null = row index. */
  annotateIdColumn = $state<number | null>(null);

  // ---- Around-the-map labels ---------------------------------------------
  /** World-space group data for the AroundLabelsOverlay; null when labelStyle is 'over'. */
  aroundLabelGroups = $state.raw<import('./labels/around').AroundLabelGroup[] | null>(null);
  /**
   * When true, the AroundLabelsOverlay should call atlas.freezeAroundLayout(positions)
   * on its next tick with the current screen positions, then reset this flag.
   */
  _pendingFreezeAroundLayout = false;

  // ---- hover / legend reactive state --------------------------------
  /** Pinned hover card: set by onClick, cleared by closePinnedCard. */
  pinnedCard = $state.raw<{
    x: number;
    y: number;
    row: number;
    /** The row's label in the DataFrame ('…' until it arrives; absent for overlay points). */
    rowLabel?: string;
    values: [string, string][];
    image?: (number | null)[];
    title?: string;
    linkValue?: string;
    imageUri?: string;
    preparedIdx: number;
    /** Layer the pinned point belongs to. 'base' for the main map; overlay layers use their id. */
    layerId?: string;
  } | null>(null);
  /** Column/field settings for the hover tooltip. */
  tooltipOpts = $state<TooltipOptions>({
    titleColumn: undefined,
    fieldMode: 'all',
    fieldColumns: [],
    linkColumn: undefined,
    imageUrlColumn: undefined,
  });
  /** Hidden category indices per color column. Map<colorColumn, Set<categoryIndex>>. */
  hiddenCategories = $state.raw<Map<number, Set<number>>>(new Map());
  /** Whether to load images from URLs: 'always', 'never', or 'ask'. */
  loadImagesFromUrls = $state<'always' | 'never' | 'ask'>('ask');

  // ---- search state -------------------------------------------------------
  /** Current search query string (empty = no search). */
  searchQuery = $state('');
  /** Number of matching rows for the current search. */
  searchMatchCount = $state(0);
  /** True while waiting for the kernel search response. */
  searchPending = $state(false);
  /** 0-based index of the currently focused match (−1 = none). Updated by stepToNextMatch. */
  searchCurrentIndex = $state(-1);
  /** When true, updateLabels() hides labels for groups with no matching points. */
  searchFilterLabels = $state(false);

  // ---- settings search state ------------------------------------------------
  /** Current settings filter query (empty = no filter). Separate from searchQuery (map search). */
  settingsQuery = $state('');
  /**
   * The ui.closed snapshot taken when the settings search starts.
   * Restored by clearSettingsQuery() so Esc never persists search-opened state.
   * Plain (non-reactive) field.
   */
  _settingsPreSearchClosed: string[] | null = null;

  // ---- undo / redo ----------------------------------------
  /**
   * Session-only command stack.  Not persisted: a reload clears history.
   * Plain (non-reactive) field; undoLabel/redoLabel are the reactive signals.
   */
  readonly history = new CommandStack();
  /** Non-empty label = can undo; shown in toolbar tooltip. */
  undoLabel = $state('');
  /** Non-empty label = can redo; shown in toolbar tooltip. */
  redoLabel = $state('');

  // ---- Symbol by column -----------------------------------------------
  /** Column index used for per-point symbol codes (null = circle-only fast path). */
  symbolColumn = $state<number | null>(null);
  /** Per-kept-row u16 symbol codes (nKept length). Null until loaded. */
  symbolValues = $state.raw<Uint16Array | null>(null);
  /** Category labels for symbolValues codes (index = code, value = label string). */
  symbolCategories = $state.raw<string[]>([]);
  /** Anchor-only subset of symbolValues (mirrors colorsAnchors). Non-reactive. */
  symbolValuesAnchors: Uint16Array | null = null;

  // ---- Overlay describe + search/filter targeting -------------------
  /** Column metadata per overlay layer (from describeOverlay). Non-reactive Map; bump overlayDescribesVersion to signal changes. */
  overlayDescribes = new Map<string, import('../shared/protocol').ColumnInfo[]>();
  /** Incremented whenever overlayDescribes changes, so $derived consumers can subscribe. */
  overlayDescribesVersion = $state(0);
  /** Id of the overlay layer currently targeted by the search box (null = base). */
  searchLayerId = $state<string | null>(null);
  /** Per-overlay search result masks (Uint8Array over position indices). Non-reactive. */
  overlaySearchMasks = new Map<string, Uint8Array>();
  /** Id of the overlay layer whose histogram filter is active (null = base). */
  histFilterLayerId = $state<string | null>(null);
  /** Cached float32 column values per overlay layer for histogram filtering. Non-reactive. */
  histValuesOverlayData = new Map<string, { column: number; values: Float32Array }>();

  // ---- Overlay layer data -------------------------------------------------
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
  /** Sequence counter for overlay row fetching (hover). Non-reactive. */
  overlayHoverSeq = 0;
  /** Cached row values for overlay points, keyed by layerId+':'+posIdx. Non-reactive. */
  overlayRowCache = new Map<string, [string, string][]>();
  /**
   * Per-overlay lasso selection bitmask (packed bits over overlay position indices).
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
  /** Raw float32 values for the histogram filter column. */
  histRawValues: Float32Array | null = null;
  histRawColumn: number | null = null;
  colorsAnchors: Uint8Array | null = null;
  labelCodes: Uint16Array | null = null;
  labelCodesAnchors: Uint16Array | null = null;
  labelTimer: ReturnType<typeof setTimeout> | undefined;
  /** Fine (secondary) label codes for multi-level labels (column mode). */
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
  /** Fine (second level) cluster result for multi-level cluster labels. */
  clusterFine: {
    codes: Uint16Array;
    codesAnchors: Uint16Array;
    k: number;
    counts: number[];
    outlines: [number, number][][][];
  } | null = null;
  clusterFineNames: string[] = [];
  clusterFinder: ClusterFinder | null = null;
  /** Worker for off-main-thread 3D k-means clustering. */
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
  /**
   * Monotonically increasing counter; incremented each time rebuild3DHitIndex
   * successfully completes.  Harness scenarios capture this before an orbit and
   * poll until it advances, replacing a fixed timeout on `a._3dScreenXY !== null`.
   */
  _hitIndexSeq = 0;
  hoverTimer: ReturnType<typeof setTimeout> | undefined;
  hoverSeq = 0;
  /** Extended: includes prepIdx for hover ring and cache lookups.
   * When overlayLayerId is set, the hovered point is in an overlay layer. */
  pendingHover: { x: number; y: number; prepIdx?: number; overlayLayerId?: string; overlayPosIdx?: number } | null =
    null;
  autoFit = true;
  /** Overview zoom set by the last fit() call; used for zoom-dependent fine-label visibility. */
  fittedZoom: number = -Infinity;
  liveRun = false;
  inbox: Promise<void> = Promise.resolve();
  gpuProbe: Promise<boolean> = probeWebGpu();

  // ---- search non-reactive state -----------------------------------------
  /** Per-prepared-row search mask (1 = match, 0 = no match).  Null = no search. */
  searchMask: Uint8Array | null = null;
  /** Cache of search masks by "column:query" key. */
  searchCache = new Map<string, Uint8Array>();
  /** Sorted list of matching prepIdxs; rebuilt on each new query. */
  searchMatchIndices: number[] | null = null;

  // ---- hover non-reactive state ----------------------------------------
  /** LRU cache of fetched row values, keyed by prepared-row index. */
  rowCache = new LruCache<CachedRow>(1000);
  /** Sequence number of the in-flight `rows` request (0 = none). */
  hoverInflight = 0;
  /** Monotonically increasing sequence for `rows` requests. */
  hoverRowsSeq = 0;
  /** Sequence counter for annotation-image rows requests (separate from hover). */
  annRowsSeq = 0;
  /** Callbacks waiting for pixel data for a given prepared-row index (image annotations). */
  annotationPixelPending = new Map<number, Array<(pixels: (number | null)[]) => void>>();
  /** Callbacks waiting for imageUri for a given prepared-row index (image-URL annotations). */
  annotationImageUriPending = new Map<number, Array<(uri: string) => void>>();
  /** Callbacks waiting for row values for a given prepared-row index (image-URL annotations). */
  annotationRowsPending = new Map<number, Array<(cached: import('./hover/cache').CachedRow) => void>>();
  /** Lazy UTF-8 title column decoder. */
  textsStore = new TextsStore();
  /** Monotonically increasing sequence for `neighbors` requests. */
  neighborsSeq = 0;
  /** Monotonically increasing sequence for `sortRows` requests. */
  sortRowsSeq = 0;
  /**
   * Prepared-row index currently hovered in the rows panel (for the map hover ring).
   * Null when no row is hovered in the panel.
   */
  rowsPanelHoveredPrepIdx = $state<number | null>(null);
  /**
   * True while the rows panel is fetching sort, page or neighbor data.
   * Written by RowsPanel.svelte; read by tests via window.__atlas.rowsPanelLoading.
   */
  rowsPanelLoading = $state(false);
  /**
   * Prepared-row index currently hovered over the MAP (mousemove on the canvas).
   * Updated synchronously from hover.ts so RowsPanel can scroll to the row.
   */
  mapHoverPrepIdx = $state<number | null>(null);
  /**
   * Incremented whenever the row cache is updated with panel-requested rows,
   * giving the rows panel a reactive signal to re-read the cache.
   */
  rowsCacheVersion = $state(0);

  /**
   * Active "Show neighbors" state: set by showNeighbors(), cleared by clearNeighbors()
   * or Esc. Null when no neighbor highlight is active.
   */
  neighborState = $state.raw<NeighborState | null>(null);
  /**
   * Pending callbacks for rows-panel row-data requests, keyed by seq number.
   * Called by onRows() when the reply arrives; following the annotationRowsPending pattern.
   */
  panelRowsPending = new Map<number, (values: Map<number, [string, string][]>) => void>();

  // ---- input dispatcher -----------------------------------------------
  dispatcher: import('./input/dispatcher').InputDispatcher | null = null;
  /** Watches the map area's size so the 3D hover index is rebuilt after a resize. */
  plotResize: ResizeObserver | null = null;

  // ---- lifecycle ---------------------------------------------------------------
  attach(container: HTMLElement): void {
    attachImpl(this, container);
  }

  destroy(): void {
    destroyImpl(this);
  }

  // ---- computed properties -----------------------------------------------------
  /** Language of the kernel session: 'python' or 'r'. Set from the init message. */
  get languageId(): string {
    return this._languageId;
  }

  /** True when the session is an R session. */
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
    return prepareDirtyImpl(this);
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
   * Reads _renderTick to create a reactive dependency so the ExploreTab UI updates.
   */
  get renderVisibleCount(): number {
    void this._renderTick; // reactive dependency; incremented by render()
    return this.renderer?.filterPassCount ?? 0;
  }

  // ---- public API --------------------------------------------------------------

  /** @internal Accessible via a['onInit'] in harness tests. */
  onInit(d: DescribeResult, settings: Settings, variable: string, state?: PanelState): void {
    onInitFullImpl(this, d, settings, variable, state);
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
    setDimsImpl(this, d);
  }

  /**
   * Switch between UMAP layout and precomputed column layout.
   * Auto-detects default coord columns when switching to 'columns'.
   * Marks prepareDirty; caller should click Apply (or the UI can auto-trigger).
   */
  setLayoutMode(mode: 'umap' | 'columns'): void {
    setLayoutModeImpl(this, mode);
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
  setRefinePlacement(on: boolean): void {
    setRefinePlacementImpl(this, on);
  }
  runExact(): void {
    runExactImpl(this);
  }
  cancelKernel(): void {
    cancelKernelImpl(this);
  }
  /** Run polars-umap on anchors only in the kernel. */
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
  /** Toggle color-by-cluster mode. When on, cluster codes drive the color. */
  setColorByCluster(on: boolean): void {
    setColorByClusterImpl(this, on);
  }
  /** Recolor using the current cluster codes. */
  recolorByClusters(): void {
    recolorByClustersImpl(this);
  }
  // ---- size by column ----------------------------------------------------
  setSizeColumn(c: number | null): void {
    setSizeColumnImpl(this, c);
  }
  requestSizes(): void {
    requestSizesImpl(this);
  }
  // ---- histogram filter --------------------------------------------------
  setHistColumn(c: number | null): void {
    setHistColumnImpl(this, c);
  }
  requestHistogram(): void {
    requestHistogramImpl(this);
  }
  setHistRange(range: [number, number] | null): void {
    setHistRangeImpl(this, range);
  }

  // ---- legend toggles -----------------------------------------------------
  /** Toggle visibility of a category; solo=true (alt-click) isolates that one. */
  toggleCategory(catIndex: number, solo: boolean): void {
    toggleCategoryImpl(this, catIndex, solo);
  }
  /** Whether a given category index is hidden for the current color column. */
  isCategoryHidden(catIndex: number): boolean {
    return isCategoryHiddenImpl(this, catIndex);
  }
  /** Show all hidden categories for the current color column. */
  showAllCategories(): void {
    showAllCategoriesImpl(this);
  }
  /** Zoom the viewport to the bounding box of a legend category. */
  flyToCategory(catIndex: number): void {
    flyToCategoryImpl(this, catIndex);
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
  /** Set/clear a drag offset for a label group (map-coordinate offset). key = group name. */
  setDragOffset(key: string, offset: [number, number] | null): void {
    setDragOffsetImpl(this, key, offset);
  }
  /** Clear all drag offsets. Records an undo entry. */
  resetAllDragOffsets(): void {
    resetAllLabelsImpl(this);
  }
  /** Freeze the around-labels ring at its current positions (or pend for next render). */
  freezeAroundLayout(screenPositions?: Record<string, [number, number]>): void {
    freezeAroundLayoutMaybeDeferredImpl(this, screenPositions);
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

  // ---- Grid mode (small multiples) --------------------------------------------------

  /**
   * Toggle grid mode on or off.
   * When turning on: use the current state's layout and request missing panel colors.
   * When turning off: restore single-view mode.
   */
  toggleGrid(): void {
    toggleGridImpl(this);
  }

  /** Set the grid layout (1x2 | 2x2 | 2x3 | 3x3), resizing the panels array. */
  setGridLayout(layout: GridLayout): void {
    changeGridLayout(this, layout);
  }

  /** Set the color column for a specific panel (0-based index). */
  setPanelColorColumn(panelIndex: number, colorColumn: number | null): void {
    changePanelColorColumn(this, panelIndex, colorColumn);
  }

  /**
   * Push the current grid configuration and per-panel colors to the renderer.
   * Called after any grid state change and after new panel colors arrive.
   */
  applyGridToRenderer(): void {
    applyGridToRendererImpl(this);
  }

  // ---- Animate, video, tracks, vectors (atlas/animateOps.ts, atlas/tracksOps.ts) ----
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
    applyPresetDefaultsImpl(this, preset);
  }

  /** Dismiss the first-run hint and tell the host to persist that it was seen. */
  hintSeen(): void {
    hintSeenImpl(this);
  }

  // ---- selection ---------------------------------------------------------------
  applyLasso(screen: [number, number][], mode: SelectMode): void {
    applyLassoImpl(this, screen, mode);
  }
  /** Fly to a prepared-row index and open its pinned card. */
  flyToPrepIdx(prepIdx: number): void {
    flyToPrepIdxImpl(this, prepIdx);
  }

  /**
   * Update the live lasso bounding-box overlay from screen-space polygon vertices.
   * Pass null to remove it. Called by LassoLayer.svelte on every pointer move.
   */
  setLassoBounds(screenPoly: [number, number][] | null): void {
    setLassoBoundsImpl(this, screenPoly);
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
  /** Open the pinned card's row in the Data Explorer (as a new one-row DataFrame). */
  rowToFrame(keptIdx: number): void {
    rowToFrameImpl(this, keptIdx);
  }

  // ---- named selections --------------------------------------------------------
  saveSelection(name: string): import('./atlas/selections').SavedSelection | null {
    return saveSelectionImpl(this, name);
  }
  renameSelection(id: number, name: string): boolean {
    return renameSelectionImpl(this, id, name);
  }
  deleteSelection(id: number): void {
    deleteSelectionImpl(this, id);
  }
  applySelection(id: number): boolean {
    return applySelectionImpl(this, id);
  }
  compareAvsB(idA: number, idB: number | null): void {
    compareAvsBImpl(this, idA, idB);
  }
  tagSavedSelection(id: number, tag: string, column: string): void {
    tagSavedSelectionImpl(this, id, tag, column);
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
    toggleAutoRotateImpl(this);
  }
  /** Set a camera preset (top/front/side) in 3D mode. */
  setCameraPreset(preset: CameraPreset): void {
    setCameraPresetImpl(this, preset);
  }
  /** Rebuild the screen-space hit index for 3D hover (T4). */
  rebuild3DHitIndex(): void {
    rebuild3DHitIndexImpl(this);
  }

  // ---- Layer model ----------------------------------------------------------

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
    updateLayerAndSyncImpl(this, id, patch);
  }
  /** Reorder a layer by moving it to `newIndex`. */
  reorderLayer(id: string, newIndex: number): void {
    reorderLayerAndSyncImpl(this, id, newIndex);
  }

  // ---- Symbol by column ---------------------------------------------
  /** Set the column to use for per-point symbol codes (null = circle-only fast path). */
  setSymbolColumn(c: number | null): void {
    setSymbolColumnImpl(this, c);
  }
  /** Rebuild anchor-only symbol codes after prepare/projection changes. */
  reapplySymbols(): void {
    reapplySymbolsImpl(this);
  }

  // ---- Overlay search + histogram targeting -------------------------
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

  // ---- Overlay layers ------------------------------------------------------

  /** Request the host to prepare an overlay from a Python variable. */
  addOverlay(variable: string): void {
    const layerId = `overlay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    vscode.post({ type: 'prepareOverlay', layerId, variable });
  }

  /** Remove an overlay layer: tells the host, then cleans up local state. */
  removeOverlay(layerId: string): void {
    vscode.post({ type: 'removeOverlay', layerId });
  }

  // ---- sidebar -----------------------------------------------------------------
  setTab(tab: SidebarTab): void {
    this.ui.tab = tab;
  }
  setSectionOpen(id: string, open: boolean): void {
    setSectionOpenImpl(this, id, open);
  }

  // ---- settings search --------------------------------------------------------
  /** Computed results for the current settingsQuery.  Reactive: re-runs when settingsQuery changes. */
  get settingsResults(): SettingsSearchResult {
    return this.settingsQuery.trim() ? searchSettings(this.settingsQuery, HELP) : EMPTY_SEARCH_RESULT;
  }

  /**
   * Update the settings filter query.
   * On the first non-empty call, saves ui.closed so Esc can restore it.
   */
  setSettingsQuery(q: string): void {
    setSettingsQueryImpl(this, q);
  }

  /**
   * Clear the settings filter and restore ui.closed to the state before searching.
   * Called by Esc in the search field.
   */
  clearSettingsQuery(): void {
    clearSettingsQueryImpl(this);
  }

  // ---- Annotations ----------------------------------------------------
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
  /** Toggle "keep box near point on screen" per annotation. */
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

  // ---- brush tagging -----------------------------------------------
  /** Set the active annotate sub-tool and notify the host (for context key). */
  setAnnotateTool(tool: 'brush' | 'shapes' | null): void {
    setAnnotateToolImpl(this, tool);
  }
  adjustBrushSize(delta: number): void {
    this.brush = { ...this.brush, sizePx: adjustBrushSizeImpl(this.brush.sizePx, delta) };
  }
  applyBrushStroke(cx: number, cy: number): void {
    applyBrushStrokeImpl(this, cx, cy);
  }
  /** Apply a brush stroke during a pointer-drag gesture (no history recording). */
  applyBrushStrokeGesture(cx: number, cy: number): void {
    applyBrushStrokeGestureImpl(this, cx, cy);
  }
  /** Commit the completed drag gesture as a single undo step. */
  commitBrushDrag(before: Uint16Array, label: string): void {
    commitBrushDragImpl(this, before, label);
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

  // ---- shapes ------------------------------------------------------
  addShape(shape: Shape): void {
    addShapeImpl(this, shape);
  }
  removeShape(id: string): void {
    removeShapeImpl(this, id);
  }
  updateShape(id: string, patch: ShapePatch): void {
    updateShapeImpl(this, id, patch);
  }
  commitShapeEdit(id: string, origShape: Shape, finalPatch: ShapePatch): void {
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

  // ---- undo / redo --------------------------------------------------------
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
  copyRGgumap(): void {
    copyRGgumapImpl(this);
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

  // ---- search -------------------------------------------------------------
  /** The column to search (title column, or first text column). */
  get searchColumnIndex(): number | null {
    return searchColumnImpl(this);
  }
  /** Run a search for `query`. Pass empty string to clear. */
  search(query: string, regex = false): void {
    searchImpl(this, query, regex);
  }
  /** Clear the search and restore normal rendering. */
  clearSearch(): void {
    clearSearchImpl(this);
  }
  /** Zoom the view to the matching points (called on Enter when no step index is active). */
  zoomToSearchMatches(): void {
    zoomToSearchMatchesImpl(this);
  }
  /** Step to the next (dir=1) or previous (dir=-1) match, fly to it and open its card. */
  stepToNextMatch(direction: 1 | -1): void {
    stepToNextMatchImpl(this, direction);
  }

  // ---- Neighbors / sort-rows API ----------------------------------------------

  /**
   * Find the k nearest kept-row neighbors to ``row`` in the prepared feature
   * space.  Returns a Promise that resolves with ``{ indices, distances }``.
   * Convenience wrapper around ``requestNeighbors`` (neighbors.ts).
   */
  requestNeighbors(row: number, k: number): Promise<import('./atlas/neighbors').NeighborsResult> {
    return requestNeighborsImpl(this, row, k);
  }

  /**
   * Highlight the k nearest neighbors of the given prepared-row index on the map,
   * list them in the rows panel and add a filter chip.
   */
  showNeighbors(prepIdx: number, k: number): void {
    void showNeighborsImpl(this, prepIdx, k);
  }

  /** Clear the neighbor highlight, list and chip. */
  clearNeighbors(): void {
    clearNeighborsImpl(this);
  }

  /**
   * Sort kept-row indices by ``column``.  ``indicesFile`` is either ``'all'``
   * or the filename of a uint32 LE file in the job directory.
   * Returns a Promise that resolves with ``{ file, total }``.
   */
  requestSortRows(
    indicesFile: string,
    column: number,
    descending = false,
  ): Promise<import('./atlas/neighbors').SortRowsResult> {
    return requestSortRowsImpl(this, indicesFile, column, descending);
  }

  /** Request full-screen mode (N5 / F1).  In Positron, posts a ToHost message so the host
   *  runs workbench.action.maximizeEditorHideSidebar.  In a plain browser the caller uses
   *  the browser Fullscreen API instead (PlotToolbar.svelte checks isPositron). */
  setFullscreen(on: boolean): void {
    setFullscreenImpl(this, on);
  }

  /** Toggle full-screen mode.  Dispatches to both Positron (ToHost message) and browser
   *  (Fullscreen API).  Keeps `this.fullscreen` in sync so callers can read it. */
  toggleFullscreen(): void {
    toggleFullscreenImpl(this);
  }

  // ---- 2D rotation ---------------------------------------------------

  /** Set the 2D rotation angle in degrees (0 = north-up). */
  setRotation2D(angleDeg: number): void {
    setRotation2DImpl(this, angleDeg);
  }

  /** Reset the 2D rotation to north-up (0°). */
  resetRotation2D(): void {
    this.setRotation2D(0);
  }
}
