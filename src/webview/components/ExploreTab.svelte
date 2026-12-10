<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import Section from './Section.svelte';
import Slider from './Slider.svelte';
import Checkbox from './controls/Checkbox.svelte';
import Info from './controls/Info.svelte';
import Select from './controls/Select.svelte';
import TooltipSection from './TooltipSection.svelte';
import Histogram from './Histogram.svelte';
import LayerList from './LayerList.svelte';
import GridPanel from './GridPanel.svelte';
import AnimateSection from './AnimateSection.svelte';
import TracksSection from './TracksSection.svelte';
import VectorsSection from './VectorsSection.svelte';
import { SEQUENTIAL } from '../color/colormaps';
import { formatCount, formatPercent, formatStat } from '../logic';

let { atlas }: { atlas: Atlas } = $props();

function onColorChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  if (v === '__clusters') {
    atlas.setColorByCluster(true);
  } else {
    atlas.setColorByCluster(false);
    atlas.setColorColumn(v === '' ? null : Number(v));
  }
}

const colorSelectValue = $derived(
  atlas.colorByCluster ? '__clusters' : atlas.colorColumn === null ? '' : String(atlas.colorColumn),
);

const numericColumns = $derived(
  (atlas.describe?.columns ?? []).filter((c) => c.kind === 'numeric' || c.kind === 'datetime'),
);

function onSizeChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  atlas.setSizeColumn(v === '' ? null : Number(v));
}

function onHistChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  atlas.setHistColumn(v === '' ? null : Number(v));
}

function onSymbolChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  atlas.setSymbolColumn(v === '' ? null : Number(v));
}

/** Categorical columns with ≤8 unique values (suitable for per-point symbol codes). */
const symbolColumns = $derived(
  (atlas.describe?.columns ?? []).filter(
    (c) => c.kind === 'categorical' && (c.n_unique_est === null || c.n_unique_est <= 8),
  ),
);

// ---- Named selections UI state -----------------------------------------------
import { isStale } from '../atlas/selections';
let saveNameInput = $state('');
let renamingId = $state<number | null>(null);
let renameInput = $state('');
let compareIdA = $state<number | null>(null);
let compareIdB = $state<number | null>(null);
let tagSavedId = $state<number | null>(null);
let tagSavedText = $state('');
let tagSavedColumn = $state('atlas_selection');

const savedEntries = $derived(
  atlas.savedSelections.map((s) => ({
    ...s,
    stale: isStale(s, atlas),
  })),
);

/** Overlay layers that have been fully described (columns are known). */
const describedOverlays = $derived(
  // overlayDescribes is a non-reactive Map; subscribe via overlayDescribesVersion so this re-runs when describes arrive.
  atlas.layers.filter(
    (l) => atlas.overlayDescribesVersion >= 0 && l.kind === 'point-overlay' && l.visible && atlas.overlayDescribes.has(l.id),
  ),
);

/** Numeric columns for the currently selected histogram layer. */
const histLayerColumns = $derived(
  atlas.histFilterLayerId
    ? (atlas.overlayDescribes.get(atlas.histFilterLayerId) ?? []).filter(
        (c) => c.kind === 'numeric' || c.kind === 'datetime',
      )
    : numericColumns,
);

// A2: reflect the user's saved color range mode in the Range select
const colorRangeValue = $derived(atlas.view.colorRangeMode ?? 'robust');
</script>

<Section {atlas} id="color" title="Color">
    {#if !atlas.controlHidden('explore.colorBy')}
    <div class="select">
      <span>Color by <Info id="explore.colorBy" /></span>
      <Select value={colorSelectValue} ariaLabel="Color by" onchange={onColorChange}>
        <option value="">None</option>
        {#if atlas.clusterCount > 0}
          <option value="__clusters">Clusters</option>
        {/if}
        {#each atlas.describe?.columns ?? [] as c (c.index)}
          {#if c.kind !== 'other'}<option value={String(c.index)}>{c.name}</option>{/if}
        {/each}
      </Select>
    </div>
    {/if}
    {#if atlas.colorByCluster && atlas.clusterCount > 0}
      {#if !atlas.controlHidden('explore.palette')}
      <div class="select">
        <span>Palette <Info id="explore.palette" /></span>
        <Select value={atlas.view.palette} ariaLabel="Palette"
          onchange={(e) => { atlas.setView({ palette: (e.target as HTMLSelectElement).value as 'map' | 'tableau' | 'cvd' }); atlas.recolorByClusters(); }}>
          <option value="map">Follows the map</option>
          <option value="tableau">Tableau 20</option>
          <option value="cvd">Color-vision-safer</option>
        </Select>
      </div>
      {/if}
    {/if}
    {#if !atlas.colorByCluster}
    {#if atlas.colorColumn !== null && atlas.describe?.columns[atlas.colorColumn]?.kind === 'numeric'}
      {#if !atlas.controlHidden('explore.treatAsCategories')}
      <Checkbox bind:checked={atlas.forceCategorical} onchange={() => atlas.requestColors()}>
        Treat as categories <Info id="explore.treatAsCategories" />
      </Checkbox>
      {/if}
    {/if}
    {#if atlas.colorMeta?.kind === 'categorical'}
      {#if !atlas.controlHidden('explore.palette')}
      <div class="select">
        <span>Palette <Info id="explore.palette" /></span>
        <Select value={atlas.view.palette} ariaLabel="Palette" onchange={(e) => atlas.setView({ palette: (e.target as HTMLSelectElement).value as 'map' | 'tableau' | 'cvd' })}>
          <option value="map">Follows the map</option>
          <option value="tableau">Tableau 20</option>
          <option value="cvd">Color-vision-safer</option>
        </Select>
      </div>
      {/if}
    {/if}
    {/if}
    {#if atlas.colorMeta?.kind === 'numeric'}
      {#if !atlas.controlHidden('explore.colormap')}
      <div class="select">
        <span>Colormap <Info id="explore.colormap" /></span>
        <Select value={atlas.view.colormap} ariaLabel="Colormap" onchange={(e) => atlas.setView({ colormap: (e.target as HTMLSelectElement).value })}>
          {#each Object.keys(SEQUENTIAL) as name}<option value={name}>{name}</option>{/each}
        </Select>
      </div>
      {/if}
      {#if atlas.colorRange}
        {@const m = atlas.colorMeta}
        {#if !atlas.controlHidden('explore.colorRange')}
        <div class="select">
          <span>Range <Info id="explore.colorRange" /></span>
          <Select value={colorRangeValue} ariaLabel="Color range" onchange={(e) => {
              const v = (e.target as HTMLSelectElement).value as 'robust' | 'full';
              atlas.view.colorRangeMode = v;
              atlas.colorRange = v === 'full' ? [m.min ?? 0, m.max ?? 1] : [m.q02 ?? 0, m.q98 ?? 1];
              atlas.recolor();
              atlas.persist();
            }}>
            <option value="robust">2nd–98th percentile</option>
            <option value="full">Min–max</option>
          </Select>
        </div>
        {/if}
      {/if}
    {/if}
    {#if !atlas.controlHidden('explore.symbolBy')}
    <div class="select">
      <span>Symbol by <Info id="explore.symbolBy" /></span>
      <Select value={atlas.symbolColumn === null ? '' : String(atlas.symbolColumn)} ariaLabel="Symbol by" onchange={onSymbolChange}>
        <option value="">None (circles)</option>
        {#each symbolColumns as c (c.index)}
          <option value={String(c.index)}>{c.name}</option>
        {/each}
      </Select>
    </div>
    {/if}
</Section>

<Section {atlas} id="size" title="Size">
  {#if !atlas.controlHidden('explore.sizeBy')}
  <div class="select">
    <span>Size by <Info id="explore.sizeBy" /></span>
    <Select value={atlas.sizeColumn === null ? '' : String(atlas.sizeColumn)} ariaLabel="Size by" onchange={onSizeChange}>
      <option value="">Uniform</option>
      {#each numericColumns as c (c.index)}
        <option value={String(c.index)}>{c.name}</option>
      {/each}
    </Select>
  </div>
  {/if}
</Section>

<Section {atlas} id="filter" title="Filter">
  {#if describedOverlays.length > 0}
    {#if !atlas.controlHidden('explore.filterLayer')}
    <div class="select">
      <span>Layer <Info id="explore.filterLayer" /></span>
      <Select value={atlas.histFilterLayerId ?? ''} ariaLabel="Histogram layer" onchange={(e) => {
        const v = (e.target as HTMLSelectElement).value;
        atlas.histFilterLayerId = v || null;
        atlas.setHistColumn(null);
      }}>
        <option value="">Base map</option>
        {#each describedOverlays as layer (layer.id)}
          <option value={layer.id}>{layer.name}</option>
        {/each}
      </Select>
    </div>
    {/if}
  {/if}
  {#if !atlas.controlHidden('explore.histFilter')}
  <div class="select">
    <span>Histogram <Info id="explore.histFilter" /></span>
    <Select value={atlas.histFilter ? String(atlas.histFilter.column) : ''} ariaLabel="Histogram filter column" onchange={(e) => {
      const v = (e.target as HTMLSelectElement).value;
      if (atlas.histFilterLayerId) {
        if (v === '') { atlas.histFilterLayerId = null; }
        else { atlas.requestHistOverlay(atlas.histFilterLayerId, Number(v)); }
      } else {
        onHistChange(e);
      }
    }}>
      <option value="">None</option>
      {#each histLayerColumns as c (c.index)}
        <option value={String(c.index)}>{c.name}</option>
      {/each}
    </Select>
    {#if atlas.histFilter && atlas.histData && (atlas.histFilter.range[0] > atlas.histData.edges[0] || atlas.histFilter.range[1] < atlas.histData.edges[atlas.histData.edges.length - 1])}
      <button class="link" style="font-size:10px;padding:1px 4px;" onclick={() => atlas.setHistRange([atlas.histData!.edges[0], atlas.histData!.edges[atlas.histData!.edges.length - 1]])} title="Reset brush to show all">Reset</button>
    {/if}
  </div>
  {#if atlas.histFilter && atlas.histData}
    <Histogram {atlas} />
    <div class="hint muted">Drag the handles to filter points; {atlas.renderVisibleCount} of {atlas.nAnchors} visible.</div>
  {:else if atlas.histFilter}
    <div class="hint muted">Loading histogram…</div>
  {:else}
    <div class="hint muted">Choose a column to show a histogram brush filter.</div>
  {/if}
  {/if}
  {#if atlas.histFilter !== null || atlas.anyHidden}
    {#if !atlas.controlHidden('explore.hiddenPoints')}
    <div class="select">
      <span>Filtered points <Info id="explore.hiddenPoints" /></span>
      <Select value={atlas.view.hiddenPoints ?? 'hide'} ariaLabel="Filtered points"
        onchange={(e) => atlas.setView({ hiddenPoints: (e.target as HTMLSelectElement).value as 'hide' | 'fade' })}>
        <option value="hide">Hide</option>
        <option value="fade">Show faded</option>
      </Select>
    </div>
    {/if}
    {#if atlas.view.hiddenPoints === 'fade'}
      <!-- Not a <label>: a label around the color input would send clicks on the button to the picker. -->
      {#if !atlas.controlHidden('explore.hiddenColor')}
      <div class="select">
        <span>Faded color <Info id="explore.hiddenColor" /></span>
        <span class="inline">
          <input type="color" class="color" value={atlas.view.hiddenColor || '#808080'} aria-label="Color of filtered points"
            oninput={(e) => atlas.setView({ hiddenColor: (e.target as HTMLInputElement).value })} />
          <button type="button" class="own-color" class:active={!atlas.view.hiddenColor} aria-pressed={!atlas.view.hiddenColor}
            title="Draw filtered points in their own color" onclick={() => atlas.setView({ hiddenColor: '' })}>Own color</button>
        </span>
      </div>
      {/if}
      {#if !atlas.controlHidden('explore.hiddenOpacity')}
      <Slider label="Faded opacity" value={atlas.view.hiddenOpacity ?? 0.15} min={0} max={1} step={0.05}
        onchange={(v) => atlas.setView({ hiddenOpacity: v })} infoId="explore.hiddenOpacity" />
      {/if}
    {/if}
  {/if}
</Section>

<Section {atlas} id="time" title="Time">
  <AnimateSection {atlas} />
  <TracksSection {atlas} />
</Section>

<Section {atlas} id="display" title="Display">
    {#if !atlas.controlHidden('explore.pointSize')}
    <Slider label="Point size" bind:value={atlas.view.pointSize} min={0.5} max={20} step={0.5} tag={undefined}
      onchange={(v) => atlas.setView({ pointSize: v })} infoId="explore.pointSize" />
    {/if}
    {#if !atlas.controlHidden('explore.opacity')}
    <Slider label="Opacity" bind:value={atlas.view.opacity} min={0.05} max={1} step={0.05}
      onchange={(v) => atlas.setView({ opacity: v })} infoId="explore.opacity" />
    {/if}
    {#if !atlas.controlHidden('explore.mode')}
    <div class="select">
      <span>Mode <Info id="explore.mode" /></span>
      <Select value={atlas.view.mode} ariaLabel="Mode" onchange={(e) => atlas.setView({ mode: (e.target as HTMLSelectElement).value as 'points' | 'density' })}>
        <option value="points">Points</option>
        <option value="density">Density (additive)</option>
      </Select>
    </div>
    {/if}
    <!-- Show points toggle (D1) -->
    {#if !atlas.controlHidden('explore.showPoints')}
    <Checkbox
      checked={atlas.view.showPoints !== false}
      onchange={(v) => atlas.setView({ showPoints: v })}>
      Show points <Info id="explore.showPoints" />
    </Checkbox>
    {/if}
    {#if !atlas.controlHidden('explore.images')}
    <Checkbox
      checked={atlas.view.images}
      disabled={!atlas.imageColumns}
      onchange={(v) => atlas.setView({ images: v })}>
      Points are images <Info id="explore.images" />
    </Checkbox>
    {#if !atlas.imageColumns}
      <div class="hint muted">No pixel columns found (numeric columns named like px0, px1, …)</div>
    {/if}
    {/if}
    {#if atlas.view.images && atlas.imageColumns && atlas.imageShape}
      {#if !atlas.controlHidden('explore.imageWidth')}
      <label class="select">
        <span>Image width <Info id="explore.imageWidth" /></span>
        <span class="inline">
          <input class="num" type="number" min="1" max={atlas.imageColumns.indices.length} value={atlas.imageShape[0]}
            onchange={(e) => atlas.setView({ imageWidth: Math.max(1, Number((e.target as HTMLInputElement).value) || 0) })} />
          <span class="muted-text">× {atlas.imageShape[1]}</span>
        </span>
      </label>
      <div class="hint muted">{atlas.imageColumns.indices.length.toLocaleString()} pixel columns ({atlas.imageColumns.first} … {atlas.imageColumns.last}). Hover a point to see its image.</div>
      {/if}
    {/if}
    {#if (atlas.view.images && atlas.imageColumns) || (atlas.tooltipOpts.imageUrlColumn !== undefined && atlas.tooltipOpts.imageUrlColumn !== null)}
      {#if !atlas.controlHidden('explore.imageInvert')}
      <div class="select">
        <span>Invert image colors <Info id="explore.imageInvert" /></span>
        <Select
          value={String(atlas.view.imageInvert)}
          ariaLabel="Invert image colors"
          onchange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            atlas.setView({ imageInvert: v === 'true' ? true : v === 'auto' ? 'auto' : false });
          }}>
          <option value="false">Off</option>
          <option value="true">On</option>
          <option value="auto">Auto (dark themes)</option>
        </Select>
      </div>
      {/if}
    {/if}
    <!-- 3D data-frame overlays -->
    {#if atlas.dims === 3}
      {#if !atlas.controlHidden('explore.orthographic3D')}
      <div class="select">
        <span>Projection <Info id="explore.orthographic3D" /></span>
        <Select
          value={atlas.view.orthographic3D ? 'orthographic' : 'perspective'}
          ariaLabel="3D projection"
          onchange={(e) => atlas.setView({ orthographic3D: (e.target as HTMLSelectElement).value === 'orthographic' })}>
          <option value="perspective">Perspective</option>
          <option value="orthographic">Orthographic</option>
        </Select>
      </div>
      {/if}
      {#if !atlas.controlHidden('explore.depthFade')}
      <Slider
        label="Depth fade"
        value={atlas.view.depthFadeStrength ?? (atlas.view.depthFade ? 1 : 0)}
        min={0} max={1} step={0.05}
        hint="Fade distant points (0 = off, 1 = full effect). 3D only."
        onchange={(v) => atlas.setView({ depthFadeStrength: v })}
        infoId="explore.depthFade" />
      {/if}
      {#if !atlas.controlHidden('explore.show3DDataBox')}
      <Checkbox
        checked={atlas.view.show3DDataBox ?? false}
        onchange={(v) => atlas.setView({ show3DDataBox: v })}>
        Data box <Info id="explore.show3DDataBox" />
      </Checkbox>
      {/if}
      {#if !atlas.controlHidden('explore.show3DFloorGrid')}
      <Checkbox
        checked={atlas.view.show3DFloorGrid ?? false}
        onchange={(v) => atlas.setView({ show3DFloorGrid: v })}>
        Floor grid <Info id="explore.show3DFloorGrid" />
      </Checkbox>
      {/if}
      {#if !atlas.controlHidden('explore.show3DGizmo')}
      <Checkbox
        checked={atlas.view.show3DGizmo ?? false}
        onchange={(v) => atlas.setView({ show3DGizmo: v })}>
        Orientation gizmo <Info id="explore.show3DGizmo" />
      </Checkbox>
      {/if}
    {/if}
    <!-- Effects: Background, Glow, Point shadows -->
    <!-- open override: search forces it open when any child matches -->
    <details class="effects-disclosure" open={atlas.settingsQuery ? atlas.settingsResults.disclosureHasMatch('effects') : undefined}>
      <summary>Effects</summary>
      <div class="effects-body">
        {#if !atlas.controlHidden('explore.background')}
        <label class="select">
          <span>Background <Info id="explore.background" /></span>
          <span class="inline">
            <input type="color" class="color" value={atlas.plotBackground()} aria-label="Plot background color"
              oninput={(e) => atlas.setView({ background: (e.target as HTMLInputElement).value })} />
            <button class="link" disabled={!atlas.view.background}
              title={atlas.view.background ? 'Follow the color theme' : 'Already following the theme'}
              onclick={() => atlas.setView({ background: '' })}>Theme</button>
          </span>
        </label>
        {/if}
        <!-- Glow toggle (works in 2D and 3D) -->
        {#if !atlas.controlHidden('explore.glow')}
        <Checkbox
          checked={atlas.view.glow ?? false}
          onchange={(v) => atlas.setView({ glow: v })}>
          Glow <Info id="explore.glow" />
        </Checkbox>
        {/if}
        {#if atlas.view.glow}
          {#if !atlas.controlHidden('explore.glowStyle')}
          <div class="select">
            <span>Style <Info id="explore.glowStyle" /></span>
            <Select
              value={atlas.view.glowStyle ?? 'sprites'}
              ariaLabel="Glow style"
              onchange={(e) => atlas.setView({ glowStyle: (e.target as HTMLSelectElement).value as 'sprites' | 'blur' })}>
              <option value="sprites">Halo (sprites)</option>
              <option value="blur">Density (blur)</option>
            </Select>
          </div>
          {/if}
          {#if !atlas.controlHidden('explore.glowStrength')}
          <Slider label="Strength" value={atlas.view.glowStrength ?? 0.4} min={0.05} max={1} step={0.05}
            hint="Overall opacity of the glow layer (0 = invisible, 1 = opaque)"
            onchange={(v) => atlas.setView({ glowStrength: v })} infoId="explore.glowStrength" />
          {/if}
          {#if !atlas.controlHidden('explore.glowRadius')}
          <Slider label="Radius" value={atlas.view.glowRadius ?? 40} min={5} max={120} step={5}
            hint="Gaussian blur radius in CSS pixels"
            onchange={(v) => atlas.setView({ glowRadius: v })} infoId="explore.glowRadius" />
          {/if}
        {/if}
        <!-- Point shadows (works in 2D and 3D) -->
        {#if !atlas.controlHidden('explore.pointShadows')}
        <Checkbox
          checked={atlas.view.pointShadows ?? false}
          onchange={(v) => atlas.setView({ pointShadows: v })}>
          Point shadows <Info id="explore.pointShadows" />
        </Checkbox>
        {/if}
        {#if atlas.view.pointShadows}
          {#if !atlas.controlHidden('explore.pointShadowOpacity')}
          <Slider label="Shadow opacity" value={atlas.view.pointShadowOpacity ?? 0.35} min={0.05} max={1} step={0.05}
            hint="Shadow peak opacity (0 = invisible, 1 = opaque)"
            onchange={(v) => atlas.setView({ pointShadowOpacity: v })} infoId="explore.pointShadowOpacity" />
          {/if}
          {#if !atlas.controlHidden('explore.pointShadowSoftness')}
          <Slider label="Softness" value={atlas.view.pointShadowSoftness ?? 2} min={0.5} max={5} step={0.5}
            hint="Shadow softness — larger values produce a wider, softer disc"
            onchange={(v) => atlas.setView({ pointShadowSoftness: v })} infoId="explore.pointShadowSoftness" />
          {/if}
        {/if}
      </div>
    </details>
</Section>

<Section {atlas} id="selection" title="Selection">
  {#if !atlas.selection}
    <div class="hint muted">Draw with the lasso or Shift-drag to select rows. <Info id="explore.selectionEmpty" /></div>
  {:else}
    <div>
      <span class="sel-count">{formatCount(atlas.selectedCount)} rows selected</span>
      <span class="muted-text">({formatPercent(atlas.selectedCount / Math.max(1, atlas.nKept))})</span>
    </div>
    {#if atlas.selectionOnAnchors}
      <div class="hint muted">Selected before all rows were placed: only the anchors are included.</div>
    {/if}
    <div class="buttons">
      <button onclick={() => atlas.clearSelection()} title="Clear the selection (Escape)">Clear</button>
      <button onclick={() => atlas.invertSelection()} title="Select the other rows instead">Invert</button>
    </div>
    <div class="buttons">
      <div class="btn-row">
        <button class="primary" disabled={atlas.comparing} onclick={() => atlas.compareSelection()}
          title="How the selected rows differ from all rows: column means and over-represented values">
          {atlas.comparing ? 'Comparing…' : 'Compare with all rows'}
        </button>
        <Info id="explore.compareSelection" />
      </div>
    </div>
    <!-- Save current selection under a name -->
    <div class="sel-save-row">
      <input
        class="text sel-name-input"
        type="text"
        placeholder="Name this selection…"
        bind:value={saveNameInput}
        aria-label="Name for the saved selection"
        onkeydown={(e) => { if (e.key === 'Enter' && saveNameInput.trim()) { atlas.saveSelection(saveNameInput); saveNameInput = ''; } }}
      />
      <button
        class="primary"
        data-testid="sel-save-btn"
        disabled={!saveNameInput.trim()}
        onclick={() => { atlas.saveSelection(saveNameInput); saveNameInput = ''; }}
        title="Save the current selection under this name"
      >Save</button>
    </div>
    <div class="hint muted">To make a DataFrame of these rows, see Export → To the DataFrame.</div>
  {/if}

  <!-- Saved selections list (always visible when there are any) -->
  {#if savedEntries.length}
    <div class="saved-label">Saved <Info id="explore.savedSelections" /></div>
    <div class="saved-list" data-testid="saved-selections-list">
      {#each savedEntries as entry (entry.id)}
        <div class="saved-item" class:stale={entry.stale} data-testid="saved-sel-{entry.id}">
          {#if renamingId === entry.id}
            <!-- Inline rename editor -->
            <div class="saved-rename-row">
              <input
                class="text sel-name-input"
                type="text"
                bind:value={renameInput}
                aria-label="New name for the selection"
                onkeydown={(e) => {
                  if (e.key === 'Enter') {
                    atlas.renameSelection(entry.id, renameInput);
                    renamingId = null;
                  } else if (e.key === 'Escape') {
                    renamingId = null;
                  }
                }}
              />
              <button onclick={() => { atlas.renameSelection(entry.id, renameInput); renamingId = null; }} title="Confirm rename">✓</button>
              <button onclick={() => { renamingId = null; }} title="Cancel rename">✕</button>
            </div>
          {:else}
            <div class="saved-item-info">
              <span class="saved-name" title={entry.name}>{entry.name}</span>
              <span class="saved-count">{formatCount(entry.count)}</span>
              {#if entry.stale}
                <span class="saved-stale" title="This selection was made with a different preparation of the data and cannot be applied.">⚠ stale</span>
              {/if}
            </div>
            <div class="saved-item-btns">
              <button
                class="icon-btn"
                disabled={entry.stale}
                onclick={() => atlas.applySelection(entry.id)}
                title={entry.stale ? 'Stale — re-prepare the data to apply this selection' : 'Apply this selection'}
                aria-label="Apply selection"
              ><span class="codicon codicon-check"></span></button>
              <button
                class="icon-btn"
                onclick={() => { renamingId = entry.id; renameInput = entry.name; }}
                title="Rename"
                aria-label="Rename selection"
              ><span class="codicon codicon-edit"></span></button>
              <button
                class="icon-btn"
                onclick={() => { tagSavedId = tagSavedId === entry.id ? null : entry.id; tagSavedText = ''; }}
                title="Write as tag"
                aria-label="Write as tag"
              ><span class="codicon codicon-tag"></span></button>
              <button
                class="icon-btn"
                onclick={() => atlas.deleteSelection(entry.id)}
                title="Delete saved selection"
                aria-label="Delete selection"
              ><span class="codicon codicon-trash"></span></button>
            </div>
          {/if}
          {#if tagSavedId === entry.id}
            <!-- Write as tag: inline form -->
            <div class="saved-tag-form">
              <input class="text" type="text" placeholder="Tag label" bind:value={tagSavedText} aria-label="Tag label for saved selection" />
              <input class="text" type="text" placeholder="Column name" bind:value={tagSavedColumn} aria-label="Column name for saved selection tag" />
              <div class="buttons">
                <button
                  class="primary"
                  data-testid="saved-sel-tag-write"
                  disabled={!tagSavedText.trim() || !tagSavedColumn.trim() || entry.stale}
                  onclick={() => { atlas.tagSavedSelection(entry.id, tagSavedText, tagSavedColumn); tagSavedId = null; }}
                >Write to DataFrame…</button>
                <button onclick={() => { tagSavedId = null; }}>Cancel</button>
              </div>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  <!-- Compare A with B -->
  {#if savedEntries.filter((e) => !e.stale).length >= 2}
    <div class="compare-ab" data-testid="compare-ab">
      <div class="saved-label">Compare A with B <Info id="explore.compareAvsB" /></div>
      <div class="compare-ab-row">
        <Select
          value={compareIdA !== null ? String(compareIdA) : ''}
          ariaLabel="Selection A"
          onchange={(e) => { const v = (e.target as HTMLSelectElement).value; compareIdA = v ? Number(v) : null; }}
        >
          <option value="" disabled>A…</option>
          {#each savedEntries.filter((e) => !e.stale) as e (e.id)}
            <option value={String(e.id)}>{e.name}</option>
          {/each}
        </Select>
        <span class="compare-ab-sep">vs</span>
        <Select
          value={compareIdB !== null ? String(compareIdB) : ''}
          ariaLabel="Selection B"
          onchange={(e) => { const v = (e.target as HTMLSelectElement).value; compareIdB = v ? Number(v) : null; }}
        >
          <option value="" disabled>B…</option>
          {#each savedEntries.filter((e) => !e.stale) as e (e.id)}
            <option value={String(e.id)}>{e.name}</option>
          {/each}
        </Select>
      </div>
      <button
        class="primary"
        data-testid="compare-ab-btn"
        disabled={compareIdA === null || compareIdB === null || compareIdA === compareIdB || atlas.comparing}
        onclick={() => { if (compareIdA !== null && compareIdB !== null) atlas.compareAvsB(compareIdA, compareIdB); }}
      >{atlas.comparing ? 'Comparing…' : 'Compare →'}</button>
    </div>
  {/if}

  <!-- Comparison result (shared between compareSelection and compareAvsB) -->
  {#if atlas.comparison}
    {@const c = atlas.comparison}
    <div class="compare" aria-label="Comparison result">
      {#if atlas.comparisonLabel}
        <div class="compare-heading" data-testid="compare-heading">{atlas.comparisonLabel}</div>
      {/if}
      {#if c.categorical.length}
        <h3>Over-represented values</h3>
        {#each c.categorical as r (r.column + '\u0000' + r.value)}
          <div class="row" title="{r.column} = {r.value === '' ? '(missing)' : r.value}: {formatPercent(r.shareSelected)} of the selection, {formatPercent(r.shareAll)} of all rows">
            <span class="name">{r.column} = {r.value === '' ? '(missing)' : r.value}</span>
            <span class="val">{formatPercent(r.shareSelected)} vs {formatPercent(r.shareAll)}</span>
            <div class="bar"><span style="left:0; width:{Math.round(r.shareSelected * 100)}%"></span></div>
          </div>
        {/each}
      {/if}
      {#if c.numeric.length}
        <h3>Largest differences in means</h3>
        {#each c.numeric as r (r.column)}
          <div class="row" title="{r.column}: mean {formatStat(r.meanSelected, r.isDatetime)} in the selection, {formatStat(r.meanAll, r.isDatetime)} overall ({r.effect >= 0 ? '+' : ''}{r.effect.toFixed(2)} standard deviations)">
            <span class="name">{r.effect >= 0 ? '↑' : '↓'} {r.column}</span>
            <span class="val">{formatStat(r.meanSelected, r.isDatetime)} vs {formatStat(r.meanAll, r.isDatetime)}</span>
            <div class="bar"><span class:neg={r.effect < 0} style="left:0; width:{Math.round(Math.min(1, Math.abs(r.effect) / 3) * 100)}%"></span></div>
          </div>
        {/each}
      {/if}
      {#if !c.categorical.length && !c.numeric.length}
        <div class="hint muted">No column differs noticeably.</div>
      {/if}
      <div class="hint muted">
        {`Means of the selection vs. the baseline; bars: difference in standard deviations (full at 3).${c.sampled ? ' Based on a random sample of up to 50,000 rows.' : ''}`}
      </div>
    </div>
  {/if}
</Section>

<Section {atlas} id="layers" title="Layers">
  <LayerList {atlas} />
  <Info id="layers.visibility" />
</Section>

<VectorsSection {atlas} />

<GridPanel {atlas} />

<TooltipSection {atlas} />
