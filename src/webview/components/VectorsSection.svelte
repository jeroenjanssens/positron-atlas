<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import Section from './Section.svelte';
import Checkbox from './controls/Checkbox.svelte';
import Info from './controls/Info.svelte';

let { atlas }: { atlas: Atlas } = $props();
</script>

<Section {atlas} id="vectors" title="Compare with layout">
  <Checkbox
    checked={atlas.showVectors}
    onchange={(v) => { atlas.saveLayoutForComparison(); atlas.setShowVectors(v); }}
  >Compare with layout <Info id="time.vectors" /></Checkbox>

  {#if atlas.showVectors && atlas.savedXY === null}
    <div class="hint muted">Save a layout first by toggling on and off.</div>
  {/if}
  {#if atlas.showVectors && atlas.savedXY !== null}
    <div class="hint muted">Vectors show how each point moved since the saved layout.</div>
  {/if}
</Section>
