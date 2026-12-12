<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import Section from './Section.svelte';
import Info from './controls/Info.svelte';
import Select from './controls/Select.svelte';
import NumberInput from './controls/NumberInput.svelte';
import { formatCount } from '../logic';
import { isRFrame, isPythonFrame } from '../atlas/codeExport';
import type { HtmlExportOptions } from '../atlas/exportHtml';
import { isVideoSupported } from '../render/videoExport';
import type { VideoExportOptions } from '../../shared/protocol';
import { brushPendingCount, isTaggableShapeKind } from '../atlas/writes';
import { numInput, parseNum } from './controls/numInput.js';

let { atlas }: { atlas: Atlas } = $props();

const frameKind = $derived(atlas.describe?.frameKind ?? '');
const showPythonCode = $derived(isPythonFrame(frameKind) || (!isRFrame(frameKind) && !atlas.isRSession));
const showRCode = $derived(isRFrame(frameKind) || atlas.isRSession);

// ---- Video export state ----
const videoAvailable = isVideoSupported();
let videoMode = $state<'time' | 'turntable'>('time');
let videoFps = $state(30);
let videoDuration = $state(3);

function doRecord() {
  const opts: VideoExportOptions = {
    mode: videoMode,
    widthPx: 1280,
    heightPx: 720,
    fps: videoFps,
    durationSecs: videoDuration,
  };
  atlas.startVideoExport(opts);
}

// Coordinates exist for every prepared row once UMAP has run (and all rows are placed).
const needsPlacement = $derived(!!atlas.prepared?.needsProjection && atlas.projection !== 'done');

// ---- HTML export dialog state ----
const cols = $derived(atlas.describe?.columns ?? []);
const textCols = $derived(cols.filter((c) => c.kind === 'categorical' || c.kind === 'other'));

let htmlExportCols = $state<Set<number>>(new Set());
let htmlLinkCol = $state(-1);
let htmlMaxChars = $state(200);

// Pre-select sensible defaults when the dialog opens.
$effect(() => {
  if (!atlas.htmlExportOpen) return;
  const tc = atlas.tooltipOpts?.titleColumn;
  const defaults = new Set<number>();
  if (typeof tc === 'number') defaults.add(tc);
  // Add the first few text columns if fewer than 5
  for (const c of textCols.slice(0, 5)) defaults.add(c.index);
  htmlExportCols = defaults;
  // Auto-detect link column
  htmlLinkCol = atlas.tooltipOpts?.linkColumn ?? -1;
});

function toggleCol(idx: number) {
  const next = new Set(htmlExportCols);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  htmlExportCols = next;
}

function doExport() {
  const opts: HtmlExportOptions = {
    tooltipColumns: [...htmlExportCols],
    linkColumn: htmlLinkCol,
    maxChars: htmlMaxChars,
    embedImages: false,
    samplePct: 100,
  };
  atlas.exportHtml(opts);
}

// ---- N: To the DataFrame unified write state ----
// Column name state for each write type (local to this component).
let clusterColumn = $state('atlas_cluster');
let tagText      = $state('');
let tagColumn    = $state('atlas_tag');
let brushColumn  = $state('brush_tag');
let shapeTagColumn = $state('shape_tag');

// ---- M2: Saved selections export state ----
import { isStale } from '../atlas/selections';
let savedSelExportId = $state<number | null>(null);
let savedSelExportTag = $state('');
let savedSelExportColumn = $state('atlas_selection');
const savedSelExportEntries = $derived(
  atlas.savedSelections.map((s) => ({ ...s, stale: isStale(s, atlas) }))
);

/** Count of rows with a pending brush class (not erased). */
const pendingBrushCount = $derived(brushPendingCount(atlas.pendingBrushCodes));

/** Currently selected shape (must be taggable: rect, ellipse, polygon, freehand). */
const selectedTaggableShape = $derived.by(() => {
  const id = atlas.shapesSelectedId;
  if (!id) return null;
  const shape = atlas.shapes.find((s) => s.id === id);
  if (!shape) return null;
  if (!isTaggableShapeKind(shape.kind)) return null;
  return shape;
});

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const estBytes = $derived.by(() => {
  if (!atlas.htmlExportOpen || !atlas.prepared) return 0;
  return atlas.estimateExportBytes({ tooltipColumns: [...htmlExportCols], maxChars: htmlMaxChars });
});
</script>

<Section {atlas} id="export-image" title="Image">
  <div class="btn-row">
    <button disabled={!atlas.prepared} onclick={() => atlas.savePng()} title="Save the map as shown (points, labels, outlines) as a PNG file">Export PNG</button>
    <Info id="export.png" />
  </div>
  <div class="hint muted">The map as shown, with labels and outlines, on the map background.{atlas.grid.enabled ? ' In grid mode: all panels are included.' : ''}</div>
</Section>

<Section {atlas} id="export-html" title="Interactive HTML">
  <div class="btn-row">
    <button disabled={!atlas.prepared} onclick={() => { atlas.htmlExportOpen = true; }}
      title="Export the map as a self-contained HTML file that works offline in any browser">
      HTML…
    </button>
    <Info id="export.exportHtml" />
  </div>
  <div class="hint muted">Self-contained HTML with pan/zoom, hover, legend toggles, and search. Works in 2D and 3D.{atlas.grid.enabled ? ' In grid mode: the HTML viewer shows the first panel\'s colors.' : ''}</div>
</Section>

{#if atlas.htmlExportOpen}
  <!-- Modal dialog overlay -->
  <div class="html-export-backdrop" role="dialog" aria-label="HTML export options" aria-modal="true">
    <div class="html-export-dialog">
      <div class="hed-header">
        <span class="hed-title">Export as HTML</span>
        <button class="hed-close icon-btn" onclick={() => { atlas.htmlExportOpen = false; }} title="Cancel" aria-label="Cancel export">✕</button>
      </div>

      <div class="hed-section-label">Tooltip columns</div>
      <div class="hed-cols">
        {#each textCols as c}
          <div class="hed-col-row">
            <input type="checkbox" id="hed-col-{c.index}" checked={htmlExportCols.has(c.index)} onchange={() => toggleCol(c.index)} />
            <label class="hed-col-name" for="hed-col-{c.index}">{c.name}</label>
            {#if htmlExportCols.has(c.index) && htmlLinkCol !== c.index}
              <button class="hed-link-btn" onclick={() => { htmlLinkCol = c.index; }} title="Use as link column">link</button>
            {:else if htmlLinkCol === c.index}
              <button class="hed-link-btn active" onclick={() => { htmlLinkCol = -1; }} title="Remove link column">link ✓</button>
            {/if}
          </div>
        {/each}
        {#if textCols.length === 0}
          <span class="muted hint">No text columns available.</span>
        {/if}
      </div>

      <div class="hed-row">
        <label class="hed-label" for="hed-maxchars">Max chars per cell</label>
        <input id="hed-maxchars" class="hed-num" type="text" inputmode="decimal" spellcheck="false" autocomplete="off"
          min="20" max="2000" step="20" value={htmlMaxChars}
          use:numInput={{ min: 20, max: 2000, step: 20 }}
          onchange={(e) => { const v = parseNum((e.target as HTMLInputElement).value); if (Number.isFinite(v)) htmlMaxChars = Math.max(20, Math.min(2000, v)); }} />
      </div>

      <div class="hed-size-hint muted">
        Estimated size (before gzip): {fmtBytes(estBytes)}
        {#if estBytes > 100 * 1024 * 1024}
          <span class="hed-warn">⚠ Exceeds 100 MB recommendation.</span>
        {/if}
      </div>

      <div class="hed-actions">
        <button onclick={() => { atlas.htmlExportOpen = false; }}>Cancel</button>
        <button class="primary" onclick={doExport} disabled={!atlas.prepared}>Export</button>
      </div>
    </div>
  </div>
{/if}

<Section {atlas} id="export-video" title="Video">
  {#if videoAvailable}
    <div class="select">
      <span>Recording</span>
      <Select value={videoMode} ariaLabel="Video recording" onchange={(e) => { videoMode = (e.target as HTMLSelectElement).value as 'time' | 'turntable'; }}>
        <option value="time">Time animation</option>
        <option value="turntable">3D turntable</option>
      </Select>
    </div>
    <div class="select">
      <span>Frames per second</span>
      <NumberInput bind:value={videoFps} min={10} max={60} step={5} ariaLabel="Frames per second" />
    </div>
    <div class="select">
      <span>Duration (s)</span>
      <NumberInput bind:value={videoDuration} min={1} max={60} step={1} ariaLabel="Duration in seconds" />
    </div>
    <div class="btn-row">
      <button disabled={atlas.videoRecording || (videoMode === 'time' && !atlas.animateValues)} onclick={doRecord}>
        {atlas.videoRecording ? 'Recording…' : 'Record'}
      </button>
      <Info id="export.video" />
    </div>
    {#if videoMode === 'time' && !atlas.animateValues}
      <div class="hint muted">Set Animate by a column first (Explore → Time).</div>
    {/if}
    {#if videoMode === 'turntable' && atlas.dims !== 3}
      <div class="hint muted">Switch to 3D for a turntable recording.</div>
    {/if}
  {:else}
    <div class="hint muted">WebM recording is not available in this browser.</div>
  {/if}
</Section>

<Section {atlas} id="export-frame" title="To the DataFrame">
  <div class="hint muted">Write Atlas results as new columns. The host confirms before each write. <Info id="export.writeSection" /></div>

  {@const coordColLabel = atlas.dims === 3 ? 'umap_x, umap_y, umap_z' : 'umap_x, umap_y'}
  {@const coordReady = atlas.phase === 'ready' && !needsPlacement}

  <!-- ── 1. Coordinates ── -->
  <div class="write-entry" data-write="coordinates">
    <div class="write-row">
      <span class="write-name">Coordinates <Info id="export.addCoordinates" /></span>
      <span class="write-col-fixed">{coordColLabel}</span>
    </div>
    <div class="write-desc muted">
      {#if !atlas.prepared}Run the layout first.
      {:else if needsPlacement}Place all rows first (Layout → Result).
      {:else}{formatCount(atlas.nKept)} rows{/if}
    </div>
    <button class="primary write-btn" disabled={!coordReady} onclick={() => atlas.addCoordinates()}>
      Write to DataFrame…
    </button>
  </div>

  <!-- ── 2. Cluster names ── -->
  {@const clustersReady = atlas.clusterCount > 0 && !atlas.clustering}
  <div class="write-entry" data-write="clusters">
    <div class="write-row">
      <span class="write-name">Cluster names <Info id="export.addClusters" /></span>
      <input class="text write-col-input" type="text" bind:value={clusterColumn} aria-label="Cluster column name" />
    </div>
    <div class="write-desc muted">
      {#if atlas.clustering}Finding clusters…
      {:else if clustersReady}{formatCount(atlas.clusterCount)} clusters
      {:else}No clusters yet — turn on automatic clusters in Annotate → Labels.{/if}
    </div>
    <button class="primary write-btn" disabled={!clustersReady} onclick={() => atlas.clustersToFrame(clusterColumn)}>
      Write to DataFrame…
    </button>
  </div>

  <!-- ── 3. Tags (from selection) ── -->
  {@const tagsReady = !!atlas.selection && tagText.trim().length > 0 && tagColumn.trim().length > 0}
  <div class="write-entry" data-write="tags">
    <div class="write-row">
      <span class="write-name">Tags <Info id="export.addTags" /></span>
      <div class="write-col-pair">
        <input class="text" type="text" placeholder="tag label" bind:value={tagText} aria-label="Tag label" />
        <input class="text" type="text" bind:value={tagColumn} aria-label="Tag column name" />
      </div>
    </div>
    <div class="write-desc muted">
      {#if !atlas.selection}Select rows first (lasso or Shift-drag).
      {:else if !tagText.trim()}Enter a tag label.
      {:else}{formatCount(atlas.selectedCount)} rows · label "{tagText}"{/if}
    </div>
    <button class="primary write-btn" disabled={!tagsReady} onclick={() => atlas.tagSelection(tagText, tagColumn)}>
      Write to DataFrame…
    </button>
  </div>

  <!-- ── 4. Brush classes ── -->
  {@const brushReady = pendingBrushCount > 0}
  <div class="write-entry" data-write="brush">
    <div class="write-row">
      <span class="write-name">Brush classes <Info id="export.addBrush" /></span>
      <input class="text write-col-input" type="text" bind:value={brushColumn} aria-label="Brush column name" />
    </div>
    <div class="write-desc muted">
      {#if brushReady}{formatCount(pendingBrushCount)} rows painted
      {:else}Paint rows with the Brush tool first (Annotate → Brush tagging).{/if}
    </div>
    <button class="primary write-btn" disabled={!brushReady} onclick={() => atlas.commitBrush(brushColumn)}>
      Write to DataFrame…
    </button>
  </div>

  <!-- ── 5. Shape tag ── -->
  {@const shapeReady = selectedTaggableShape !== null}
  <div class="write-entry" data-write="shape-tag">
    <div class="write-row">
      <span class="write-name">Shape tag <Info id="export.addShapeTag" /></span>
      <input class="text write-col-input" type="text" bind:value={shapeTagColumn} aria-label="Shape tag column name" />
    </div>
    <div class="write-desc muted">
      {#if !atlas.shapes.length}Draw shapes first (Annotate → Shapes).
      {:else if !atlas.shapesSelectedId}Select a shape on the map first.
      {:else if !shapeReady}This shape type cannot tag points.
      {:else}Tags points inside the {selectedTaggableShape!.kind} shape.{/if}
    </div>
    <button class="primary write-btn" disabled={!shapeReady}
      onclick={() => { const id = atlas.shapesSelectedId; if (id) atlas.tagPointsInShape(id, shapeTagColumn); }}>
      Write to DataFrame…
    </button>
  </div>

  <!-- ── 6. Saved selections (M2) ── -->
  {#if savedSelExportEntries.length}
    <div class="write-entry" data-write="saved-selections">
      <div class="write-row">
        <span class="write-name">Saved selection <Info id="export.savedSelections" /></span>
      </div>
      <div class="write-desc muted">Write a saved selection to a string column.</div>
      <div class="write-fields">
        <Select
          value={savedSelExportId !== null ? String(savedSelExportId) : ''}
          ariaLabel="Saved selection to write"
          onchange={(e) => { const v = (e.target as HTMLSelectElement).value; savedSelExportId = v ? Number(v) : null; }}
        >
          <option value="" disabled>Choose selection…</option>
          {#each savedSelExportEntries as e (e.id)}
            <option value={String(e.id)} disabled={e.stale}>{e.name}{e.stale ? ' (stale)' : ''}</option>
          {/each}
        </Select>
        <input class="text write-col" type="text" placeholder="Tag label" bind:value={savedSelExportTag} aria-label="Tag label for saved selection" />
        <input class="text write-col" type="text" placeholder="Column name" bind:value={savedSelExportColumn} aria-label="Column name for saved selection" />
      </div>
      <div class="write-desc muted">
        {#if savedSelExportId !== null}
          {@const e = savedSelExportEntries.find((e) => e.id === savedSelExportId)}
          {#if e?.stale}Re-prepare the data to write this selection.
          {:else if e}Tags {formatCount(e.count)} rows as "{savedSelExportTag || '…'}" in column "{savedSelExportColumn || '…'}".
          {/if}
        {:else}Select a saved selection above.{/if}
      </div>
      <button
        class="primary write-btn"
        data-testid="saved-sel-export-write"
        disabled={savedSelExportId === null || !savedSelExportTag.trim() || !savedSelExportColumn.trim() || (savedSelExportEntries.find((e) => e.id === savedSelExportId)?.stale ?? true)}
        onclick={() => { if (savedSelExportId !== null) atlas.tagSavedSelection(savedSelExportId, savedSelExportTag, savedSelExportColumn); }}
      >Write to DataFrame…</button>
    </div>
  {/if}

  <!-- ── 7. New DataFrame from selection ── -->
  <div class="write-entry" data-write="selection-frame">
    <div class="write-row">
      <span class="write-name">New DataFrame <Info id="export.selectionToFrame" /></span>
      <span class="write-col-fixed">(new variable)</span>
    </div>
    <div class="write-desc muted">
      {#if atlas.selection}Creates a new DataFrame with {formatCount(atlas.selectedCount)} selected rows.
      {:else}Select rows first (lasso or Shift-drag).{/if}
    </div>
    <button class="primary write-btn" disabled={!atlas.selection} onclick={() => atlas.selectionToFrame()}>
      New DataFrame…
    </button>
  </div>

</Section>

<Section {atlas} id="export-code" title="Code">
  {#if showRCode}
  <div class="btn-row">
    <button onclick={() => atlas.copyRGgumap()} title="R code that computes this map with ggplot2 + ggumap, with the current data and UMAP settings">Copy as R code (ggumap)</button>
    <Info id="export.copyRGgumap" />
  </div>
  <div class="hint muted">
    Requires the ggumap package: <code>pak::pak("jeroenjanssens/ggumap")</code>
  </div>
  {/if}
  {#if showPythonCode}
  <div class="btn-row">
    <button onclick={() => atlas.copyPython()} title="Python that computes this map with umap-learn, with the current data and UMAP settings">Copy as Python (umap-learn)</button>
    <Info id="export.copyPython" />
  </div>
  <div class="btn-row">
    <button onclick={() => atlas.copyPolarsUmap()} title="Python that computes this map with polars-umap (UMAP in Rust, inside Polars), with the current data and UMAP settings">Copy as Python (polars-umap)</button>
    <Info id="export.copyPolarsUmap" />
  </div>
  <div class="btn-row">
    <button disabled={atlas.dims === 3} onclick={() => atlas.copyDataMapPlot()} title="Python that draws this map with DataMapPlot, from the coordinates and the label column in the DataFrame">Copy as DataMapPlot code</button>
    <Info id="export.copyDataMapPlot" />
  </div>
  <div class="hint muted">
    The DataMapPlot code uses umap_x and umap_y: add them first (above).
    {#if atlas.labels.clusters}Labels come from atlas_cluster (Annotate → Labels → Add clusters to DataFrame).{/if}
  </div>
  {/if}
  {#if !showRCode && !showPythonCode}
  <div class="hint muted">Code export is not yet available for this data type.</div>
  {/if}
</Section>

{#if atlas.describe?.deps?.datamapplot}
<Section {atlas} id="export-datamapplot" title="Interactive HTML (DataMapPlot)">
  {#if atlas.dims === 3}<div class="hint muted">Not available in 3D: switch Map → UMAP → Dimensions to 2D.</div>{/if}
  <div class="btn-row">
    <button disabled={!atlas.prepared || atlas.dims === 3} onclick={() => atlas.exportDataMapPlot()}
      title="Export the map as a self-contained interactive DataMapPlot HTML file (requires datamapplot)">
      Export with DataMapPlot…
    </button>
    <Info id="export.exportDataMapPlot" />
  </div>
  <div class="hint muted">
    Saves a self-contained HTML file using the current label column and hover text.
  </div>
</Section>
{/if}

<style>
  .html-export-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.6);
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .html-export-dialog {
    background: var(--vscode-editor-background, #1e1e1e);
    border: 1px solid var(--vscode-panel-border, #444);
    border-radius: 6px;
    padding: 16px;
    min-width: 320px;
    max-width: 420px;
    width: 90vw;
    max-height: 80vh;
    overflow-y: auto;
    color: var(--vscode-editor-foreground, #ccc);
    box-shadow: 0 8px 32px rgba(0,0,0,0.6);
  }
  .hed-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 12px;
  }
  .hed-title { font-weight: 600; font-size: 1.05em; }
  .hed-close {
    background: none; border: none; cursor: pointer;
    color: var(--vscode-editor-foreground, #ccc);
    font-size: 1em; padding: 2px 6px;
  }
  .hed-section-label {
    font-size: 0.85em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--vscode-descriptionForeground, #999);
    margin: 8px 0 4px;
  }
  .hed-cols {
    display: flex; flex-direction: column; gap: 2px;
    max-height: 200px; overflow-y: auto;
    margin-bottom: 10px;
  }
  .hed-col-row {
    display: flex; align-items: center; gap: 6px;
    font-size: 0.9em; cursor: pointer;
    padding: 2px 4px; border-radius: 3px;
  }
  .hed-col-row:hover { background: var(--vscode-list-hoverBackground, #333); }
  .hed-col-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hed-link-btn {
    font-size: 0.75em; padding: 1px 5px;
    background: var(--vscode-button-secondaryBackground, #3a3a3a);
    color: var(--vscode-button-secondaryForeground, #ccc);
    border: 1px solid var(--vscode-button-border, #555);
    border-radius: 3px; cursor: pointer;
  }
  .hed-link-btn.active {
    background: var(--vscode-button-background, #0e639c);
    color: var(--vscode-button-foreground, #fff);
  }
  .hed-row {
    display: flex; align-items: center; gap: 8px; margin: 6px 0;
  }
  .hed-label { font-size: 0.9em; flex: 1; }
  .hed-num { width: 80px; }
  .hed-size-hint { font-size: 0.82em; margin: 8px 0; }
  .hed-warn { color: var(--vscode-errorForeground, #f48771); margin-left: 4px; }
  .hed-actions {
    display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px;
  }

  /* ── N: write-list entries ── */
  /* ── N: write-list entries ── */
  .write-entry {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 0 8px;
    border-top: 1px solid var(--vscode-sideBarSectionHeader-border, rgba(255,255,255,0.08));
  }
  .write-entry:first-of-type {
    border-top: none;
    padding-top: 0;
  }
  .write-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .write-name {
    flex: 1 1 80px;
    font-size: 11px;
    font-weight: 600;
    color: var(--vscode-editor-foreground, #ccc);
    white-space: nowrap;
  }
  .write-col-fixed {
    font-size: 11px;
    color: var(--vscode-descriptionForeground, #999);
    font-family: var(--vscode-editor-font-family, monospace);
    white-space: nowrap;
  }
  .write-col-input {
    max-width: 130px;
  }
  .write-col-pair {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
  .write-col-pair input {
    width: 100px;
    min-width: 60px;
  }
  .write-desc {
    font-size: 11px;
    line-height: 1.4;
  }
  .write-btn {
    align-self: flex-start;
    margin-top: 2px;
  }
</style>
