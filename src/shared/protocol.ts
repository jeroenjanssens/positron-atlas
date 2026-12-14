// Messages exchanged between the extension host and the webview, plus the
// JSON shapes returned by the kernel helper (python/positron_atlas_kernel.py).

// ---- Selection mask nominal types -------------------------------------------
// Defined here (shared) so protocol message types and webview helpers use the
// same brand.  Re-exported from src/webview/select/lasso.ts for convenience.

/** One byte per kept row: 0 = not selected, 1 = selected (in-memory format). */
declare const __byteMask: unique symbol;
export type ByteMask = Uint8Array & { readonly [__byteMask]: true };

/** Packed bits, LSB-first (8 rows per byte). Wire format used in mask messages. */
declare const __bitMask: unique symbol;
export type BitMask = Uint8Array & { readonly [__bitMask]: true };

// ---- Column and error types --------------------------------------------------

export type ColumnKind = 'numeric' | 'bool' | 'datetime' | 'categorical' | 'other';

/** Classifies why the map cannot show data, so the UI can show the right empty state. */
export type ErrorKind = 'noNumeric' | 'waitingForVariable' | 'sessionRestarted' | 'dataReleased' | 'other';

export interface ColumnInfo {
  index: number;
  name: string;
  dtype: string;
  kind: ColumnKind;
  null_frac: number | null;
  n_unique_est: number | null;
}

export interface DescribeResult {
  ok: true;
  version: string;
  frameKind:
    | 'pandas'
    | 'polars'
    | 'narwhals'
    | 'pyarrow'
    | 'duckdb'
    | 'numpy'
    | 'r.data.frame'
    | 'r.tibble'
    | 'r.data.table'
    | 'r.matrix'
    | string;
  nRows: number;
  nCols: number;
  columns: ColumnInfo[];
  deps: Record<string, boolean>;
  /** The Rust core: loaded, or why not (numpy is used then). */
  native?: { available: boolean; version?: string; target?: string; reason?: string };
}

export interface PrepareOptions {
  features: number[];
  samplePct: number;
  /** Z-score the columns: always, never, or 'auto' (unless the columns already share one scale). */
  standardize: boolean | 'auto';
  pca: boolean;
  pcaDims: number;
  nanPolicy: 'drop' | 'impute';
  seed: number;
  maxAnchors: number;
  anchorBudget: number;
  /** When set, use these columns as x/y[/z] layout coordinates instead of running UMAP. */
  coordsColumns?: { x: number; y: number; z?: number } | null;
}

export interface PrepareResult {
  nRows: number;
  nSampled: number;
  nKept: number;
  nDropped: number;
  dims: number;
  inputDims: number;
  nAnchors: number;
  needsProjection: boolean;
  explainedVariance: number[] | null;
  featuresBytes: number;
  /** Whether the kernel z-scored the columns (resolves standardize: 'auto'). */
  standardized?: boolean;
  /** True when layout comes from precomputed coordinate columns (no UMAP). */
  coordsMode?: boolean;
}

export interface KernelOutput {
  kind: 'anchors' | 'anchorPos' | 'xy' | 'overlayXy';
  file: string;
  dtype: 'f32' | 'u16' | 'u32';
  shape: number[];
  offset?: number;
  /** Overlay layer id; present when kind === 'overlayXy'. */
  layerId?: string;
}

/** Typed result shapes per task name. */
export interface PrepareTaskResult extends PrepareResult {
  traceback?: string;
}
export interface ProjectTaskResult {
  nRows: number;
  seconds: number;
  backend?: 'rust' | 'numpy';
  traceback?: string;
}
export interface OverlayPrepareTaskResult {
  layerId: string;
  nRows: number;
  nKept: number;
  dims: number;
  traceback?: string;
}
/** Minimal shape for error/traceback extraction across all tasks. */
export interface ErrorTaskResult {
  traceback?: string;
}

export interface JobStatus {
  ok: true;
  jobId: string;
  task: string;
  stage: string;
  progress: number;
  message: string;
  error: string | null;
  /** M8: typed unknown — callers cast to the per-task type or use task-result helpers. */
  result: unknown;
  outputs: KernelOutput[];
  elapsed: number;
  stale: boolean;
}

export interface FileRef {
  uri: string;
  dtype: 'f32' | 'u16' | 'u32';
  shape: number[];
  offset?: number;
}

export interface NumericColorMeta {
  kind: 'numeric';
  dtype: string;
  isDatetime: boolean;
  min?: number;
  q02?: number;
  median?: number;
  q98?: number;
  max?: number;
  nullCount: number;
}

export interface CategoricalColorMeta {
  kind: 'categorical';
  dtype: string;
  categories: string[];
  counts: number[];
  otherCount: number;
  nullCount: number;
  nUnique: number;
}

export type ColorMeta = NumericColorMeta | CategoricalColorMeta;

/** Exact UMAP on all prepared rows in the kernel. */
export type ExactEngine = 'umap-learn' | 'polars-umap';

/** Metadata for a size-by-column attribute. */
export interface SizeMeta {
  kind: 'numeric';
  min: number;
  /** 1st percentile (used as low clamp). */
  q01: number;
  /** 99th percentile (used as high clamp). */
  q99: number;
  max: number;
  nullCount: number;
}

/** Pre-computed histogram bins for a numeric or date column. */
export interface HistogramData {
  /** n+1 bin edges (uniform or date-aware). */
  edges: number[];
  /** n bin counts (all prepared rows, before filter). */
  counts: number[];
  /** True when the column is a datetime (edges are ms since epoch). */
  isDatetime: boolean;
}

export interface UmapParams {
  nNeighbors: number;
  minDist: number;
  spread: number;
  metric: 'euclidean' | 'cosine';
  nEpochs: number;
  seed: number;
  repulsionStrength: number;
  negativeSampleRate: number;
  learningRate: number;
}

/** Navigation / input settings. */
export interface NavigationSettings {
  /** Navigation interaction preset. */
  preset: 'dataMap' | 'molecular' | 'cad' | 'design';
  /** What scroll gesture does (zoom vs pan). */
  scrollGesture: 'zoom' | 'pan';
  /** Zoom toward the cursor position when true. */
  zoomToCursor: boolean;
  /** Reverse the scroll-to-zoom direction. */
  invertZoom: boolean;
  /** Treat Alt+left-drag as middle-button drag (emulates three-button mouse). */
  emulateMiddleButton: boolean;
}

export interface Settings {
  maxAnchors: number;
  maxAnchorsCpu: number;
  useWebGpu: boolean;
  anchorBudget: number;
  defaultSamplePct: number;
  pcaEnabled: boolean;
  /** Turn PCA on by default when more than this many feature columns are selected (0 = never). */
  pcaAutoColumns: number;
  pcaDims: number;
  /** Use the Rust core for placing rows when available. */
  nativeCore: boolean;
  /** Maximum rows to collect from a lazy frame (polars LazyFrame, DuckDB relation, etc.). */
  maxLazyRows: number;
  /** Memory budget (MB) for the nearest-anchor neighbour cache. */
  neighborCacheMB: number;
  /** Navigation / input settings. */
  nav: NavigationSettings;
  /**
   * Kernel engine suggestion on CPU-only machines (no WebGPU).
   * - `auto` (default): show a one-time host notification offering to switch to kernel-anchors.
   * - `kernel`: always use kernel-anchors when WebGPU is absent and the kernel supports it.
   * - `browser`: never switch; ignore absence of WebGPU.
   */
  cpuEngine: 'auto' | 'browser' | 'kernel';
}

/** How selected rows differ from all prepared rows (kernel compare_selection). */
export interface SelectionComparison {
  selected: number;
  total: number;
  /** True when the statistics come from a subsample. */
  sampled: boolean;
  /** Largest standardized mean differences, (mean selected − mean all) / std all. */
  numeric: { column: string; isDatetime: boolean; meanSelected: number; meanAll: number; effect: number }[];
  /** Most over-represented categorical values (share in the selection vs. in all rows). */
  categorical: { column: string; value: string; shareSelected: number; shareAll: number; effect: number }[];
}

/** Text labels on the map (Annotate → Labels). */
export interface LabelOptions {
  /** Column whose values label the map, or null for no labels. */
  column: number | null;
  /**
   * Where labels go: 'peak' (one per group at its densest spot), 'medoid' (one per group at
   * its medoid, as DataMapPlot), or 'regions' (one per separate region of a group, so a
   * label can repeat).
   */
  placement?: 'peak' | 'medoid' | 'regions';
  /** 'regions': at most this many labels per group. */
  maxPerGroup?: number;
  /** 'regions': a further region needs at least this share (0-1) of its group's points. */
  minRegionShare?: number;
  /** At most this many labels in total, largest first (0: no limit). */
  maxLabels?: number;
  /** Font size range in pixels; size grows with the square root of the group size. */
  minSize: number;
  maxSize: number;
  /** Color the label text like the points when labels and colors use the same column. */
  colorText: boolean;
  /** Label automatic clusters of the layout instead of a column. */
  clusters: boolean;
  /** Cluster detail, 1 (fewer, larger clusters) to 5 (more, smaller ones). */
  detail: number;
  /** Cluster names: numbers, distinguishing features (kernel), or the most common value of a column. */
  nameBy: 'number' | 'features' | number;
  /** Draw cluster outlines. */
  outlines: boolean;
  /**
   * Outline style for group boundaries.
   * 'hull' = convex hull polygon (2D only, default).
   * 'box'  = axis-aligned bounding box (2D and 3D).
   * In 3D the box is the only option (hulls are 2D-only).
   */
  outlineStyle?: 'hull' | 'box';

  // ---- Label typography ----
  /** Font family name, or '' / undefined to use the editor font. */
  fontFamily?: string;
  /** Base font weight (100–900). Default 600. */
  fontWeight?: number;
  /** Font weight for the smallest-group label (variable-weight "light" end). */
  minFontWeight?: number;
  /** Font weight for the largest-group label (variable-weight "bold" end). */
  maxFontWeight?: number;
  /** Label wrap width in approximate characters (0 = no wrap). */
  wrapWidth?: number;
  /** Line height multiplier for multi-line labels. */
  lineSpacing?: number;
  /** Halo/outline width (0–20). */
  haloWidth?: number;
  /** Halo/outline color as a CSS color string; '' = auto (matches plot background). */
  haloColor?: string;
  /** Letter case: 'asis' keeps the original text, 'upper' applies UPPERCASE. */
  textCase?: 'asis' | 'upper';

  // ---- Draggable labels ----
  /**
   * Map-coordinate (world) offsets from each label's automatic position, keyed by group name.
   * Stored in world units so they stay correct under pan, zoom, rotation and in 3D.
   * Legacy screen-pixel offsets (from earlier saves) are reset on load when dragOffsetsVersion is absent.
   */
  dragOffsets?: Record<string, [number, number]>;
  /**
   * When present and equal to 'v2map', dragOffsets are in map coordinates (world units).
   * Absent in legacy saves using screen pixels — reset to {} on load.
   */
  dragOffsetsVersion?: 'v2map';

  // ---- Multi-level labels ----
  /** Second (finer) label column for column labels; enables two-level labels. */
  fineColumn?: number | null;
  /** Enable multi-level clustering (coarse + fine) for cluster labels. */
  multiLevel?: boolean;

  // ---- Highlighted label badges ----
  /** Group names to show as filled badges (cluster color background, white bold text). */
  highlightGroups?: string[];

  // ---- Labels around the map ----
  /** Where to place labels: 'over' (default, inside the cloud) or 'around' (outside with leader lines). */
  labelStyle?: 'over' | 'around';
  /** Leader line style for around-the-map labels. */
  leaderStyle?: 'straight' | 'curved' | 'wedge';
  /** Leader line color: 'cluster' matches the group color, 'grey' is a neutral grey. */
  leaderColor?: 'cluster' | 'grey';
  /** Leader line width in CSS pixels. */
  leaderWidth?: number;
  /**
   * Frozen around-the-map layout: when set, the around-label overlay uses these absolute
   * world positions instead of the auto-computed ring positions (freeze layout).
   * Keyed by group name; value is [worldX, worldY].
   */
  frozenAroundLayout?: Record<string, [number, number]>;

  // ---- Scale text with zoom ----
  /**
   * When true, label text scales with zoom (sizeUnits: 'common'), giving figure-like behaviour.
   * Default: false (pixel-size labels are readable at every zoom level, like online maps).
   */
  scaleTextWithZoom?: boolean;
}

/** Tooltip/hover settings (Explore → Tooltip section). */
export interface TooltipOptions {
  /** Column index used as the tooltip title, or null for none. Auto-detected when undefined. */
  titleColumn: number | null | undefined;
  /** Which columns to show in the tooltip fields table. */
  fieldMode: 'none' | 'chosen' | 'all';
  /** Chosen column indices when fieldMode === 'chosen'. */
  fieldColumns: number[];
  /** Column index whose values are URLs/mailto links, or null. Auto-detected when undefined. */
  linkColumn: number | null | undefined;
  /** Column index whose values are image URLs or paths, or null. Auto-detected when undefined. */
  imageUrlColumn: number | null | undefined;
}

/** Title / subtitle / logo overlay options. */
export interface TitleOptions {
  title: string;
  subtitle: string;
  /** Font family name passed to ensureFont(); '' uses the editor font. */
  fontFamily: string;
  /** Title font size in CSS pixels. */
  fontSize: number;
  /** CSS color string; '' follows the theme foreground. */
  color: string;
  /** Logo as a data: URL or empty string. */
  logoData: string;
  /** Logo width in CSS pixels; 0 = auto (48 px). */
  logoWidth: number;
}

/** A single point annotation. */
export interface AnnotationData {
  /** Stable unique id. */
  id: string;
  /** Key by which this annotation is looked up after sorting/filtering.
   *  Row index as a string, or the value of the chosen ID column. */
  rowKey: string;
  /** Original DataFrame row index. */
  row: number;
  /** Text to show in the callout (empty = image annotation). */
  text: string;
  /** Visual style: plain | badge (coloured like the point) | image. */
  style: 'plain' | 'badge' | 'image';
  /** World x coordinate of the annotated point (from the layout at creation time). */
  worldX: number;
  /** World y coordinate of the annotated point. */
  worldY: number;
  /** World z coordinate of the annotated point (3D mode only; absent or 0 in 2D). */
  worldZ?: number;
  /**
   * Map-coordinate (world-unit) x offset from the annotated point to the callout box anchor.
   * Box position = projectWorld(worldX + offsetX, worldY + offsetY).
   * Legacy saves (offsetVersion absent) used screen pixels — reset on load.
   */
  offsetX: number;
  /**
   * Map-coordinate (world-unit) y offset from the annotated point to the callout box anchor.
   * World y is up, so a positive offsetY moves the box upward on screen.
   */
  offsetY: number;
  /**
   * When present and equal to 'v2map', offsetX/Y are in map coordinates.
   * Absent in legacy saves that used screen pixels — reset to default on load.
   */
  offsetVersion?: 'v2map';
  /** Point's color as an rgba() string (used for badge style). */
  color?: string;
  /** Pixel values for image-style annotations — stored so they survive reload without the kernel. */
  imagePixels?: (number | null)[] | null;
  /** Image shape [width, height] in pixels (from atlas.imageShape at creation time). */
  imageShape?: [number, number] | null;
  /** Data-URL thumbnail for image-URL annotations (base64 PNG; '' = not yet fetched). */
  imageDataUrl?: string;
  /**
   * When true, the callout box is clamped to within 200 px of the annotated point
   * on screen. Useful when zoomed far out so the box doesn't float too far from its point.
   */
  clampToAnchor?: boolean;
}

/** Persisted in the webview state so tabs can be restored after a reload. */
export interface PanelState {
  variable: string;
  sessionId: string;
  languageId: string;
  /** Notebook the session belonged to, if any: after a restart Atlas prefers that notebook's session. */
  notebookUri?: string;
  prepare?: PrepareOptions;
  umap?: UmapParams;
  /** Refine placed rows after placing them by their nearest anchors (default: true). */
  refinePlacement?: boolean;
  /** Output dimensionality of the UMAP layout: 2 (default) or 3 (T2). */
  dims?: 2 | 3;
  /** Layout mode: 'umap' (default) or 'columns' (precomputed coordinate columns). */
  layoutMode?: 'umap' | 'columns';
  /** Compute engine chosen for this panel; restored on panel reopen. */
  computeMode?: string;
  colorColumn?: number | null;
  view?: {
    pointSize: number;
    opacity: number;
    mode: 'points' | 'density';
    colormap: string;
    background?: string;
    images?: boolean;
    imageWidth?: number;
    imageInvert?: boolean | 'auto';
    palette?: 'map' | 'tableau' | 'cvd';
    showPoints?: boolean;
    // Density halo / glow
    glow?: boolean;
    glowStrength?: number;
    glowRadius?: number;
    // 3D view options
    show3DDataBox?: boolean;
    show3DFloorGrid?: boolean;
    show3DGizmo?: boolean;
    orthographic3D?: boolean;
    depthFade?: boolean;
    /** User's chosen color range mode: 'robust' = percentile [q02, q98] (default); 'full' = [min, max]. */
    colorRangeMode?: 'robust' | 'full';
  };
  labels?: LabelOptions;
  /** Sidebar tab, collapsed sections, sidebar width, and rows-panel / lasso state. */
  ui?: {
    tab?: 'layout' | 'map' | 'explore' | 'annotate' | 'export';
    closed?: string[];
    sidebarWidth?: number;
    quickPanelCollapsed?: boolean;
    rowsPanelHeight?: number;
    rowsPanelCollapsed?: boolean;
    lassoMode?: 'replace' | 'add' | 'remove' | 'intersect';
  };
  /** Tooltip settings. */
  tooltip?: TooltipOptions;
  /** Hidden category indices for legend toggles. Keyed by color column index. */
  hiddenCategories?: Record<number, number[]>;
  /** Whether images from URLs are allowed: 'always', 'never', or 'ask' (default). */
  loadImagesFromUrls?: 'always' | 'never' | 'ask';
  /** Title / subtitle / logo overlay. */
  titleOverlay?: TitleOptions;
  /** Point annotations keyed by annotation id. */
  annotations?: Record<string, AnnotationData>;
  /** Column index used as the annotation ID key; null = use row index. */
  annotateIdColumn?: number | null;
  /** True when coloring by automatic cluster codes. */
  colorByCluster?: boolean;
  /** Column index used for size-by-column, or null for uniform size. */
  sizeColumn?: number | null;
  /** Active histogram brush range for the filter: [lo, hi] of the column value. */
  histFilter?: { column: number; range: [number, number] } | null;
  /** Point-layer visibility and display overrides. */
  layers?: {
    id: string;
    kind: 'base' | 'overlay-frame';
    name: string;
    visible: boolean;
    opacity: number;
    blending: 'normal' | 'additive';
    order: number;
  }[];
  /** 2D map rotation angle in degrees. 0 = north-up. */
  rotation2D?: number;
  /** Shapes on the map.  Versioned JSON.  Stored as a plain object so the
   *  panel serialiser can include it without importing the shapes module. */
  shapes?: unknown;
  /** Brush tool class names. */
  brushClasses?: string[];
  /** Time-slider animation options. */
  animate?: AnimateOptions;
  /** Tracks options. */
  tracks?: TracksOptions;
  /** Grid mode (small multiples) configuration. */
  grid?: {
    enabled: boolean;
    layout: '1x2' | '2x2' | '2x3' | '3x3';
    panels: { colorColumn: number | null; title: string | null }[];
  };
  /**
   * Named selections (M2).  Each entry stores a base64-encoded packed-bits mask
   * (1 bit per kept row, least-significant-first) together with a prepare signature
   * that ties it to a specific preparation of the data.
   */
  selections?: Array<{
    id: number;
    name: string;
    count: number;
    /** Base64-encoded packed-bits mask. */
    encoded: string;
    /** Signature from prepareSignature(); stale when it differs from the current one. */
    signature: string;
  }>;
}

/** A user-overridden keybinding from keybindings.json. */
export interface UserKeybinding {
  /** VS Code command id (e.g. 'positronAtlas.nav.view.reset'). */
  command: string;
  /** Key chord string as it appears in keybindings.json (e.g. 'ctrl+r'). */
  key: string;
}

export type ToWebview =
  | {
      type: 'init';
      variable: string;
      sessionId: string;
      notebookUri?: string;
      /** Language of the kernel session: 'python' | 'r'. Defaults to 'python' when absent. */
      languageId?: string;
      describe: DescribeResult;
      settings: Settings;
      state?: PanelState;
      /** Host OS: 'darwin' | 'win32' | 'linux'. Used by the controls cheat sheet for key notation. */
      platform: string;
      /** Atlas keybindings from the user's keybindings.json, or null when unavailable. */
      userKeybindings: UserKeybinding[] | null;
      /** True on first run (before globalState 'atlasHintShownV1' is set). */
      showHint?: boolean;
      /**
       * Capability set reported by the kernel helper.
       * Present only when the helper exposes a `capabilities()` function.
       * Names the functions the kernel supports; callers check for specific entries.
       */
      capabilities?: { functions: string[] };
    }
  | { type: 'status'; task: string; status: JobStatus }
  | { type: 'prepared'; result: PrepareResult; anchors: FileRef; anchorPos: FileRef }
  | { type: 'xyChunk'; file: FileRef; total: number; layerId?: string }
  | { type: 'projected'; seconds: number; exact?: boolean; backend?: 'rust' | 'numpy' }
  | { type: 'colors'; column: number; file: FileRef; meta: ColorMeta; length: number }
  | { type: 'labelCodes'; column: number; file: FileRef; meta: ColorMeta; length: number; purpose?: 'labels' | 'names' }
  /** Size-by-column values: float32 per kept row. */
  | { type: 'sizes'; column: number; file: FileRef; meta: SizeMeta }
  /** Raw float32 column values for histogram filter. */
  | { type: 'histValues'; column: number; file: FileRef }
  /** Pre-computed histogram bins for a column. */
  | { type: 'histogram'; column: number; data: HistogramData }
  /** Anchor XY from kernel polars-umap: float32[nAnchors*2]. */
  | { type: 'anchorXY'; file: FileRef; seconds: number }
  /**
   * Host response to a `cpuEngineSuggest` request: the user's choice from the
   * information notification (or 'cancel' if globalState already has 'never').
   */
  | { type: 'cpuEngineChoice'; choice: 'kernel' | 'cancel' | 'never' }
  | { type: 'groupNames'; seq: number; names: string[] }
  | { type: 'labelsWritten'; variable: string; column: string; rows: number; describe: DescribeResult }
  | { type: 'comparison'; seq: number; result: SelectionComparison }
  | { type: 'selectionFrame'; variable: string; rows: number; overlayFrames?: { variable: string; rows: number }[] }
  | { type: 'row'; i: number; row: number; values: [string, string][]; image?: (number | null)[] }
  | {
      type: 'rows';
      seq: number;
      values: Record<number, [string, string][]>;
      images?: Record<number, (number | null)[]>;
      /** Each row's label in the DataFrame, as the Data Explorer shows it (index label or row number). */
      labels?: Record<number, string>;
    }
  | { type: 'texts'; column: number; uri: string; offsetsUri: string; count: number }
  | { type: 'imageUri'; row: number; uri: string }
  | { type: 'imagePermission'; granted: boolean }
  | { type: 'error'; message: string; detail?: string; fatal?: boolean; kind?: ErrorKind }
  | { type: 'coordsAdded'; variable: string; columns: string[] }
  | { type: 'estimate'; seconds: number; rows: number }
  /** Font plumbing responses. */
  | { type: 'fontReady'; seq: number; family: string; css: string }
  | { type: 'fontError'; seq: number; family: string; message: string }
  | {
      type: 'fontCatalog';
      /** All known font families: bundled ones first, then Google Fonts. */
      families: FontCatalogEntry[];
    }
  /** Search results: kept-row indices that match the query. */
  | { type: 'searchResults'; column: number; query: string; file: FileRef; count: number }
  /** Search returned no matches. */
  | { type: 'searchEmpty'; column: number; query: string }
  /** Forward a navigation command to the webview. */
  | { type: 'command'; id: string }
  /** Navigation settings changed. */
  | { type: 'settingsChanged'; nav: NavigationSettings }
  /** DataMapPlot export saved to a file. */
  | { type: 'datamapplotSaved'; path: string }
  /** HTML export saved to a file (X2). path = '' on harness (written to job dir). */
  | { type: 'htmlExportSaved'; path: string }
  /**
   * A command from the Python API.
   * The webview applies it and replies with `apiReply` (ToHost).
   * Valid command names: 'colorBy', 'labelBy', 'setDims', 'annotate', 'savePng', 'saveHtml', 'close'.
   */
  | {
      type: 'apiCommand';
      commandId: string;
      name: string;
      args: Record<string, unknown>;
    }
  /**
   * Sent by the host in response to `exportHtml` (X2).
   * Contains kernel-fetched text and the URI the webview should fetch for the viewer bundle.
   */
  /** Overlay prepare completed (kernel applied transforms; host can now call project_overlay). */
  | { type: 'overlayPrepared'; layerId: string; variable: string; nRows: number; nKept: number; dims: number }
  /** Overlay layer removed from the kernel job. */
  | { type: 'overlayRemoved'; layerId: string }
  /** Row values fetched from an overlay layer for hover/pin cards. */
  | { type: 'overlayRows'; seq: number; layerId: string; values: Record<number, [string, string][]> }
  /** u16 category codes + category names for symbol-by-column. */
  | { type: 'symbolCodes'; column: number; file: FileRef; categories: string[] }
  /** Column descriptions for an overlay variable. */
  | { type: 'overlayDescribe'; layerId: string; columns: ColumnInfo[] }
  /** Position indices in the overlay that match a search query. */
  | { type: 'searchOverlayResults'; layerId: string; query: string; file: FileRef; count: number }
  /** Overlay search returned no matches. */
  | { type: 'searchOverlayEmpty'; layerId: string; query: string }
  /** Float32 column values for histogram filter on an overlay layer. */
  | { type: 'histValuesOverlay'; layerId: string; column: number; file: FileRef }
  | {
      type: 'exportHtmlAssembly';
      /**
       * URI for the viewer JS bundle.
       * In Positron this is a vscode-resource: URI; in the harness it is `/viewer-dist/viewer.js`.
       */
      viewerJsUri: string;
      /** Concatenated UTF-8 text for all tooltip columns (or null when no text requested). */
      textUtf8: Uint8Array | null;
      /** u32[(nPoints+1)*nCols] offsets into textUtf8 (or null). */
      textOffsets: Uint32Array | null;
    }
  // ---- Neighbors / sort-rows responses (host → webview) ---------------------
  /**
   * k nearest kept-row indices and their distances, sorted ascending.
   * Returned in response to `neighbors` (ToHost).
   * On kernel failure `ok` is false and `error` carries the message.
   */
  | { type: 'neighborsResult'; seq: number; ok: true; indices: number[]; distances: number[] }
  | { type: 'neighborsResult'; seq: number; ok: false; error: string }
  /**
   * Sorted kept-row indices written to a uint32 LE file.
   * Returned in response to `sortRows` (ToHost).
   * On kernel failure `ok` is false and `error` carries the message.
   */
  | { type: 'sortRowsResult'; seq: number; ok: true; file: FileRef; total: number }
  | { type: 'sortRowsResult'; seq: number; ok: false; error: string }
  // ---- Animate responses (host → webview) ------------------------------------
  /** Normalised float32 values for the animate filter column, plus min/max. */
  | { type: 'timeValues'; column: number; file: FileRef; min: number; max: number; length: number }
  /** Tracks binary files result. */
  | { type: 'tracks'; result: TracksResult }
  /** Video file was saved. */
  | { type: 'videoSaved'; path: string };

/** Reply sent by the webview after applying a Python API command. */
export interface ApiReplyMsg {
  type: 'apiReply';
  commandId: string;
  ok: boolean;
  error?: string;
  /** PNG bytes for savePng commands. */
  bytes?: Uint8Array;
}

// ---- Animate by column -------------------------------------------

/** Options for the "Animate by" time slider. */
export interface AnimateOptions {
  /** Column index to animate by, or null when not set. */
  column: number | null;
  /** Normalised [0, 1] position of the leading edge of the animation window. */
  windowPos: number;
  /** Normalised [0, 1] width of the animation window. */
  windowSize: number;
  /** Playback speed (window lengths per second). */
  speed: number;
  /** Loop when the window reaches the end. */
  loop: boolean;
}

// ---- Tracks and vectors -------------------------------------------

/** Options for the "Connect rows by" (tracks) feature. */
export interface TracksOptions {
  /** Column index used as the track ID, or null when not set. */
  idColumn: number | null;
  /** Column index used to order points within each track, or null. */
  timeColumn: number | null;
  /** How to colour track lines. */
  colorBy: 'id' | 'time';
  /** Fade the track from dim (early) to bright (late). */
  fadingTail: boolean;
}

/** Binary files produced by the kernel `tracks` task. */
export interface TracksResult {
  /** f32 file: interleaved x,y (2D) or x,y,z (3D) per point. */
  xyFile: FileRef;
  /** u32 file: start index per track (into the flat xy/time/id arrays). */
  startsFile: FileRef;
  /** u32 file: point count per track. */
  lengthsFile: FileRef;
  /** f32 file: normalised time value per point (0–1). */
  timeFile: FileRef;
  /** u16 file: numeric track-id index per point (index into idCategories). */
  idFile: FileRef;
  /** Flat RGBA color per track (nTracks * 4 bytes), from a qualitative palette. */
  idColors: number[];
  /** Number of distinct tracks. */
  nTracks: number;
  /** Total number of points across all tracks. */
  nPoints: number;
  /** Position dimensionality: 2 (2D layout) or 3 (3D layout). */
  nd: 2 | 3;
}

/** Options for video export. */
export interface VideoExportOptions {
  /** Export mode: time animation, 3D turntable, or UMAP converging. */
  mode: 'time' | 'turntable' | 'umap';
  widthPx: number;
  heightPx: number;
  fps: number;
  /** Recording duration in seconds (default 3). */
  durationSecs?: number;
}

/** Entry in the font catalogue sent to the webview. */
export interface FontCatalogEntry {
  family: string;
  category: 'Serif' | 'Sans Serif' | 'Display' | 'Handwriting' | 'Monospace';
  /** Available weights (static) or weight range (variable). */
  weights: number[] | string;
  /** Where the font file comes from. */
  source: 'bundled' | 'cached' | 'google';
}

export type ToHost =
  | { type: 'ready' }
  | { type: 'prepare'; options: PrepareOptions }
  | { type: 'estimate' }
  | {
      type: 'project';
      anchorXY: Uint8Array /* little-endian float32 */;
      metric: 'euclidean' | 'cosine';
      seed: number;
      dims?: 2 | 3;
      /** Refine the placed rows with UMAP's optimizer (anchors fixed), for this curve. */
      refine?: { minDist: number; spread: number };
    }
  | { type: 'exact'; params: UmapParams; engine: ExactEngine; dims?: 2 | 3 }
  | { type: 'colors'; column: number; forceCategorical?: boolean }
  | { type: 'labelCodes'; column: number; maxCategories: number; purpose?: 'labels' | 'names' }
  /** Request float32 size values for a column. */
  | { type: 'sizes'; column: number }
  /** Request float32 column values for the histogram filter. */
  | { type: 'histValues'; column: number }
  /** Request a histogram for a numeric/date column. */
  | { type: 'histogram'; column: number; nBins?: number }
  /** Request anchor-only UMAP via polars-umap in the kernel. */
  | { type: 'anchorUmap'; params: UmapParams; dims?: 2 | 3 }
  | {
      type: 'describeGroups';
      seq: number;
      codes: Uint8Array /* uint16 per prepared row */;
      k: number;
      columns: number[];
    }
  | {
      type: 'writeLabels';
      /** Uint8Array of uint16 per prepared row: i < names.length writes names[i]. */
      codes: Uint8Array;
      names: string[];
      column: string;
      /** Keep the current value of rows without a name (else: missing). */
      keepOthers: boolean;
      /** What is written, for the confirmation (e.g. 'Tag 1,234 rows as "outliers"'). */
      description: string;
    }
  | {
      type: 'compareSelection';
      seq: number;
      /** Selection mask (packed bits, least-significant-first). */
      mask: BitMask;
      /**
       * When present, compare the selection against this baseline mask instead of all rows.
       * Used by M2.2 "Compare A with B" (compare one saved selection against another).
       */
      baseline?: BitMask;
    }
  | {
      type: 'selectionFrame';
      mask: BitMask /* packed bits over base rows */;
      /** Per-overlay-layer selection masks (packed bits over overlay rows). */
      overlayMasks?: { layerId: string; variable: string; mask: BitMask }[];
      /** Name for the new variable (made unique by the kernel); default `<variable>_selection`. */
      baseName?: string;
    }
  | { type: 'row'; i: number; imageColumns?: number[] }
  | { type: 'rows'; seq: number; indices: number[]; columns?: number[]; imageColumns?: number[] }
  | { type: 'texts'; column: number; maxChars: number }
  | { type: 'openLink'; url: string }
  /** Execute a VS Code command from the webview (e.g. links in the controls cheat sheet). */
  | { type: 'openCommand'; command: string; args?: unknown[] }
  | {
      type: 'image';
      row: number;
      src: string /** The user's current "Load images" choice. */;
      permission?: 'always' | 'never' | 'ask';
    }
  | { type: 'cancel' }
  | { type: 'addCoordinates'; anchorXY: Uint8Array | null /* float32 */; useProjection: boolean; dims?: 2 | 3 }
  | { type: 'reload' }
  | { type: 'savePng'; bytes: Uint8Array }
  | { type: 'copyText'; text: string }
  | { type: 'state'; state: PanelState }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  /** Font plumbing requests. */
  | { type: 'fontRequest'; seq: number; family: string; weights?: number[]; scripts?: string[] }
  | { type: 'fontCatalog' }
  /** Full-screen toggle (N5 / F1). */
  | { type: 'fullscreen'; on: boolean }
  /** Search the title/chosen column for a substring. */
  | { type: 'search'; column: number; query: string; limit: number; regex?: boolean }
  /** Export the map as an interactive DataMapPlot HTML file. */
  | {
      type: 'exportDataMapPlot';
      labelColumn: number | null;
      titleColumn: number | null;
      title?: string;
      /** Raw XY coords from the browser UMAP (Float32, 2 per kept row). */
      anchorXY?: Uint8Array;
      /** Category → hex color when colorColumn === labelColumn (categorical). */
      labelColorMap?: Record<string, string>;
    }
  /**
   * Export the map as a self-contained HTML file (X2).
   *
   * Visual arrays stay in the webview; only metadata goes to the host so it can
   * fetch kernel text and return a viewer-bundle URI.  The host responds with
   * `exportHtmlAssembly` (ToWebview), and the webview assembles + posts back
   * `exportHtmlReady` with the final bytes.
   */
  | {
      type: 'exportHtml';
      /** Number of data points (used for text fetch). */
      nPoints: number;
      /** DataFrame variable name (for the save-dialog default path). */
      variable: string;
      /** Columns to embed as tooltip text (index + display name). */
      tooltipColumns: { index: number; name: string; isLink?: boolean; isTitle?: boolean }[];
      /** Max characters per tooltip cell. */
      maxChars: number;
      /** Sampling info for the blob header. */
      samplePct: number;
      total: number;
      sampled: number;
    }
  // ---- Time slider -----------------------------------------------
  /** Request normalised float32 column values for the animate filter. */
  | { type: 'timeValues'; column: number }
  /** Request tracks (group-by-ID, sort-by-time, 5 binary files).
   * anchorXY is included so the kernel can use it when job.xy is not set
   * (e.g. browser-side UMAP with needsProjection=false). */
  | { type: 'tracks'; idColumn: number; timeColumn: number; nd: 2 | 3; anchorXY?: Uint8Array | string }
  /** Save a video clip to a .webm file. */
  | { type: 'saveVideo'; bytes: Uint8Array /* WebM */; filename: string }
  /**
   * Sent by the webview once the HTML bytes are assembled (X2).
   * The host writes these bytes to the file chosen in the save dialog.
   */
  | {
      type: 'exportHtmlReady';
      /** Complete HTML file as UTF-8 bytes. */
      htmlBytes: Uint8Array;
    }
  /** Webview gained keyboard focus: host sets positronAtlas.webviewFocused context. */
  | { type: 'webviewFocused' }
  /** Webview lost keyboard focus: host clears positronAtlas.webviewFocused context. */
  | { type: 'webviewBlurred' }
  /** Notify host that nav preset changed (for positronAtlas.navPreset context key). */
  | { type: 'navPresetChanged'; preset: string }
  /**
   * Notify host that the active annotate sub-tool changed.
   * Host sets positronAtlas.annotateTool context key so that [ / ] dispatch
   * brush size instead of rotation when the brush is active.
   * tool = null means the annotate sub-tool is inactive.
   */
  | { type: 'annotateToolChanged'; tool: 'brush' | 'shapes' | null }
  /** Notify host that animate values loaded/cleared (for positronAtlas.animating context key). */
  | { type: 'animatingChanged'; animating: boolean }
  /** User dismissed the first-run hint; host persists atlasHintShownV1 to globalState. */
  | { type: 'hintSeen' }
  /**
   * Webview asks the host to show the one-time CPU-engine suggestion notification.
   * Sent at most once per panel life when cpuEngine=auto, GPU is absent, and the
   * kernel reports a supported engine (polars_umap or uwot).
   */
  | { type: 'cpuEngineSuggest' }
  /**
   * Reply from the webview after applying a Python API command.
   * The command ID matches the one sent in the `apiCommand` ToWebview message.
   */
  | ApiReplyMsg
  /**
   * Sent by the webview when the selection changes so the host can
   * forward it to the Python kernel handle via comm.
   * mask = null means the selection was cleared.
   */
  | {
      type: 'selectionChanged';
      /** Packed bits (uint8), one bit per kept row, LSB first. Null when cleared. */
      mask: BitMask | null;
      /** Number of kept/prepared rows (determines valid bit range). */
      nKept: number;
    }
  /** Apply base-job transforms to overlay variable; kernel calls prepare_overlay. */
  | { type: 'prepareOverlay'; layerId: string; variable: string }
  /** Place overlay rows via anchor index after prepareOverlay succeeds. */
  | { type: 'projectOverlay'; layerId: string; metric: 'euclidean' | 'cosine'; seed: number }
  /** Remove an overlay layer from the kernel job and the layer list. */
  | { type: 'removeOverlay'; layerId: string }
  /** Fetch row values from an overlay layer for hover/pin cards. */
  | { type: 'overlayRows'; layerId: string; seq: number; indices: number[]; columns?: number[] }
  /** Request u16 category codes for a column (≤8 categories → symbol shapes). */
  | { type: 'symbolCodes'; column: number }
  /** Get column descriptions for an overlay variable (for search/filter). */
  | { type: 'describeOverlay'; layerId: string }
  /** Search an overlay layer's column for a substring query. */
  | { type: 'searchOverlay'; layerId: string; column: number; query: string; limit: number }
  /** Request float32 column values for a histogram filter on an overlay layer. */
  | { type: 'histValuesOverlay'; layerId: string; column: number }
  /** Open the DataFrame picker so the user can choose a different variable. */
  | { type: 'openDataFrame' }
  /**
   * Find the k nearest kept rows to `row` in the prepared feature space.
   * The kernel replies with `neighborsResult` (ToWebview).
   */
  | { type: 'neighbors'; seq: number; row: number; k: number }
  /**
   * Sort the kept-row indices in `indicesFile` (or "all") by column `column`.
   * The kernel replies with `sortRowsResult` (ToWebview).
   */
  | { type: 'sortRows'; seq: number; indicesFile: string; column: number; descending: boolean };
