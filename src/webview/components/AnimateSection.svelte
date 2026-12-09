<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import Select from './controls/Select.svelte';
import Slider from './Slider.svelte';
import Checkbox from './controls/Checkbox.svelte';
import Info from './controls/Info.svelte';

let { atlas }: { atlas: Atlas } = $props();

const numericColumns = $derived(
  (atlas.describe?.columns ?? []).filter((c) => c.kind === 'numeric' || c.kind === 'datetime'),
);

function onAnimateColumnChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  if (v === '') {
    atlas.stopAnimation();
    atlas.animate = { ...atlas.animate, column: null };
    atlas.animateValues = null;
    atlas.animateFilter = null;
  } else {
    atlas.requestTimeValues(Number(v));
  }
}
</script>

<div class="select">
  <span>Animate by <Info id="time.animateBy" /></span>
  <Select
    value={atlas.animate.column === null ? '' : String(atlas.animate.column)}
    ariaLabel="Animate by"
    onchange={onAnimateColumnChange}
  >
    <option value="">None</option>
    {#each numericColumns as c (c.index)}
      <option value={String(c.index)}>{c.name}</option>
    {/each}
  </Select>
</div>

{#if atlas.animateValues !== null}
  <div class="buttons">
    <button
      class="primary"
      onclick={() => atlas.togglePlay()}
      aria-label={atlas.animatePlaying ? 'Pause animation' : 'Play animation'}
    >{atlas.animatePlaying ? 'Pause' : 'Play'}</button>
  </div>

  <Slider
    label="Window position"
    value={atlas.animate.windowPos}
    min={0}
    max={1}
    step={0.01}
    tag="live"
    onchange={(v) => atlas.setAnimateWindow(v, atlas.animate.windowSize)}
    infoId="time.windowPos"
  />

  <Slider
    label="Window size"
    value={atlas.animate.windowSize}
    min={0.01}
    max={1}
    step={0.01}
    tag="live"
    onchange={(v) => atlas.setAnimateWindow(atlas.animate.windowPos, v)}
    infoId="time.windowSize"
  />

  <Slider
    label="Speed"
    value={atlas.animate.speed}
    min={0.01}
    max={1}
    step={0.01}
    tag="live"
    onchange={(v) => atlas.animate = { ...atlas.animate, speed: v }}
    infoId="time.animateSpeed"
  />

  <Checkbox
    checked={atlas.animate.loop}
    onchange={(v) => { atlas.animate = { ...atlas.animate, loop: v }; }}
  >Loop <Info id="time.animateLoop" /></Checkbox>
{/if}
