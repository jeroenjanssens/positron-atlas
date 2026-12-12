/**
 * Atlas initialisation: attach/destroy lifecycle and 'init' message handler.
 */

import type { Atlas } from '../atlas.svelte';
import type { DescribeResult, Settings, PanelState, ToWebview } from '../../shared/protocol';
import { DEFAULT_UMAP } from '../defaults';
import { DEFAULT_LABELS } from './labels-defaults';
import { runPrepare } from './prepare.svelte';
import { detectTitleColumn, detectLinkColumn, detectImageUrlColumn } from '../hover/texts';
import { detectCoordsColumns } from './coords';
import { restoreLayers } from './layers';
import { importShapesJson } from './shapes';
import { createGridState } from './grid';
import { depthFadeStrengthOf, plotBackground } from './render';
import { seedIdCounter } from './selections';
import { initFonts } from '../fonts';
import { ScatterRenderer } from '../render/renderer';
import { moveLabel, resetLabel } from './undo';
import { scheduleLabels } from './labels';
import { on3DViewChange } from './view3d';
import { createWorker } from './umap.svelte';
import { InputDispatcher } from '../input/dispatcher';
import { vscode } from '../vscode';
import { handleMessage } from './dispatch';
import { clearHistory } from './undo';
import { clearPendingNeighbors } from './neighbors';

/**
 * Resolve a raw saved tab value to a valid SidebarTab.
 * Migrates legacy 'map' → 'layout' (K2). Unknown values fall back to 'explore'.
 */
export function resolveTab(raw: string | undefined): import('../atlas/types').SidebarTab {
  const tab = raw === 'map' ? 'layout' : raw;
  return tab === 'layout' || tab === 'explore' || tab === 'annotate' || tab === 'export'
    ? tab
    : 'explore';
}

export function onInit(
  atlas: Atlas,
  d: DescribeResult,
  settings: Settings,
  variable: string,
  state?: PanelState,
): void {
  atlas.describe = d;
  atlas.settings = settings;
  atlas.variable = variable;
  // Restore the saved engine: kernel-anchors, or browser when the user chose it (exact modes are
  // ephemeral).
  // Then validate against available deps.
  if (state?.computeMode === 'kernel-anchors') {
    atlas.computeMode = 'kernel-anchors';
  } else if (state?.computeMode === 'browser') {
    atlas.computeMode = 'browser';
    atlas.computeModeChosen = true;
  }
  if (
    (atlas.computeMode === 'polars-umap' && !d.deps?.polars_umap) ||
    (atlas.computeMode === 'umap-learn' && !d.deps?.umap) ||
    (atlas.computeMode === 'kernel-anchors' && !hasDepsForKernel(d.deps))
  ) {
    atlas.computeMode = 'browser';
  }
  // cpuEngine=kernel: auto-select kernel-anchors when the browser UMAP would run on the CPU
  // (no WebGPU, or positronAtlas.useWebGpu is off) and the kernel has an engine.
  if (
    settings.cpuEngine === 'kernel' &&
    !atlas.computeModeChosen &&
    !useGpuFor(atlas, settings) &&
    hasDepsForKernel(d.deps) &&
    atlas.computeMode === 'browser'
  ) {
    atlas.computeMode = 'kernel-anchors';
  }
  atlas.dataVariable = '';
  atlas.error = null;
  const numeric = d.columns.filter((c) => c.kind === 'numeric' || c.kind === 'bool').map((c) => c.index);
  const valid = new Set(d.columns.map((c) => c.index));
  const saved = state?.prepare;
  // Restore layout mode and coord columns.
  if (state?.layoutMode === 'columns') {
    atlas.layoutMode = 'columns';
  } else {
    atlas.layoutMode = 'umap';
  }
  // Validate saved coordsColumns against current columns.
  let savedCoords = saved?.coordsColumns ?? null;
  if (savedCoords) {
    if (
      !valid.has(savedCoords.x) ||
      !valid.has(savedCoords.y) ||
      (savedCoords.z !== undefined && !valid.has(savedCoords.z))
    ) {
      savedCoords = null;
    }
  }
  // If in columns mode but no valid saved coords, auto-detect.
  if (atlas.layoutMode === 'columns' && !savedCoords) {
    savedCoords = detectCoordsColumns(d.columns);
    // If auto-detection fails, fall back to UMAP mode.
    if (!savedCoords) atlas.layoutMode = 'umap';
  }
  const defaultFeatures = saved?.features?.filter((i) => valid.has(i)).length
    ? saved.features.filter((i) => valid.has(i))
    : numeric;
  atlas.prepare = {
    features: defaultFeatures,
    samplePct: saved?.samplePct ?? settings.defaultSamplePct,
    standardize: saved?.standardize ?? 'auto',
    pca: saved?.pca ?? defaultPca(settings, defaultFeatures.length),
    pcaDims: saved?.pcaDims ?? settings.pcaDims,
    nanPolicy: saved?.nanPolicy ?? 'drop',
    seed: saved?.seed ?? 42,
    maxAnchors:
      saved?.maxAnchors ??
      // Kernel-anchors mode uses maxAnchors (not maxAnchorsCpu) because the kernel
      // handles the full set; the CPU UMAP budget restriction only applies to browser mode.
      (useGpuFor(atlas, settings) || atlas.computeMode === 'kernel-anchors'
        ? settings.maxAnchors
        : Math.min(settings.maxAnchors, settings.maxAnchorsCpu)),
    anchorBudget: settings.anchorBudget,
    coordsColumns: savedCoords,
  };
  atlas.useGpu = useGpuFor(atlas, settings);
  atlas.refinePlacement = state?.refinePlacement ?? true;
  if (state?.umap) {
    atlas.umap = { ...DEFAULT_UMAP, ...state.umap };
  }
  if (state?.ui) {
    const rawW = typeof state.ui.sidebarWidth === 'number' ? state.ui.sidebarWidth : undefined;
    const sidebarWidth = rawW !== undefined ? Math.max(240, Math.min(560, rawW)) : undefined;
    const rawRph = typeof state.ui.rowsPanelHeight === 'number' ? state.ui.rowsPanelHeight : undefined;
    const rowsPanelHeight = rawRph !== undefined ? Math.max(80, Math.min(800, rawRph)) : undefined;
    const rawLm = state.ui.lassoMode;
    const lassoMode =
      rawLm === 'replace' || rawLm === 'add' || rawLm === 'remove' || rawLm === 'intersect'
        ? rawLm
        : undefined;
    atlas.ui = {
      tab: resolveTab(state.ui.tab),
      closed: Array.isArray(state.ui.closed) ? state.ui.closed.filter((x) => typeof x === 'string') : [],
      sidebarWidth,
      quickPanelCollapsed: state.ui.quickPanelCollapsed === true,
      rowsPanelHeight,
      rowsPanelCollapsed: state.ui.rowsPanelCollapsed === true,
      lassoMode,
    };
  }
  if (state?.labels) {
    const l = state.labels;
    const col = l.column !== null && l.column !== undefined && valid.has(l.column) ? l.column : null;
    const minSize = Number.isFinite(l.minSize) ? Math.min(48, Math.max(6, l.minSize)) : 12;
    const maxSize = Number.isFinite(l.maxSize) ? Math.min(64, Math.max(minSize, l.maxSize)) : Math.max(minSize, 26);
    const detail = Number.isFinite(l.detail) ? Math.min(5, Math.max(1, Math.round(l.detail))) : DEFAULT_LABELS.detail;
    const nameBy =
      l.nameBy === 'features' || l.nameBy === 'number'
        ? l.nameBy
        : typeof l.nameBy === 'number' && valid.has(l.nameBy)
          ? l.nameBy
          : 'number';
    const fineColumn = typeof l.fineColumn === 'number' && valid.has(l.fineColumn) ? l.fineColumn : null;
    // Validate and migrate dragOffsets (map-coordinate offsets).
    // Legacy saves (dragOffsetsVersion absent) used screen pixels — reset to avoid
    // wrong positions after the coordinate system change.
    const dragOffsetsVersion = l.dragOffsetsVersion === 'v2map' ? ('v2map' as const) : undefined;
    const dragOffsets: Record<string, [number, number]> = {};
    if (dragOffsetsVersion === 'v2map' && l.dragOffsets) {
      for (const [k, v] of Object.entries(l.dragOffsets)) {
        if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number') {
          dragOffsets[k] = [v[0], v[1]];
        }
      }
    }
    // If dragOffsetsVersion is absent, dragOffsets stay empty (legacy positions reset).
    atlas.labels = {
      column: col,
      minSize,
      maxSize,
      colorText: l.colorText !== false,
      placement: l.placement === 'medoid' || l.placement === 'regions' ? l.placement : 'peak',
      maxPerGroup: Number.isFinite(l.maxPerGroup)
        ? Math.min(20, Math.max(1, Math.round(l.maxPerGroup!)))
        : DEFAULT_LABELS.maxPerGroup,
      minRegionShare: Number.isFinite(l.minRegionShare)
        ? Math.min(1, Math.max(0, l.minRegionShare!))
        : DEFAULT_LABELS.minRegionShare,
      maxLabels: Number.isFinite(l.maxLabels) ? Math.min(1000, Math.max(0, Math.round(l.maxLabels!))) : 0,
      clusters: l.clusters === true && col === null,
      detail,
      nameBy,
      outlines: l.outlines === true,
      // Typography settings
      fontFamily: typeof l.fontFamily === 'string' ? l.fontFamily : '',
      fontWeight: Number.isFinite(l.fontWeight) ? Math.min(900, Math.max(100, l.fontWeight!)) : 600,
      minFontWeight: Number.isFinite(l.minFontWeight) ? Math.min(900, Math.max(100, l.minFontWeight!)) : 400,
      maxFontWeight: Number.isFinite(l.maxFontWeight) ? Math.min(900, Math.max(100, l.maxFontWeight!)) : 700,
      wrapWidth: Number.isFinite(l.wrapWidth) ? Math.min(80, Math.max(0, l.wrapWidth!)) : 9,
      lineSpacing: Number.isFinite(l.lineSpacing) ? Math.min(3, Math.max(0.5, l.lineSpacing!)) : 0.95,
      haloWidth: Number.isFinite(l.haloWidth) ? Math.min(30, Math.max(0, l.haloWidth!)) : 10,
      haloColor: typeof l.haloColor === 'string' ? l.haloColor : '',
      textCase: l.textCase === 'upper' ? 'upper' : 'asis',
      // Draggable labels (map-coordinate offsets)
      dragOffsets,
      dragOffsetsVersion: dragOffsetsVersion ?? 'v2map',
      // Multi-level labels
      fineColumn,
      multiLevel: l.multiLevel === true,
      // Highlighted labels
      highlightGroups: Array.isArray(l.highlightGroups) ? l.highlightGroups.filter((g) => typeof g === 'string') : [],
      // Around-the-map labels
      labelStyle: l.labelStyle === 'around' ? 'around' : 'over',
      leaderStyle: l.leaderStyle === 'curved' ? 'curved' : l.leaderStyle === 'wedge' ? 'wedge' : 'straight',
      leaderColor: l.leaderColor === 'grey' ? 'grey' : 'cluster',
      leaderWidth: typeof l.leaderWidth === 'number' ? Math.min(10, Math.max(0.5, l.leaderWidth)) : 1.5,
      // Scale-text-with-zoom setting
      scaleTextWithZoom: l.scaleTextWithZoom === true,
      // Freeze around-labels layout
      frozenAroundLayout:
        l.frozenAroundLayout && typeof l.frozenAroundLayout === 'object'
          ? (l.frozenAroundLayout as Record<string, [number, number]>)
          : undefined,
    };
  }
  if (state?.view) {
    atlas.view = {
      ...atlas.view,
      ...state.view,
      // Restore glow settings with explicit boolean coercion.
      glow: state.view.glow === true,
      glowStrength:
        typeof state.view.glowStrength === 'number' ? Math.min(1, Math.max(0, state.view.glowStrength)) : 0.4,
      glowRadius: typeof state.view.glowRadius === 'number' ? Math.min(200, Math.max(5, state.view.glowRadius)) : 40,
      // Maps saved before the depth fade slider stored an on/off flag.
      depthFadeStrength: depthFadeStrengthOf(state.view),
    };
    atlas.renderer?.setStyle(atlas.view);
    atlas.renderer?.setDepthFadeStrength(atlas.view.depthFadeStrength ?? 0);
  }
  if (state && 'colorColumn' in state && (state.colorColumn === null || valid.has(state.colorColumn!))) {
    atlas.colorColumn = state.colorColumn ?? null;
  } else {
    const cat = d.columns.find((c) => (c.kind === 'categorical' || c.kind === 'bool') && (c.n_unique_est ?? 99) <= 20);
    atlas.colorColumn = cat ? cat.index : null;
  }
  // Restore tooltip options, or auto-detect smart defaults for a fresh load.
  if (state?.tooltip) {
    atlas.tooltipOpts = {
      titleColumn: typeof state.tooltip.titleColumn === 'number' ? state.tooltip.titleColumn : undefined,
      fieldMode:
        state.tooltip.fieldMode === 'none' || state.tooltip.fieldMode === 'chosen' || state.tooltip.fieldMode === 'all'
          ? state.tooltip.fieldMode
          : 'all',
      fieldColumns: Array.isArray(state.tooltip.fieldColumns)
        ? state.tooltip.fieldColumns.filter((i) => valid.has(i))
        : [],
      linkColumn: typeof state.tooltip.linkColumn === 'number' ? state.tooltip.linkColumn : undefined,
      imageUrlColumn: typeof state.tooltip.imageUrlColumn === 'number' ? state.tooltip.imageUrlColumn : undefined,
    };
  } else {
    // On a fresh load with no saved state, auto-detect useful columns.
    // detectTitleColumn returns null if nothing qualifies; we keep undefined (auto-detect) in that
    // case so the user can still configure it manually. When a title column IS found, default
    // fieldMode to 'none' so the card heading is prominent without a wall of fields.
    const titleCol = detectTitleColumn(d.columns);
    const linkCol = detectLinkColumn(d.columns);
    const imgCol = detectImageUrlColumn(d.columns);
    atlas.tooltipOpts = {
      titleColumn: titleCol !== null ? titleCol : undefined,
      fieldMode: titleCol !== null ? 'none' : 'all',
      fieldColumns: [],
      linkColumn: linkCol !== null ? linkCol : undefined,
      imageUrlColumn: imgCol !== null ? imgCol : undefined,
    };
  }
  // Restore hidden categories.
  if (state?.hiddenCategories) {
    const map = new Map<number, Set<number>>();
    for (const [k, v] of Object.entries(state.hiddenCategories)) {
      if (Array.isArray(v)) map.set(Number(k), new Set(v as number[]));
    }
    atlas.hiddenCategories = map;
  } else {
    atlas.hiddenCategories = new Map();
  }
  // Restore image loading permission.
  if (state?.loadImagesFromUrls === 'always' || state?.loadImagesFromUrls === 'never') {
    atlas.loadImagesFromUrls = state.loadImagesFromUrls;
  }
  // Restore title overlay.
  if (state?.titleOverlay) {
    const t = state.titleOverlay;
    atlas.titleOverlay = {
      title: typeof t.title === 'string' ? t.title : '',
      subtitle: typeof t.subtitle === 'string' ? t.subtitle : '',
      fontFamily: typeof t.fontFamily === 'string' ? t.fontFamily : '',
      fontSize: typeof t.fontSize === 'number' ? t.fontSize : 24,
      color: typeof t.color === 'string' ? t.color : '',
      logoData: typeof t.logoData === 'string' ? t.logoData : '',
      logoWidth: typeof t.logoWidth === 'number' ? t.logoWidth : 0,
    };
  }
  // Restore annotations (migrate legacy screen-pixel offsets to map coordinates).
  if (state?.annotations) {
    const map = new Map<string, import('../../shared/protocol').AnnotationData>();
    for (const [k, v] of Object.entries(state.annotations)) {
      if (v && typeof v.id === 'string' && typeof v.rowKey === 'string') {
        let ann = v as import('../../shared/protocol').AnnotationData;
        // Migration: if the annotation has no offsetVersion, its offsetX/Y were screen pixels.
        // Reset them to a small map-unit default; the user can re-drag to their preferred position.
        if (ann.offsetVersion !== 'v2map') {
          // Use a fixed 60px-equivalent at zoom 0 (wpp=1 at zoom 0, so 60 world units ≈ 60px).
          // The actual renderer may not be ready yet, so use zoom=0 approximation.
          ann = { ...ann, offsetX: 60, offsetY: 20, offsetVersion: 'v2map' };
        }
        map.set(k, ann);
      }
    }
    atlas.annotations = map;
  } else {
    atlas.annotations = new Map();
  }
  if (typeof state?.annotateIdColumn === 'number' || state?.annotateIdColumn === null) {
    atlas.annotateIdColumn = state.annotateIdColumn;
  }
  // Restore size column.
  if (state && 'sizeColumn' in state) {
    atlas.sizeColumn = typeof state.sizeColumn === 'number' && valid.has(state.sizeColumn) ? state.sizeColumn : null;
  }
  // Restore histogram filter.
  if (state?.histFilter && typeof state.histFilter.column === 'number' && valid.has(state.histFilter.column)) {
    atlas.histFilter = { column: state.histFilter.column, range: state.histFilter.range };
  }
  // Restore color-by-cluster flag — clusters themselves are not persisted; recolour when
  // clusters next arrive (clusters.ts calls recolorByClusters when colorByCluster is true).
  if (state?.colorByCluster === true) {
    atlas.colorByCluster = true;
  }
  // Restore layer state and sync the renderer's overlay descriptors.
  atlas.layers = restoreLayers(state?.layers);
  atlas.syncOverlayDescriptors();
  // Restore 3D mode (T2).
  if (state?.dims === 3) {
    atlas.dims = 3;
    atlas.renderer?.setDims(3);
  } else {
    atlas.dims = 2;
    atlas.renderer?.setDims(2);
  }
  // Restore shapes.
  if (Array.isArray(state?.shapes)) {
    atlas.shapes = importShapesJson({ version: 1, shapes: state!.shapes });
  } else {
    atlas.shapes = [];
  }
  // Restore brush class names.
  if (Array.isArray(state?.brushClasses) && state!.brushClasses.length) {
    atlas.brush = { ...atlas.brush, classes: (state!.brushClasses as string[]).slice() };
  }
  // Restore 2D rotation.
  if (typeof state?.rotation2D === 'number' && state.dims !== 3) {
    atlas.rotation2D = state.rotation2D;
    atlas.renderer?.setRotation2D(state.rotation2D);
  } else {
    atlas.rotation2D = 0;
  }
  // Restore grid state.
  if (state?.grid && typeof state.grid === 'object') {
    const g = state.grid;
    atlas.grid = {
      enabled: !!g.enabled,
      layout: (g.layout as import('../atlas/grid').GridLayout) ?? '2x2',
      panels: Array.isArray(g.panels)
        ? (g.panels as { colorColumn: number | null; title: string | null }[]).map((p) => ({
            colorColumn: typeof p.colorColumn === 'number' ? p.colorColumn : null,
            title: typeof p.title === 'string' ? p.title : null,
          }))
        : [],
    };
  } else {
    atlas.grid = createGridState('2x2');
  }
  // Restore named selections (M2).
  if (Array.isArray(state?.selections) && state!.selections.length) {
    const restored = state!.selections
      .filter(
        (s) =>
          typeof s.id === 'number' &&
          typeof s.name === 'string' &&
          s.name.trim().length > 0 &&
          typeof s.count === 'number' &&
          typeof s.encoded === 'string' &&
          typeof s.signature === 'string',
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
        count: s.count,
        encoded: s.encoded,
        signature: s.signature,
      }));
    atlas.savedSelections = restored;
    seedIdCounter(restored);
  } else {
    atlas.savedSelections = [];
  }
  // Apply navigation settings from the host's init message.
  if (settings.nav) {
    atlas.navSettings = settings.nav;
    atlas.applyPresetDefaults(settings.nav.preset);
    atlas.renderer?.setNavSettings(settings.nav, atlas.dims, () => atlas.tool);
  }
  // Reset hover state from prior session.
  atlas.rowCache.clear();
  atlas.hoverInflight = 0;
  atlas.pinnedCard = null;
  atlas.textsStore.clear();
  // Reset search state.
  atlas.searchQuery = '';
  atlas.searchMask = null;
  atlas.searchMatchCount = 0;
  atlas.searchPending = false;
  atlas.searchCache.clear();
  atlas.renderer?.setSearch(null);

  if (atlas.prepare.features.length === 0 && atlas.layoutMode !== 'columns') {
    atlas.phase = 'error';
    atlas.error = { message: 'This DataFrame has no numeric columns to embed.', fatal: true, kind: 'noNumeric' };
    return;
  }
  // cpuEngine=auto: ask the host to show a one-time notification when the browser UMAP would run
  // on the CPU (no WebGPU, or WebGPU turned off)
  // and the kernel supports a faster engine.  The notification is host-side only
  // (vscode.window.showInformationMessage) so it does not affect the webview UI,
  // screenshots, or the harness.  The host replies with 'cpuEngineChoice'.
  if (
    settings.cpuEngine === 'auto' &&
    !atlas.computeModeChosen &&
    !useGpuFor(atlas, settings) &&
    hasDepsForKernel(d.deps) &&
    atlas.computeMode === 'browser'
  ) {
    vscode.post({ type: 'cpuEngineSuggest' });
  }
  runPrepare(atlas);
}

/** True when the kernel session provides at least one supported UMAP engine. */
export function hasDepsForKernel(
  deps: import('../../shared/protocol').DescribeResult['deps'],
): boolean {
  return !!(deps?.polars_umap || deps?.uwot);
}

export function useGpuFor(atlas: Atlas, settings: Settings): boolean {
  return settings.useWebGpu && atlas.gpuAvailable;
}

/**
 * PCA by default: when the setting says so, or when there are more feature columns than
 * pcaAutoColumns (wide data such as images: a sharper map, and many more rows fit in the
 * browser UMAP's budget of values).
 */
export function defaultPca(settings: Pick<Settings, 'pcaEnabled' | 'pcaAutoColumns'>, nFeatures: number): boolean {
  const auto = settings.pcaAutoColumns ?? 100;
  return settings.pcaEnabled || (auto > 0 && nFeatures > auto);
}

/** Set up the renderer, worker, input dispatcher and message listener.  Called by App.svelte. */
export function attach(atlas: Atlas, container: HTMLElement): void {
  // Initialise the font module once; bridge vscode.post → postMessage interface.
  initFonts({ postMessage: (msg: unknown) => vscode.post(msg as import('../../shared/protocol').ToHost) });
  atlas.renderer = new ScatterRenderer(container);
  // Push layer descriptors immediately so the renderer knows about 'glow', 'shadows'
  // and other non-default overlay buckets from the first render.
  atlas.syncOverlayDescriptors();
  atlas.renderer.setStyle(atlas.view);
  // Apply depth fade strength from the restored view (migration: boolean → 0|1).
  const dfStrength = depthFadeStrengthOf(atlas.view);
  if (dfStrength > 0) atlas.renderer.setDepthFadeStrength(dfStrength);
  // Initialise the plot background so the live-composite canvas for video recording
  // fills the correct colour from the start.
  atlas.renderer.setPlotBackground(plotBackground(atlas));
  atlas.renderer.onPointer((p) => atlas.onPointer(p));
  // Label drags and resets are undoable.
  // Store drag start to convert screen delta → world delta (map-coordinate offsets).
  let _labelDragStart: [number, number] = [0, 0];
  let _labelDragWorldZ: number | undefined;
  atlas.renderer.onLabelDrag({
    onStart: (label, screenPos) => {
      _labelDragStart = screenPos;
      _labelDragWorldZ = label.worldZ; // used for depth-correct 3D drag
    },
    onEnd: (label, screenDelta) => {
      // Convert screen-pixel delta to world-coordinate delta through the viewport.
      // In 3D, pass worldZ so the unproject is at the label's depth plane.
      const worldDelta = atlas.renderer!.screenDeltaToWorld(
        _labelDragStart[0],
        _labelDragStart[1],
        screenDelta[0],
        screenDelta[1],
        _labelDragWorldZ,
      );
      moveLabel(atlas, label.key ?? label.text, worldDelta);
    },
    onRightClick: (label) => resetLabel(atlas, label.key ?? label.text),
  });
  // Re-schedule labels when zoom changes; also invalidate glow.
  atlas.renderer.onViewChange((_zoom) => {
    scheduleLabels(atlas);
    // GPU glow follows pan/zoom/orbit automatically — no invalidation needed.
    if (atlas.dims === 3) on3DViewChange(atlas);
  });
  // The 3D hover index holds screen positions, so it must be rebuilt when the map area
  // changes size (window resize, side panel collapsed), not only when the camera moves.
  atlas.plotResize = new ResizeObserver(() => {
    if (atlas.dims === 3) on3DViewChange(atlas);
  });
  atlas.plotResize.observe(container);
  createWorker(atlas);
  atlas.dispatcher = new InputDispatcher(atlas);
  window.addEventListener('message', (ev: MessageEvent<ToWebview>) => {
    atlas.inbox = atlas.inbox
      .then(() => handleMessage(atlas, ev.data))
      .catch((e) => atlas.showError(e instanceof Error ? e.message : String(e)));
  });
  void atlas.gpuProbe.then((ok) => {
    atlas.gpuAvailable = ok;
    vscode.post({ type: 'ready' });
  });
}

/** Tear down the renderer, worker and input dispatcher. */
export function destroy(atlas: Atlas): void {
  atlas.plotResize?.disconnect();
  clearTimeout(atlas.labelTimer);
  atlas.clusterFinder?.destroy();
  atlas.kmeans3dWorker?.destroy();
  atlas.worker?.terminate();
  atlas.renderer?.destroy();
  atlas.dispatcher?.destroy();
}

/** Open or close a sidebar section by id. */
export function setSectionOpen(atlas: Atlas, id: string, open: boolean): void {
  const closed = atlas.ui.closed.includes(id);
  if (open && closed) {
    atlas.ui.closed = atlas.ui.closed.filter((x) => x !== id);
  } else if (!open && !closed) {
    atlas.ui.closed = [...atlas.ui.closed, id];
  }
}

/** Dismiss the first-run hint and tell the host to persist that it was seen. */
export function hintSeen(atlas: Atlas): void {
  vscode.post({ type: 'hintSeen' });
  atlas.showHint = false;
}

/** Full onInit entry point: clear history + pending neighbors, then run onInit. */
export function onInitFull(
  atlas: Atlas,
  d: import('../../shared/protocol').DescribeResult,
  settings: import('../../shared/protocol').Settings,
  variable: string,
  state?: import('../../shared/protocol').PanelState,
): void {
  clearHistory(atlas);
  clearPendingNeighbors();
  onInit(atlas, d, settings, variable, state);
}
