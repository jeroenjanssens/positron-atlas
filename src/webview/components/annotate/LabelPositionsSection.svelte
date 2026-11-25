<script lang="ts">
  import type { Atlas } from '../../atlas.svelte';
  import Section from '../Section.svelte';
  import Info from '../controls/Info.svelte';

  let { atlas }: { atlas: Atlas } = $props();

  // A3/B5: drag offset keys that have been moved
  const movedLabels = $derived(Object.keys(atlas.labels.dragOffsets ?? {}));
  // B5: around-labels freeze state
  const isFrozen = $derived(!!atlas.labels.frozenAroundLayout && Object.keys(atlas.labels.frozenAroundLayout).length > 0);
  const isAround = $derived((atlas.labels.labelStyle ?? 'over') === 'around');
</script>

<!-- A3/B5: Label positions -->
<Section {atlas} id="labelPositions" title="Label positions">
  <div class="hint muted">Drag a label on the map (pan mode) to move it. Right-click to reset a single label's position. Offsets are stored in map coordinates and stay correct after pan, zoom and rotation.</div>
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
</Section>
