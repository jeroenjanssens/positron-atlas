/**
 * Data preparation: runPrepare, onPrepared, onStatus.
 */

import type { Atlas } from '../atlas.svelte';
import type { PrepareOptions, PrepareResult, FileRef } from '../../shared/protocol';
import { vscode, fetchTyped } from '../vscode';
import { setSelection } from './selection';
import { requestLabelCodes } from './labels';
import { requestColors } from './colors';
import { clearCentroids } from './stableColors';
import { startUmap } from './umap.svelte';
import { runKernelAnchors } from './projection.svelte';
import { detectCoordsColumns } from './coords';

export function runPrepare(atlas: Atlas): void {
  atlas.applied = $state.snapshot(atlas.prepare) as import('../../shared/protocol').PrepareOptions;
  setSelection(atlas, null);
  atlas.phase = 'preparing';
  atlas.error = null;
  atlas.projection = 'none';
  atlas.estimate = null;
  atlas.stopWorker();
  vscode.post({ type: 'prepare', options: atlas.applied });
}

export async function onPrepared(
  atlas: Atlas,
  result: PrepareResult,
  anchorsRef: FileRef,
  posRef: FileRef,
): Promise<void> {
  const t0 = performance.now();
  const [anchors, pos] = await Promise.all([fetchTyped(anchorsRef.uri, 'f32'), fetchTyped(posRef.uri, 'u32')]);
  atlas.anchors = anchors as Float32Array;
  atlas.anchorPos = pos as Uint32Array;
  atlas.prepared = result;
  // In coords mode, allocate allXY now (xy chunks arrive from the host after prepared).
  // In regular mode, allocate only when projection is needed.
  if (result.coordsMode) {
    const nd = result.dims as 2 | 3;
    if (atlas.dims !== nd) {
      atlas.dims = nd;
      atlas.renderer?.setDims(nd);
    }
    atlas.allXY = new Float32Array(result.nKept * nd);
    atlas.projection = 'running';
  } else {
    atlas.allXY = result.needsProjection ? new Float32Array(result.nKept * 2) : null;
    atlas.projection = 'none';
  }
  atlas.placedRows = 0;
  atlas.anchorXY = null;
  atlas.hit = null;
  atlas.colorValues = null;
  atlas.mapColors = null;
  clearCentroids();
  atlas.timings = { load: (performance.now() - t0) / 1000 };
  atlas.autoFit = true;
  atlas.labelCodes = null;
  atlas.labelCodesAnchors = null;
  atlas.cluster = null;
  atlas.clusterCount = 0;
  atlas.clusterNames = [];
  atlas.nameSource = null;
  atlas.clusterSeq++;
  atlas.recolor();
  if (atlas.colorColumn !== null) {
    requestColors(atlas);
  }
  if (atlas.labels.column !== null) {
    requestLabelCodes(atlas);
  }
  if (result.coordsMode) {
    // Skip UMAP: the host streams xy chunks and then sends 'projected'.
    // Set phase to 'embedding' so the status bar shows activity while chunks arrive.
    atlas.phase = 'embedding';
    atlas.umapProgress = { stage: 'coords', progress: 0, epoch: 0, total: 0 };
  } else if (atlas.computeMode === 'kernel-anchors') {
    // Kernel-anchors mode: run anchor UMAP in the kernel directly, skip browser UMAP.
    runKernelAnchors(atlas);
  } else {
    startUmap(atlas);
  }
}

export function onStatus(atlas: Atlas, task: string, s: import('../../shared/protocol').JobStatus): void {
  atlas.kernelStatus = { task, stage: s.stage, progress: s.progress, message: s.message };
  if (task === 'project') {
    atlas.projectProgress = s.progress;
  }
  if (s.stale) {
    atlas.flash('The DataFrame changed in the session. Reload to see the latest data.');
  }
}

/**
 * Switch between UMAP layout and precomputed column layout.
 * Auto-detects default coord columns when switching to 'columns'.
 * Marks prepareDirty; caller should click Apply (or the UI can auto-trigger).
 */
export function setLayoutMode(atlas: Atlas, mode: 'umap' | 'columns'): void {
  if (atlas.layoutMode === mode) return;
  atlas.layoutMode = mode;
  if (mode === 'columns') {
    // Auto-detect coord columns if none are set yet.
    if (!atlas.prepare.coordsColumns) {
      const detected = atlas.describe ? detectCoordsColumns(atlas.describe.columns) : null;
      atlas.prepare = { ...atlas.prepare, coordsColumns: detected };
    }
  } else {
    // Switching back to UMAP: clear coordsColumns.
    atlas.prepare = { ...atlas.prepare, coordsColumns: null };
  }
}

/** Field-by-field equality for PrepareOptions, avoiding JSON.stringify on each reactive read. */
export function shallowEqualPrepare(a: PrepareOptions, b: PrepareOptions): boolean {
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

/** True when the current prepare options differ from the last applied ones. */
export function prepareDirty(atlas: Atlas): boolean {
  if (!atlas.applied) return true;
  return !shallowEqualPrepare(atlas.applied, $state.snapshot(atlas.prepare) as PrepareOptions);
}
