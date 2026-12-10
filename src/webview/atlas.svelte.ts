/**
 * Atlas: the top-level reactive state container and public API.
 *
 * This file holds all $state declarations and thin method delegates.
 * Business logic lives in the atlas/* sub-modules.
 */

import type {
  AnimateOptions,
  AnnotationData,
  CategoricalColorMeta,
  ColorMeta,
  DescribeResult,
  ExactEngine,
  JobStatus,
  LabelOptions,
  NavigationSettings,
  PanelState,
  PrepareOptions,
  PrepareResult,
  SelectionComparison,
  Settings,
  TitleOptions,
  TooltipOptions,
  ToWebview,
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
  onTimeValues as onTimeValuesImpl,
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
  updateAnnotationClamp as updateAnnotationClampImpl,
  updateAnnotationOffset as updateAnnotationOffsetImpl,
  updateAnnotationStyle as updateAnnotationStyleImpl,
  updateAnnotationText as updateAnnotationTextImpl,
} from './atlas/annotations';
import { enqueueApiCommand as enqueueApiCommandImpl } from './atlas/api';
import { adjustBrushSize as adjustBrushSizeImpl, type BrushState, createBrushState } from './atlas/brush';
import {
  applyBrushStroke as applyBrushStrokeImpl,
  cancelBrush as cancelBrushImpl,
  commitBrush as commitBrushImpl,
  fillBrushAtPoint as fillBrushAtPointImpl,
} from './atlas/brushOps';
import {
  nameClusters as nameClustersImpl,
  onGroupNames as onGroupNamesImpl,
  refreshClusters as refreshClustersImpl,
} from './atlas/clusters';
import {
  categoryColor as categoryColorImpl,
  onColors as onColorsImpl,
  onHistogram as onHistogramImpl,
  onHistValues as onHistValuesImpl,
  onSizes as onSizesImpl,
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
  toggleCategory as toggleCategoryImpl,
  updateMapColors as updateMapColorsImpl,
  flyToCategory as flyToCategoryImpl,
} from './atlas/colors';
// Sub-module imports
import { detectCoordsColumns } from './atlas/coords';
import {
  assembleHtmlExport,
  estimateExportBytes as estimateExportBytesImpl,
  exportHtml as exportHtmlImpl,
  type HtmlExportOptions,
} from './atlas/exportHtml';
import {
  buildPanelColors as buildPanelColorsImpl,
  createGridState,
  type GridColorCache,
  type GridLayout,
  type GridState,
  onGridColors as onGridColorsImpl,
  requestGridColors as requestGridColorsImpl,
  setGridLayout as setGridLayoutImpl,
} from './atlas/grid';
import type { HistoryEntry } from './atlas/history';
import { CommandStack } from './atlas/history';
import {
  closePinnedCard as closePinnedCardImpl,
  onClick as onClickImpl,
  onImageUri as onImageUriImpl,
  onPointer as onPointerImpl,
  onRows as onRowsImpl,
  onTexts as onTextsImpl,
  openPinnedLink as openPinnedLinkImpl,
} from './atlas/hover';
import { onInit as onInitImpl } from './atlas/init';
import {
  freezeAroundLayout as freezeAroundLayoutImpl,
  onLabelCodes as onLabelCodesImpl,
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
  reorderLayer as reorderLayerImpl,
  updateLayer as updateLayerImpl,
} from './atlas/layers';
import {
  onOverlayPrepared as onOverlayPreparedImpl,
  onOverlayRemoved as onOverlayRemovedImpl,
  onOverlayRows as onOverlayRowsImpl,
  onOverlayXYChunk as onOverlayXYChunkImpl,
} from './atlas/overlay';
import {
  onPrepared as onPreparedImpl,
  onStatus as onStatusImpl,
  runPrepare as runPrepareImpl,
} from './atlas/prepare.svelte';
import {
  cancelKernel as cancelKernelImpl,
  onAnchorXY as onAnchorXYImpl,
  onProjected as onProjectedImpl,
  onXYChunk as onXYChunkImpl,
  placementSeconds,
  project as projectImpl,
  runExact as runExactImpl,
  runKernelAnchors as runKernelAnchorsImpl,
  setRefinePlacement as setRefinePlacementImpl,
} from './atlas/projection.svelte';
import {
  depthFadeStrengthOf,
  fitView as fitViewImpl,
  legendWidth as legendWidthImpl,
  plotBackground as plotBackgroundImpl,
  render as renderImpl,
  setView as setViewImpl,
} from './atlas/render';
import {
  clearSearch as clearSearchImpl,
  onSearchEmpty as onSearchEmptyImpl,
  onSearchResults as onSearchResultsImpl,
  runSearch as runSearchImpl,
  searchColumn as searchColumnImpl,
  stepToNextMatch as stepToNextMatchImpl,
  zoomToSearchMatches as zoomToSearchMatchesImpl,
} from './atlas/search';
import {
  clearSearchOverlay as clearSearchOverlayImpl,
  onHistValuesOverlay as onHistValuesOverlayImpl,
  onSearchOverlayEmpty as onSearchOverlayEmptyImpl,
  onSearchOverlayResults as onSearchOverlayResultsImpl,
  requestHistOverlay as requestHistOverlayImpl,
  runSearchOverlay as runSearchOverlayImpl,
} from './atlas/searchOverlay';
import {
  EMPTY_SEARCH_RESULT,
  searchSettings,
  type SettingsSearchResult,
} from './atlas/settingsSearch';
import { HELP } from './help';
import {
  clearPendingNeighbors as clearPendingNeighborsImpl,
  onNeighborsResult as onNeighborsResultImpl,
  onSortRowsResult as onSortRowsResultImpl,
  requestNeighbors as requestNeighborsImpl,
  requestSortRows as requestSortRowsImpl,
} from './atlas/neighbors';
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
  setSelection as setSelectionImpl,
} from './atlas/selection';
import {
  applySelection as applySelectionImpl,
  compareAvsB as compareAvsBImpl,
  deleteSelection as deleteSelectionImpl,
  renameSelection as renameSelectionImpl,
  saveSelection as saveSelectionImpl,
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
import type { Shape } from './atlas/shapes';
import {
  onSymbolCodes as onSymbolCodesImpl,
  reapplySymbols as reapplySymbolsImpl,
  setSymbolColumn as setSymbolColumnImpl,
} from './atlas/symbolsColumn';
import {
  clustersToFrame as clustersToFrameImpl,
  onLabelsWritten as onLabelsWrittenImpl,
  tagSelection as tagSelectionImpl,
} from './atlas/tags';
import {
  onTracks as onTracksImpl,
  requestTracks as requestTracksImpl,
  saveLayoutForComparison as saveLayoutForComparisonImpl,
  setShowVectors as setShowVectorsImpl,
  setTracksOptions as setTracksOptionsImpl,
} from './atlas/tracksOps';
import {
  createWorker as createWorkerImpl,
  pauseUmap as pauseUmapImpl,
  resumeUmap as resumeUmapImpl,
  startUmap as startUmapImpl,
  stepUmap as stepUmapImpl,
  stopUmap as stopUmapImpl,
  stopWorker as stopWorkerImpl,
  umapChanged as umapChangedImpl,
} from './atlas/umap.svelte';
import {
  changeHiddenCategories as changeHiddenCategoriesImpl,
  clearHistory as clearHistoryImpl,
  moveLabel as moveLabelImpl,
  recordHistory as recordHistoryImpl,
  redo as redoImpl,
  resetAllLabels as resetAllLabelsImpl,
  resetLabel as resetLabelImpl,
  setTitleOverlay as setTitleOverlayImpl,
  undo as undoImpl,
} from './atlas/undo';
import { probeWebGpu } from './atlas/utils';
import {
  type CameraPreset,
  on3DViewChange as on3DViewChangeImpl,
  rebuild3DHitIndex as rebuild3DHitIndexImpl,
  setCameraPreset as setCameraPresetImpl,
  startAutoRotate as startAutoRotateImpl,
  stopAutoRotate as stopAutoRotateImpl,
} from './atlas/view3d';
import { DEFAULT_UMAP } from './defaults';
import { initFonts } from './fonts';
import { type CachedRow, LruCache } from './hover/cache';
import { TextsStore } from './hover/texts';
import type { ActionId } from './input/bindings';
import { InputDispatcher } from './input/dispatcher';
import type { ClusterFinder } from './labels/clusterWorker';
import { detectImageColumns, formatCount, guessImageWidth, type ImageColumns } from './logic';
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
  selection = $state.raw<Uint8Array | null>(null);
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
  dispatcher: InputDispatcher | null = null;
  /** Watches the map area's size so the 3D hover index is rebuilt after a resize. */
  private plotResize: ResizeObserver | null = null;

  // ---- lifecycle ---------------------------------------------------------------
  attach(container: HTMLElement): void {
    // Initialise the font module once; bridge vscode.post → postMessage interface.
    initFonts({ postMessage: (msg: unknown) => vscode.post(msg as import('../shared/protocol').ToHost) });
    this.renderer = new ScatterRenderer(container);
    // Push layer descriptors immediately so the renderer knows about 'glow', 'shadows'
    // and other non-default overlay buckets from the first render.
    this.syncOverlayDescriptors();
    this.renderer.setStyle(this.view);
    // Apply depth fade strength from the restored view (migration: boolean → 0|1).
    const dfStrength = depthFadeStrengthOf(this.view);
    if (dfStrength > 0) this.renderer.setDepthFadeStrength(dfStrength);
    // Initialise the plot background so the live-composite canvas for video recording
    // fills the correct colour from the start.
    this.renderer.setPlotBackground(plotBackgroundImpl(this));
    this.renderer.onPointer((p) => this.onPointer(p));
    // Label drags and resets are undoable.
    // Store drag start to convert screen delta → world delta (map-coordinate offsets).
    let _labelDragStart: [number, number] = [0, 0];
    let _labelDragWorldZ: number | undefined;
    this.renderer.onLabelDrag({
      onStart: (label, screenPos) => {
        _labelDragStart = screenPos;
        _labelDragWorldZ = label.worldZ; // used for depth-correct 3D drag
      },
      onEnd: (label, screenDelta) => {
        // Convert screen-pixel delta to world-coordinate delta through the viewport.
        // In 3D, pass worldZ so the unproject is at the label's depth plane.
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
    // Re-schedule labels when zoom changes; also invalidate glow.
    this.renderer.onViewChange((_zoom) => {
      scheduleLabelsImpl(this);
      // GPU glow follows pan/zoom/orbit automatically — no invalidation needed.
      if (this.dims === 3) on3DViewChangeImpl(this);
    });
    // The 3D hover index holds screen positions, so it must be rebuilt when the map area
    // changes size (window resize, side panel collapsed), not only when the camera moves.
    this.plotResize = new ResizeObserver(() => {
      if (this.dims === 3) on3DViewChangeImpl(this);
    });
    this.plotResize.observe(container);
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
    this.plotResize?.disconnect();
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
   * Reads _renderTick to create a reactive dependency so the ExploreTab UI updates.
   */
  get renderVisibleCount(): number {
    void this._renderTick; // reactive dependency; incremented by render()
    return this.renderer?.filterPassCount ?? 0;
  }

  // ---- message dispatch --------------------------------------------------------
  private async handle(msg: ToWebview): Promise<void> {
    switch (msg.type) {
      case 'init':
        setSessionImpl(this, msg.sessionId, msg.languageId ?? 'python', msg.variable, msg.notebookUri);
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
        if (placementSeconds(this) <= AUTO_PROJECT_SECONDS && this.projection === 'stale' && this.phase === 'ready') {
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
        // Also cache colors for grid panels that use this column.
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
        this.error = { message: msg.message, detail: msg.detail, fatal: msg.fatal, kind: msg.kind ?? 'other' };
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
      // --- Navigation command forwarded from VS Code ---
      case 'command':
        this.dispatcher?.dispatch(msg.id as ActionId);
        break;
      // --- Navigation settings changed ---
      case 'settingsChanged':
        this.navSettings = msg.nav;
        this.applyPresetDefaults(msg.nav.preset);
        this.renderer?.setNavSettings(msg.nav, this.dims, () => this.tool);
        break;
      // --- Python API commands ---
      case 'apiCommand':
        enqueueApiCommandImpl(this, msg.commandId, msg.name, msg.args);
        break;
      // --- Overlay layers ---
      case 'overlayPrepared':
        onOverlayPreparedImpl(this, msg.layerId, msg.nKept, msg.variable);
        break;
      case 'overlayRemoved':
        onOverlayRemovedImpl(this, msg.layerId);
        break;
      case 'overlayRows':
        onOverlayRowsImpl(this, msg.seq, msg.layerId, msg.values);
        break;
      // --- Symbol by column ---
      case 'symbolCodes':
        await onSymbolCodesImpl(this, msg.column, msg.file, msg.categories);
        break;
      // --- Overlay describe + search/filter targeting ---
      case 'overlayDescribe':
        this.overlayDescribes.set(msg.layerId, msg.columns);
        this.overlayDescribesVersion++; // signal $derived consumers that describes changed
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
      // --- Neighbors / sort-rows ---
      case 'neighborsResult':
        onNeighborsResultImpl(this, msg);
        break;
      case 'sortRowsResult':
        onSortRowsResultImpl(this, msg);
        break;
      // --- Animate, tracks ---
      case 'timeValues':
        await onTimeValuesImpl(this, msg);
        break;
      case 'tracks':
        await onTracksImpl(this, msg);
        break;
      // --- Video saved confirmation ---
      case 'videoSaved':
        this.flash(`Video saved to ${(msg as Extract<ToWebview, { type: 'videoSaved' }>).path}`);
        break;
    }
  }

  // ---- public API --------------------------------------------------------------

  /** @internal Accessible via a['onInit'] in harness tests. */
  onInit(d: DescribeResult, settings: Settings, variable: string, state?: PanelState): void {
    clearHistoryImpl(this);
    clearPendingNeighborsImpl();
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
    // Re-apply navigation settings for the new dimensionality.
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
  /**
   * Freeze the around-labels ring at its current screen positions.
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
    // otherwise be treated as a point click and pin a hover card).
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

  // ---- Grid mode (small multiples) --------------------------------------------------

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
    // Panels have their own viewports: the 3D hover index must use the new panel size.
    if (this.dims === 3) on3DViewChangeImpl(this);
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
  /** Fly to a prepared-row index and open its pinned card. */
  flyToPrepIdx(prepIdx: number): void {
    flyToPrepIdxImpl(this, prepIdx);
  }

  /**
   * Update the live lasso bounding-box overlay from screen-space polygon vertices.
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
  /** Open the pinned card's row in the Data Explorer (as a new one-row DataFrame). */
  rowToFrame(keptIdx: number): void {
    rowToFrameImpl(this, keptIdx);
  }

  // ---- named selections --------------------------------------------------------
  saveSelection(name: string): import('./atlas/selections').SavedSelection | null {
    const entry = saveSelectionImpl(this, name);
    if (entry) this.persist();
    return entry;
  }
  renameSelection(id: number, name: string): boolean {
    const ok = renameSelectionImpl(this, id, name);
    if (ok) this.persist();
    return ok;
  }
  deleteSelection(id: number): void {
    deleteSelectionImpl(this, id);
    this.persist();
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
    if (this.settingsQuery === '' && q !== '') {
      this._settingsPreSearchClosed = [...this.ui.closed];
    }
    this.settingsQuery = q;
  }

  /**
   * Clear the settings filter and restore ui.closed to the state before searching.
   * Called by Esc in the search field.
   */
  clearSettingsQuery(): void {
    this.settingsQuery = '';
    if (this._settingsPreSearchClosed !== null) {
      this.ui.closed = this._settingsPreSearchClosed;
      this._settingsPreSearchClosed = null;
    }
  }

  /**
   * Returns true when searching and the given help ID does NOT match the query.
   * Use as `{#if !atlas.controlHidden('explore.glow')}` on individual control rows.
   */
  controlHidden(helpId: string): boolean {
    return this.settingsQuery !== '' && !this.settingsResults.matchedHelpIds.has(helpId);
  }

  /**
   * Returns true when the layer row should be visible.
   * During search: matches the query as a case-insensitive substring of the layer name.
   * When not searching: always true.
   */
  layerRowVisible(layerName: string): boolean {
    if (!this.settingsQuery) return true;
    const q = this.settingsQuery.trim().toLowerCase();
    if (!q) return true;
    return layerName.toLowerCase().includes(q);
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

  // ---- shapes ------------------------------------------------------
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

  // ---- 2D rotation ---------------------------------------------------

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
// Helpers (avoid JSON.stringify in prepareDirty)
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
