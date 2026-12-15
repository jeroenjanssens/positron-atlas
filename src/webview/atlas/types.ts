/**
 * Shared types, interfaces and constants for the Atlas module.
 * Imported by atlas.svelte.ts and all atlas/* sub-modules.
 */

export interface ViewOptions {
  pointSize: number;
  opacity: number;
  mode: 'points' | 'density';
  colormap: string;
  /** Plot background as a hex color; '' follows the theme's editor background. */
  background: string;
  /** Show each row as an image in the hover tooltip. */
  images: boolean;
  /** Image width in pixels; 0 = automatic (square). */
  imageWidth: number;
  /** Swap dark and light in the image thumbnails.
   *  false = off, true = always on, 'auto' = on only in dark VS Code themes. */
  imageInvert: boolean | 'auto';
  /** Points a filter removes (legend, histogram, time): 'hide' removes them, 'fade' draws them faintly. */
  hiddenPoints?: 'hide' | 'fade';
  /** 'fade': colour of the removed points as hex; '' keeps each point's own colour. */
  hiddenColor?: string;
  /** 'fade': their opacity, 0–1. */
  hiddenOpacity?: number;
  /** Categorical colors: 'map' follows the layout, 'tableau' is Tableau 20, 'cvd' is colour-vision-safer. */
  palette: 'map' | 'tableau' | 'cvd';
  /**
   * Whether the base point scatter is drawn.
   * When false, only glow, shadows, labels, outlines and overlay layers are rendered.
   * Hidden points are also not hoverable or lasso-selectable.
   * Absent or true = points shown (default).
   */
  showPoints?: boolean;
  // ---- Glow ----
  /** Show a blurred density halo around each cluster/category group. */
  glow?: boolean;
  /**
   * Glow rendering style.
   *   'sprites' – max-blended Gaussian sprites (default); even halo, density-invariant.
   *   'blur'    – GPU density accumulation + separable Gaussian blur; dense clusters
   *               produce a brighter halo than sparse ones (DataMapPlot-style).
   */
  glowStyle?: 'sprites' | 'blur';
  /** Glow opacity/strength, 0–1 (default 0.4). */
  glowStrength?: number;
  /** Glow blur radius in CSS pixels (default 40). */
  glowRadius?: number;

  // ---- Point shadows ----
  /** Draw a soft shadow under each point (second pass drawn before the base layer). */
  pointShadows?: boolean;
  /** Shadow peak opacity, 0–1 (default 0.35). */
  pointShadowOpacity?: number;
  /** Shadow softness: larger → wider, softer disc (1–5; default 2). */
  pointShadowSoftness?: number;

  // ---- 3D data-frame overlays ----
  /** Show a wireframe box around the entire 3D dataset as an orientation frame (default off). */
  show3DDataBox?: boolean;
  /** Show a floor grid at the bottom of the 3D data box. */
  show3DFloorGrid?: boolean;
  /** Show the X/Y/Z orientation gizmo in the bottom corner of the 3D data box. */
  show3DGizmo?: boolean;

  // ---- 3D view options ----
  /** Use orthographic (parallel) projection in 3D instead of perspective. Default false. */
  orthographic3D?: boolean;
  /**
   * Depth-fade strength, 0–1 (3D only).
   *   0   = off (no fading).
   *   1   = full fade (maximum effect, as the old boolean `depthFade: true`).
   * Replaces the old boolean `depthFade`. Absent or 0 = off.
   */
  depthFadeStrength?: number;
  /**
   * @deprecated Use `depthFadeStrength` instead.
   * Kept for backward-compatibility with saved maps: `true` migrates to depthFadeStrength=1,
   * `false`/absent migrates to depthFadeStrength=0.
   */
  depthFade?: boolean;
  /** User's chosen color range mode for numeric color scales.
   *  'robust' = percentile [q02, q98] (default); 'full' = [min, max]. */
  colorRangeMode?: 'robust' | 'full';
  /** Where neighbor lists measure distance: the prepared feature space (default) or the map. */
  neighborSpace?: 'features' | 'map';
}

export type Phase = 'loading' | 'preparing' | 'embedding' | 'ready' | 'error';

export type SidebarTab = 'layout' | 'explore' | 'annotate' | 'export';

/** Lasso selection mode: determines how a new lasso combines with the existing selection. */
export type LassoMode = 'replace' | 'add' | 'remove' | 'intersect';

export interface UiState {
  tab: SidebarTab;
  /** Ids of collapsed sidebar sections. */
  closed: string[];
  /** Sidebar width in pixels (240–560). Absent = use the default 300. */
  sidebarWidth?: number;
  /** Whether the map quick panel is collapsed. Absent = expanded (default). */
  quickPanelCollapsed?: boolean;
  /** Rows panel height in pixels. Absent = 30 % of window height. */
  rowsPanelHeight?: number;
  /** Whether the rows panel is collapsed. Absent = expanded (default). */
  rowsPanelCollapsed?: boolean;
  /** Lasso mode remembered per tab. Absent = replace (default). */
  lassoMode?: LassoMode;
}

/** Auto-place all rows after UMAP when the estimate is below this many seconds. */
export const AUTO_PROJECT_SECONDS = 20;

/** Most categories of a label column that get a label (the rest are not labeled). */
export const MAX_LABELS = 200;

/** Recompute label positions at most this often while the layout animates (ms). */
export const LABEL_INTERVAL_MS = 250;
