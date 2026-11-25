<script lang="ts">
  import { MAX_LABELS, type Atlas } from '../../atlas.svelte';
  import Section from '../Section.svelte';
  import Slider from '../Slider.svelte';
  import Checkbox from '../controls/Checkbox.svelte';
  import Info from '../controls/Info.svelte';
  import Select from '../controls/Select.svelte';
  import NumberInput from '../controls/NumberInput.svelte';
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
  const sameAsColor = $derived(atlas.labels.column !== null && atlas.labels.column === atlas.colorColumn && atlas.colorMeta?.kind === 'categorical');
  const source = $derived(atlas.labels.clusters ? 'clusters' : atlas.labels.column === null ? '' : String(atlas.labels.column));
  const detailNames = ['Coarsest', 'Coarse', 'Medium', 'Fine', 'Finest'];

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
</script>

<Section {atlas} id="labels" title="Labels">
  {#if atlas.dims === 3}<div class="hint muted">In 3D, labels are drawn over the points and automatic clusters are outlined with boxes. A dragged label moves in the camera plane at its own depth. Labels around the map need 2D (Map → UMAP → Dimensions).</div>{/if}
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
  {#if (atlas.labels.clusters || atlas.labels.column !== null) && atlas.labels.labelStyle !== 'around'}
    <div class="select">
      <span>Placement <Info id="labels.placement" /></span>
      <Select value={atlas.labels.placement ?? 'peak'} ariaLabel="Label placement"
        onchange={(e) => atlas.setLabelOptions({ placement: (e.target as HTMLSelectElement).value as 'peak' | 'medoid' | 'regions' })}>
        <option value="peak">Densest spot (one per group)</option>
        <option value="medoid">Center (medoid, one per group)</option>
        <option value="regions">Every region (can repeat)</option>
      </Select>
    </div>
    {#if atlas.labels.placement === 'regions'}
      <Slider label="Labels per group" value={atlas.labels.maxPerGroup ?? 3} min={1} max={10}
        hint="At most this many labels for one group: one per separate region of its points, largest first"
        onchange={(v) => atlas.setLabelOptions({ maxPerGroup: v })} infoId="labels.maxPerGroup" />
      <Slider label="Smallest region (%)" value={Math.round((atlas.labels.minRegionShare ?? 0.1) * 100)} min={1} max={50}
        hint="A further region needs at least this share of its group's points to get a label"
        onchange={(v) => atlas.setLabelOptions({ minRegionShare: v / 100 })} infoId="labels.minRegionShare" />
    {/if}
    <div class="select">
      <span>Max labels <Info id="labels.maxLabels" /></span>
      <NumberInput value={atlas.labels.maxLabels ?? 0} min={0} max={1000} step={1} ariaLabel="Maximum number of labels"
        onchange={(e) => atlas.setLabelOptions({ maxLabels: Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)) })} />
    </div>
    <div class="hint muted">0 shows every label that fits; overlapping labels are hidden, largest first.</div>
  {/if}
  {#if atlas.labels.clusters}
    <Slider label="Detail" value={atlas.labels.detail} min={1} max={5} format={(v) => detailNames[v - 1] ?? ''}
      hint="How finely the layout is split into clusters: 1 gives fewer, larger clusters; 5 more, smaller ones"
      onchange={(v) => atlas.setLabelOptions({ detail: v })} infoId="labels.detail" />
    <Checkbox
      checked={atlas.labels.multiLevel ?? false}
      onchange={(v) => atlas.setLabelOptions({ multiLevel: v })}>
      Show two levels of detail <Info id="labels.multiLevel" />
    </Checkbox>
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
    <Checkbox
      checked={atlas.labels.outlines}
      onchange={(v) => atlas.setLabelOptions({ outlines: v })}>
      Show outlines <Info id="labels.outlines" />
    </Checkbox>
    {#if atlas.labels.outlines}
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
      {#if atlas.dims === 3}<div class="hint muted">Box is the only outline style in 3D.</div>{/if}
    {/if}
    <div class="btn-row">
      <button disabled={!atlas.clusterCount || atlas.clustering} onclick={() => atlas.clustersToFrame('atlas_cluster')}
        title="Write each row's cluster name into the column atlas_cluster of the DataFrame (rows in no cluster: missing)">Add clusters to DataFrame</button>
      <Info id="labels.addToFrame" />
    </div>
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
    <!-- A8: second (finer) column for column labels -->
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
  {#if labelColumns.length === 0 && !atlas.labels.clusters}
    <div class="hint muted">No column to label by: labels need a text, categorical, boolean or integer column.</div>
  {/if}
  {#if atlas.labels.column !== null || atlas.labels.clusters}
    <!-- A11: label style (over / around) -->
    <div class="select">
      <span>Label style <Info id="labels.labelStyle" /></span>
      <Select value={atlas.dims === 3 ? 'over' : (atlas.labels.labelStyle ?? 'over')} disabled={atlas.dims === 3} ariaLabel="Label style"
        onchange={(e) => atlas.setLabelOptions({ labelStyle: (e.target as HTMLSelectElement).value as 'over' | 'around' })}>
        <option value="over">Over the points</option>
        <option value="around">Around the map</option>
      </Select>
    </div>
    {#if (atlas.labels.labelStyle ?? 'over') === 'around'}
      <div class="select">
        <span>Leader style <Info id="labels.leaderStyle" /></span>
        <Select value={atlas.labels.leaderStyle ?? 'straight'} ariaLabel="Leader style"
          onchange={(e) => atlas.setLabelOptions({ leaderStyle: (e.target as HTMLSelectElement).value as 'straight' | 'curved' | 'wedge' })}>
          <option value="straight">Straight</option>
          <option value="curved">Curved</option>
          <option value="wedge">Wedge</option>
        </Select>
      </div>
      <div class="select">
        <span>Leader color <Info id="labels.leaderColor" /></span>
        <Select value={atlas.labels.leaderColor ?? 'cluster'} ariaLabel="Leader color"
          onchange={(e) => atlas.setLabelOptions({ leaderColor: (e.target as HTMLSelectElement).value as 'cluster' | 'grey' })}>
          <option value="cluster">Like the cluster</option>
          <option value="grey">Gray</option>
        </Select>
      </div>
      <Slider label="Leader width" value={atlas.labels.leaderWidth ?? 1.5} min={0.5} max={8} step={0.5}
        hint="Stroke width of the leader lines in CSS pixels"
        onchange={(v) => atlas.setLabelOptions({ leaderWidth: v })} infoId="labels.leaderWidth" />
    {/if}
    <Slider label="Smallest label" bind:value={atlas.labels.minSize} min={6} max={40}
      hint="Font size (pixels) of labels for the smallest groups"
      onchange={(v) => atlas.setLabelOptions({ minSize: v, maxSize: Math.max(v, atlas.labels.maxSize) })}
      infoId="labels.minSize" />
    <Slider label="Largest label" bind:value={atlas.labels.maxSize} min={6} max={64}
      hint="Font size (pixels) of the label of the largest group"
      onchange={(v) => atlas.setLabelOptions({ maxSize: v, minSize: Math.min(v, atlas.labels.minSize) })}
      infoId="labels.maxSize" />
    {#if sameAsColor}
      <Checkbox
        checked={atlas.labels.colorText}
        onchange={(v) => atlas.setLabelOptions({ colorText: v })}>
        Color labels like the points <Info id="labels.colorText" />
      </Checkbox>
    {:else if atlas.labels.column !== null || atlas.labels.clusters}
      <div class="hint muted" title="Color labels like the points is only available when the label column and color column are the same">
        Color labels like the points (available when labeling and coloring by the same column)
      </div>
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
  {/if}
</Section>
