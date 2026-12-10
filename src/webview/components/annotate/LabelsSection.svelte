<script lang="ts">
import { MAX_LABELS, type Atlas } from '../../atlas.svelte';
import Section from '../Section.svelte';
import Slider from '../Slider.svelte';
import Checkbox from '../controls/Checkbox.svelte';
import Info from '../controls/Info.svelte';
import Select from '../controls/Select.svelte';
import NumberInput from '../controls/NumberInput.svelte';
import FontPicker from '../controls/FontPicker.svelte';
import { formatCount } from '../../logic';

let { atlas }: { atlas: Atlas } = $props();

const labelColumns = $derived(
  (atlas.describe?.columns ?? []).filter(
    (c) =>
      c.kind === 'categorical' ||
      c.kind === 'bool' ||
      (c.kind === 'numeric' && /int/i.test(c.dtype) && (c.n_unique_est ?? Infinity) <= MAX_LABELS),
  ),
);
const meta = $derived(atlas.labelMeta);
const sameAsColor = $derived(
  atlas.labels.column !== null && atlas.labels.column === atlas.colorColumn && atlas.colorMeta?.kind === 'categorical',
);
const source = $derived(
  atlas.labels.clusters ? 'clusters' : atlas.labels.column === null ? '' : String(atlas.labels.column),
);
const detailNames = ['Coarsest', 'Coarse', 'Medium', 'Fine', 'Finest'];
const labelsOn = $derived(atlas.labels.column !== null || atlas.labels.clusters);

function onLabelChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  atlas.setLabelSource(v === '' ? null : v === 'clusters' ? 'clusters' : Number(v));
}
function onNameByChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  atlas.setLabelOptions({ nameBy: v === 'number' || v === 'features' ? v : Number(v) });
}
function onFineColumnChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  atlas.setLabelOptions({ fineColumn: v === '' ? null : Number(v) });
}

// Highlights helpers (from LabelHighlightsSection)
const availableGroups = $derived(atlas.labels.clusters ? atlas.clusterNames : (atlas.labelMeta?.categories ?? []));
function toggleHighlight(name: string, on: boolean) {
  const existing = atlas.labels.highlightGroups ?? [];
  if (on && !existing.includes(name)) {
    atlas.setLabelOptions({ highlightGroups: [...existing, name] });
  } else if (!on) {
    atlas.setLabelOptions({ highlightGroups: existing.filter((g) => g !== name) });
  }
}
function removeHighlight(name: string) {
  atlas.setLabelOptions({ highlightGroups: (atlas.labels.highlightGroups ?? []).filter((g) => g !== name) });
}

// Positions helpers (from LabelPositionsSection)
const movedLabels = $derived(Object.keys(atlas.labels.dragOffsets ?? {}));
const isFrozen = $derived(!!atlas.labels.frozenAroundLayout && Object.keys(atlas.labels.frozenAroundLayout).length > 0);
const isAround = $derived((atlas.labels.labelStyle ?? 'over') === 'around');
</script>

<Section {atlas} id="labels" title="Labels">
  {#if atlas.dims === 3}<div class="hint muted">In 3D, labels are drawn over the points and automatic clusters are outlined with boxes. Labels around the map need 2D (Layout → UMAP → Dimensions).</div>{/if}
  {#if !atlas.controlHidden('labels.labelBy')}
  <div class="select">
    <span>Label by <Info id="labels.labelBy" /></span>
    <Select value={source} ariaLabel="Label by" onchange={onLabelChange}>
      <option value="">None</option>
      <option value="clusters">Automatic clusters</option>
      {#if labelColumns.length}
        <optgroup label="Columns">
          {#each labelColumns as c (c.index)}<option value={String(c.index)}>{c.name}</option>{/each}
        </optgroup>
      {/if}
    </Select>
  </div>
  {/if}

  {#if !labelsOn}
    <div class="hint muted">Select a column or automatic clusters to show labels on the map.</div>
  {/if}

  {#if labelsOn}
    <!-- Label style (over / around): moved above placement per study inventory #19 -->
    {#if !atlas.controlHidden('labels.labelStyle')}
    <div class="select">
      <span>Label style <Info id="labels.labelStyle" /></span>
      <Select value={atlas.dims === 3 ? 'over' : (atlas.labels.labelStyle ?? 'over')} disabled={atlas.dims === 3} ariaLabel="Label style"
        onchange={(e) => atlas.setLabelOptions({ labelStyle: (e.target as HTMLSelectElement).value as 'over' | 'around' })}>
        <option value="over">Over the points</option>
        <option value="around">Around the map</option>
      </Select>
    </div>
    {/if}

    {#if isAround}
      {#if !atlas.controlHidden('labels.leaderStyle')}
      <div class="select">
        <span>Leader style <Info id="labels.leaderStyle" /></span>
        <Select value={atlas.labels.leaderStyle ?? 'straight'} ariaLabel="Leader style"
          onchange={(e) => atlas.setLabelOptions({ leaderStyle: (e.target as HTMLSelectElement).value as 'straight' | 'curved' | 'wedge' })}>
          <option value="straight">Straight</option>
          <option value="curved">Curved</option>
          <option value="wedge">Wedge</option>
        </Select>
      </div>
      {/if}
      {#if !atlas.controlHidden('labels.leaderColor')}
      <div class="select">
        <span>Leader color <Info id="labels.leaderColor" /></span>
        <Select value={atlas.labels.leaderColor ?? 'cluster'} ariaLabel="Leader color"
          onchange={(e) => atlas.setLabelOptions({ leaderColor: (e.target as HTMLSelectElement).value as 'cluster' | 'grey' })}>
          <option value="cluster">Like the cluster</option>
          <option value="grey">Gray</option>
        </Select>
      </div>
      {/if}
      {#if !atlas.controlHidden('labels.leaderWidth')}
      <Slider label="Leader width" value={atlas.labels.leaderWidth ?? 1.5} min={0.5} max={8} step={0.5}
        hint="Stroke width of the leader lines in CSS pixels"
        onchange={(v) => atlas.setLabelOptions({ leaderWidth: v })} infoId="labels.leaderWidth" />
      {/if}
    {:else}
      <!-- Placement (only for over-the-points style) -->
      {#if !atlas.controlHidden('labels.placement')}
      <div class="select">
        <span>Placement <Info id="labels.placement" /></span>
        <Select value={atlas.labels.placement ?? 'peak'} ariaLabel="Label placement"
          onchange={(e) => atlas.setLabelOptions({ placement: (e.target as HTMLSelectElement).value as 'peak' | 'medoid' | 'regions' })}>
          <option value="peak">Densest spot (one per group)</option>
          <option value="medoid">Center (medoid, one per group)</option>
          <option value="regions">Every region (can repeat)</option>
        </Select>
      </div>
      {/if}
      {#if atlas.labels.placement === 'regions'}
        {#if !atlas.controlHidden('labels.maxPerGroup')}
        <Slider label="Labels per group" value={atlas.labels.maxPerGroup ?? 3} min={1} max={10}
          hint="At most this many labels for one group: one per separate region of its points, largest first"
          onchange={(v) => atlas.setLabelOptions({ maxPerGroup: v })} infoId="labels.maxPerGroup" />
        {/if}
        {#if !atlas.controlHidden('labels.minRegionShare')}
        <Slider label="Smallest region (%)" value={Math.round((atlas.labels.minRegionShare ?? 0.1) * 100)} min={1} max={50}
          hint="A further region needs at least this share of its group's points to get a label"
          onchange={(v) => atlas.setLabelOptions({ minRegionShare: v / 100 })} infoId="labels.minRegionShare" />
        {/if}
      {/if}
      {#if !atlas.controlHidden('labels.maxLabels')}
      <div class="select">
        <span>Max labels <Info id="labels.maxLabels" /></span>
        <NumberInput value={atlas.labels.maxLabels ?? 0} min={0} max={1000} step={1} ariaLabel="Maximum number of labels"
          onchange={(e) => atlas.setLabelOptions({ maxLabels: Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)) })} />
      </div>
      {/if}
    {/if}

    {#if atlas.labels.clusters}
      {#if !atlas.controlHidden('labels.detail')}
      <Slider label="Detail" value={atlas.labels.detail} min={1} max={5} format={(v) => detailNames[v - 1] ?? ''}
        hint="How finely the layout is split into clusters: 1 gives fewer, larger clusters; 5 more, smaller ones"
        onchange={(v) => atlas.setLabelOptions({ detail: v })} infoId="labels.detail" />
      {/if}
      {#if !atlas.controlHidden('labels.multiLevel')}
      <Checkbox
        checked={atlas.labels.multiLevel ?? false}
        onchange={(v) => atlas.setLabelOptions({ multiLevel: v })}>
        Show two levels of detail <Info id="labels.multiLevel" />
      </Checkbox>
      {/if}
      {#if !atlas.controlHidden('labels.nameBy')}
      <div class="select">
        <span>Name by <Info id="labels.nameBy" /></span>
        <Select value={String(atlas.labels.nameBy)} ariaLabel="Name clusters by" onchange={onNameByChange}>
          <option value="number">Number</option>
          <option value="features">Distinguishing columns</option>
          {#if labelColumns.length}
            <optgroup label="Most common value of">
              {#each labelColumns as c (c.index)}<option value={String(c.index)}>{c.name}</option>{/each}
            </optgroup>
          {/if}
        </Select>
      </div>
      {/if}
      {#if !atlas.controlHidden('labels.outlines')}
      <Checkbox
        checked={atlas.labels.outlines}
        onchange={(v) => atlas.setLabelOptions({ outlines: v })}>
        Show outlines <Info id="labels.outlines" />
      </Checkbox>
      {/if}
      {#if atlas.labels.outlines}
        {#if !atlas.controlHidden('labels.outlineStyle')}
        <div class="select">
          <span>Outline style <Info id="labels.outlineStyle" /></span>
          <Select
            value={atlas.dims === 3 ? 'box' : (atlas.labels.outlineStyle ?? 'hull')}
            disabled={atlas.dims === 3}
            ariaLabel="Outline style"
            onchange={(e) => atlas.setLabelOptions({ outlineStyle: (e.target as HTMLSelectElement).value as 'hull' | 'box' })}>
            <option value="hull">Hull (2D only)</option>
            <option value="box">Box</option>
          </Select>
        </div>
        {/if}
        {#if atlas.dims === 3}<div class="hint muted">Box is the only outline style in 3D.</div>{/if}
      {/if}
      {#if !atlas.controlHidden('labels.addToFrame')}
      <div class="btn-row">
        <button data-write="clusters" disabled={!atlas.clusterCount || atlas.clustering} onclick={() => atlas.clustersToFrame('atlas_cluster')}
          title="Write each row's cluster name into the column atlas_cluster of the DataFrame (rows in no cluster: missing)">Write to DataFrame…</button>
        <Info id="labels.addToFrame" />
      </div>
      {/if}
      <div class="hint muted">
        {#if atlas.clustering}
          Finding clusters…
        {:else if atlas.clusterCount}
          {formatCount(atlas.clusterCount)} clusters, found in the density of the layout when it settles.
          {#if atlas.labels.nameBy === 'features'}Names show the columns whose means differ most (↑ higher, ↓ lower).{/if}
        {:else if atlas.phase === 'embedding'}
          Clusters are found when the layout settles.
        {:else}
          No clusters yet.
        {/if}
      </div>
    {:else if atlas.labels.column !== null}
      <!-- Second (finer) column for multi-level column labels -->
      {#if !atlas.controlHidden('labels.fineColumn')}
      <div class="select">
        <span>Fine labels by <Info id="labels.fineColumn" /></span>
        <Select value={atlas.labels.fineColumn !== null && atlas.labels.fineColumn !== undefined ? String(atlas.labels.fineColumn) : ''} ariaLabel="Fine label column" onchange={onFineColumnChange}>
          <option value="">None</option>
          {#if labelColumns.length}
            {#each labelColumns as c (c.index)}
              {#if c.index !== atlas.labels.column}
                <option value={String(c.index)}>{c.name}</option>
              {/if}
            {/each}
          {/if}
        </Select>
      </div>
      {/if}
    {/if}
    {#if labelColumns.length === 0 && !atlas.labels.clusters}
      <div class="hint muted">No column to label by: labels need a text, categorical, boolean or integer column.</div>
    {/if}

    {#if !atlas.controlHidden('labels.minSize')}
    <Slider label="Smallest label" bind:value={atlas.labels.minSize} min={6} max={40}
      hint="Font size (pixels) of labels for the smallest groups"
      onchange={(v) => atlas.setLabelOptions({ minSize: v, maxSize: Math.max(v, atlas.labels.maxSize) })}
      infoId="labels.minSize" />
    {/if}
    {#if !atlas.controlHidden('labels.maxSize')}
    <Slider label="Largest label" bind:value={atlas.labels.maxSize} min={6} max={64}
      hint="Font size (pixels) of the label of the largest group"
      onchange={(v) => atlas.setLabelOptions({ maxSize: v, minSize: Math.min(v, atlas.labels.minSize) })}
      infoId="labels.maxSize" />
    {/if}
    {#if !atlas.controlHidden('labels.colorText')}
    {#if sameAsColor}
      <Checkbox
        checked={atlas.labels.colorText}
        onchange={(v) => atlas.setLabelOptions({ colorText: v })}>
        Color labels like the points <Info id="labels.colorText" />
      </Checkbox>
    {/if}
    {/if}
    {#if atlas.labels.clusters}
      {#if atlas.labelCount}<div class="hint muted">Bigger clusters get bigger labels. Labels that would overlap are hidden; zoom in to see more.</div>{/if}
    {:else if meta}
      <div class="hint muted">
        {formatCount(atlas.labelCount)} labels{#if meta.nUnique > meta.categories.length}, for the {formatCount(meta.categories.length)} most frequent of {formatCount(meta.nUnique)} values{/if}.
        Bigger groups get bigger labels. Labels that would overlap are hidden; zoom in to see more.
      </div>
    {:else}
      <div class="hint muted">Loading labels…</div>
    {/if}

    <!-- ── Appearance disclosure (typography + scale) — starts collapsed ── -->
    <!-- Using inverted-key persistence: 'labelTypography_open' in atlas.ui.closed means "user has opened it" -->
    <!-- Search overrides: open when any child matches -->
    <details
      class="group"
      data-section="labelTypography"
      open={atlas.settingsQuery ? atlas.settingsResults.disclosureHasMatch('labelTypography') : atlas.ui.closed.includes('labelTypography_open')}
      ontoggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        // Add to closed = "explicitly opened"; remove from closed = "explicitly closed"
        atlas.setSectionOpen('labelTypography_open', !isOpen);
      }}>
      <summary>
        <span class="codicon {atlas.ui.closed.includes('labelTypography_open') ? 'codicon-chevron-down' : 'codicon-chevron-right'}" aria-hidden="true"></span>
        Appearance
      </summary>
      <div class="section">
      {#if !atlas.controlHidden('labels.fontFamily')}
      <div class="select">
        <span>Font <Info id="labels.fontFamily" /></span>
        <FontPicker value={atlas.labels.fontFamily ?? ''} ariaLabel="Label font" onchange={(f) => atlas.setLabelOptions({ fontFamily: f })} />
      </div>
      {/if}
      {#if !atlas.controlHidden('labels.fontWeight')}
      <Slider label="Font weight" value={atlas.labels.fontWeight ?? 600} min={100} max={900} step={100}
        hint="Base font weight for all labels (100 = thin, 400 = regular, 700 = bold, 900 = black)"
        onchange={(v) => atlas.setLabelOptions({ fontWeight: v })} infoId="labels.fontWeight" />
      {/if}
      {#if !atlas.controlHidden('labels.minFontWeight')}
      <Slider label="Min weight (small groups)" value={atlas.labels.minFontWeight ?? 400} min={100} max={900} step={100}
        hint="Font weight for the label of the smallest group; smaller groups get lighter labels"
        onchange={(v) => atlas.setLabelOptions({ minFontWeight: v, maxFontWeight: Math.max(v, atlas.labels.maxFontWeight ?? 700) })}
        infoId="labels.minFontWeight" />
      {/if}
      {#if !atlas.controlHidden('labels.maxFontWeight')}
      <Slider label="Max weight (large groups)" value={atlas.labels.maxFontWeight ?? 700} min={100} max={900} step={100}
        hint="Font weight for the label of the largest group; larger groups get heavier labels"
        onchange={(v) => atlas.setLabelOptions({ maxFontWeight: v, minFontWeight: Math.min(v, atlas.labels.minFontWeight ?? 400) })}
        infoId="labels.maxFontWeight" />
      {/if}
      {#if !atlas.controlHidden('labels.wrapWidth')}
      <div class="select">
        <span>Wrap width (chars) <Info id="labels.wrapWidth" /></span>
        <NumberInput value={atlas.labels.wrapWidth ?? 9} min={0} max={80} step={1} ariaLabel="Wrap width"
          onchange={(e) => atlas.setLabelOptions({ wrapWidth: Number((e.target as HTMLInputElement).value) })} />
      </div>
      {/if}
      {#if !atlas.controlHidden('labels.lineSpacing')}
      <Slider label="Line spacing" value={atlas.labels.lineSpacing ?? 0.95} min={0.5} max={3} step={0.05}
        hint="Line height multiplier for multi-line labels"
        onchange={(v) => atlas.setLabelOptions({ lineSpacing: v })} infoId="labels.lineSpacing" />
      {/if}
      {#if !atlas.controlHidden('labels.haloWidth')}
      <Slider label="Halo width" value={atlas.labels.haloWidth ?? 10} min={0} max={30}
        hint="Width of the outline/halo drawn behind each label for readability"
        onchange={(v) => atlas.setLabelOptions({ haloWidth: v })} infoId="labels.haloWidth" />
      {/if}
      {#if !atlas.controlHidden('labels.haloColor')}
      <div class="select">
        <span>Halo color <Info id="labels.haloColor" /></span>
        <input class="ctrl-color" type="color" value={atlas.labels.haloColor || '#000000'}
          title="Halo color. Leave the default to match the map background."
          onchange={(e) => atlas.setLabelOptions({ haloColor: (e.target as HTMLInputElement).value })} />
        <button class="small" onclick={() => atlas.setLabelOptions({ haloColor: '' })} title="Reset to auto (match map background)">Auto</button>
      </div>
      {/if}
      {#if !atlas.controlHidden('labels.textCase')}
      <div class="select">
        <span>Letter case <Info id="labels.textCase" /></span>
        <Select value={atlas.labels.textCase ?? 'asis'} ariaLabel="Letter case" onchange={(e) => atlas.setLabelOptions({ textCase: (e.target as HTMLSelectElement).value as 'asis' | 'upper' })}>
          <option value="asis">As is</option>
          <option value="upper">UPPERCASE</option>
        </Select>
      </div>
      {/if}
      {#if !atlas.controlHidden('labels.scaleTextWithZoom')}
      <Checkbox
        checked={atlas.labels.scaleTextWithZoom ?? false}
        onchange={(v) => atlas.setLabelOptions({ scaleTextWithZoom: v })}>
        Scale text with zoom <Info id="labels.scaleTextWithZoom" />
      </Checkbox>
      <div class="hint muted">Off: label size stays fixed in pixels. On: text scales with the data (useful for figure export).</div>
      {/if}
    </div>
    </details>

    <!-- ── Highlights disclosure — starts collapsed ── -->
    <!-- Search overrides: open when any child matches -->
    <details
      class="group"
      data-section="labelHighlights"
      open={atlas.settingsQuery ? atlas.settingsResults.disclosureHasMatch('labelHighlights') : atlas.ui.closed.includes('labelHighlights_open')}
      ontoggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        atlas.setSectionOpen('labelHighlights_open', !isOpen);
      }}>
      <summary>
        <span class="codicon {atlas.ui.closed.includes('labelHighlights_open') ? 'codicon-chevron-down' : 'codicon-chevron-right'}" aria-hidden="true"></span>
        Highlights
      </summary>
      <div class="section">
        <div class="hint muted">Groups shown as filled badges (cluster color, white text). <Info id="labels.highlightGroups" /></div>
        {#if availableGroups.length === 0}
          <div class="hint muted">No groups to highlight yet.</div>
        {:else}
          <div class="highlight-group-list">
            {#each availableGroups as g, i (i)}
              <Checkbox
                checked={(atlas.labels.highlightGroups ?? []).includes(g)}
                onchange={(v) => toggleHighlight(g, v)}>
                {g}
              </Checkbox>
            {/each}
          </div>
        {/if}
        {#if (atlas.labels.highlightGroups ?? []).length}
          <div class="tag-list">
            {#each atlas.labels.highlightGroups ?? [] as g}
              <span class="tag">
                {g}
                <button class="tag-remove" onclick={() => removeHighlight(g)} title="Remove">&times;</button>
              </span>
            {/each}
          </div>
        {/if}
      </div>
    </details>

    <!-- ── Positions disclosure — starts collapsed ── -->
    <!-- Search overrides: open when any child matches -->
    <details
      class="group"
      data-section="labelPositions"
      open={atlas.settingsQuery ? atlas.settingsResults.disclosureHasMatch('labelPositions') : atlas.ui.closed.includes('labelPositions_open')}
      ontoggle={(e) => {
        const isOpen = (e.currentTarget as HTMLDetailsElement).open;
        atlas.setSectionOpen('labelPositions_open', !isOpen);
      }}>
      <summary>
        <span class="codicon {atlas.ui.closed.includes('labelPositions_open') ? 'codicon-chevron-down' : 'codicon-chevron-right'}" aria-hidden="true"></span>
        Positions
      </summary>
      <div class="section">
        <div class="hint muted">Drag a label on the map (pan mode) to move it. Right-click to reset a single label's position.</div>
        {#if movedLabels.length}
          <div class="hint muted">{movedLabels.length} label{movedLabels.length === 1 ? '' : 's'} moved: {movedLabels.join(', ')}</div>
          <div class="btn-row">
            <button onclick={() => atlas.resetAllDragOffsets()}>Reset all label positions</button>
            <Info id="labels.resetPositions" />
          </div>
        {:else}
          <div class="hint muted">No labels have been moved.</div>
        {/if}
        {#if isAround}
          <div class="btn-row">
            {#if isFrozen}
              <button onclick={() => atlas.setLabelOptions({ frozenAroundLayout: undefined })}>Unfreeze layout <Info id="labels.thawLayout" /></button>
            {:else}
              <button onclick={() => atlas.freezeAroundLayout()}>Freeze layout <Info id="labels.freezeLayout" /></button>
            {/if}
          </div>
        {/if}
      </div>
    </details>
  {/if}
  <div class="hint muted">
    <button class="export-link" onclick={() => { atlas.setTab('export'); atlas.setSectionOpen('export-frame', true); }}>
      All writes: Export → To the DataFrame
    </button>
  </div>
</Section>

<style>
  .export-link {
    background: none;
    border: none;
    color: var(--vscode-textLink-foreground, #3794ff);
    cursor: pointer;
    padding: 0;
    font: inherit;
    font-size: 11px;
    text-decoration: underline;
    text-align: left;
  }
  .export-link:hover { color: var(--vscode-textLink-activeForeground, #3794ff); }


  /* Inline disclosure sections (collapsed by default, mimic Section.svelte) */
  details.group {
    border-top: 1px solid var(--vscode-sideBarSectionHeader-border, rgba(255,255,255,0.12));
    margin-top: 2px;
  }
  details.group summary {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    cursor: pointer;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--vscode-sideBarSectionHeader-foreground, inherit);
    user-select: none;
    list-style: none;
  }
  details.group summary::-webkit-details-marker { display: none; }
  details.group .section {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px 6px 6px;
  }
  .ctrl-color {
    width: 32px;
    height: 22px;
    padding: 1px;
    border: 1px solid var(--vscode-input-border, #3c3c3c);
    border-radius: 3px;
    cursor: pointer;
    background: none;
  }
  button.small {
    padding: 2px 8px;
    font-size: 12px;
  }
  .highlight-group-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 160px;
    overflow-y: auto;
  }
  .tag-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
  }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 1px 6px 1px 8px;
    border-radius: 999px;
    border: 1px solid var(--vscode-badge-background, #3a3d41);
    background: var(--vscode-badge-background, #3a3d41);
    color: var(--vscode-badge-foreground, #ffffff);
    font-size: 11px;
  }
  .tag-remove {
    background: none;
    border: none;
    cursor: pointer;
    color: inherit;
    opacity: 0.7;
    padding: 0 2px;
    font-size: 13px;
    line-height: 1;
  }
  .tag-remove:hover {
    opacity: 1;
  }
</style>
