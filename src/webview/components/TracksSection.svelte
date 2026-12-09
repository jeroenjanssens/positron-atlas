<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import Select from './controls/Select.svelte';
import Checkbox from './controls/Checkbox.svelte';
import Info from './controls/Info.svelte';

let { atlas }: { atlas: Atlas } = $props();

const numericColumns = $derived(
  (atlas.describe?.columns ?? []).filter((c) => c.kind === 'numeric' || c.kind === 'datetime'),
);

const allColumns = $derived(atlas.describe?.columns ?? []);

function onIdColumnChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  const id = v === '' ? null : Number(v);
  if (id === null) {
    atlas.setTracksOptions({ idColumn: null, timeColumn: null });
    atlas.trackData = null;
  } else if (atlas.tracks.timeColumn !== null) {
    atlas.requestTracks(id, atlas.tracks.timeColumn);
  } else {
    atlas.setTracksOptions({ idColumn: id });
  }
}

function onTimeColumnChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  const t = v === '' ? null : Number(v);
  if (t === null) {
    atlas.setTracksOptions({ timeColumn: null });
    atlas.trackData = null;
  } else if (atlas.tracks.idColumn !== null) {
    atlas.requestTracks(atlas.tracks.idColumn, t);
  } else {
    atlas.setTracksOptions({ timeColumn: t });
  }
}
</script>

<div class="select">
  <span>Connect rows by <Info id="time.trackId" /></span>
  <Select
    value={atlas.tracks.idColumn === null ? '' : String(atlas.tracks.idColumn)}
    ariaLabel="Connect rows by"
    onchange={onIdColumnChange}
  >
    <option value="">None</option>
    {#each allColumns as c (c.index)}
      {#if c.kind !== 'other'}
        <option value={String(c.index)}>{c.name}</option>
      {/if}
    {/each}
  </Select>
</div>

{#if atlas.tracks.idColumn !== null}
  <div class="select">
    <span>Order by <Info id="time.trackTime" /></span>
    <Select
      value={atlas.tracks.timeColumn === null ? '' : String(atlas.tracks.timeColumn)}
      ariaLabel="Order by"
      onchange={onTimeColumnChange}
    >
      <option value="">None</option>
      {#each numericColumns as c (c.index)}
        <option value={String(c.index)}>{c.name}</option>
      {/each}
    </Select>
  </div>
{/if}

{#if atlas.trackData !== null}
  <div class="select">
    <span>Color by <Info id="time.trackColorBy" /></span>
    <Select
      value={atlas.tracks.colorBy}
      ariaLabel="Track color by"
      onchange={(e) => atlas.setTracksOptions({ colorBy: (e.target as HTMLSelectElement).value as 'id' | 'time' })}
    >
      <option value="id">Track ID</option>
      <option value="time">Time</option>
    </Select>
  </div>

  <Checkbox
    checked={atlas.tracks.fadingTail}
    onchange={(v) => atlas.setTracksOptions({ fadingTail: v })}
  >Fading tail <Info id="time.fadingTail" /></Checkbox>

  <div class="hint muted">{atlas.trackData.nTracks} tracks · {atlas.trackData.nPoints} points</div>
{/if}
