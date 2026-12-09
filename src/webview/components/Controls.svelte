<script lang="ts">
import type { Atlas, SidebarTab } from '../atlas.svelte';
import MapTab from './MapTab.svelte';
import ExploreTab from './ExploreTab.svelte';
import AnnotateTab from './AnnotateTab.svelte';
import ExportTab from './ExportTab.svelte';
import { formatCount } from '../logic';
import { frameKindLabel } from '../frameKind';

let { atlas }: { atlas: Atlas } = $props();

const tabs: { id: SidebarTab; label: string; hint: string }[] = [
  { id: 'explore', label: 'Explore', hint: 'Color, size, filter, time, display, selection, layers, grid mode, compare with layout and tooltip' },
  { id: 'annotate', label: 'Annotate', hint: 'Labels, title, annotations, tags, brush tagging and shapes' },
  { id: 'export', label: 'Export', hint: 'Image, interactive HTML, video, to the DataFrame, code and DataMapPlot' },
  { id: 'layout', label: 'Layout', hint: 'Layout mode, data, UMAP parameters and result' },
];

function onKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
  const i = tabs.findIndex((t) => t.id === atlas.ui.tab);
  const next =
    e.key === 'ArrowRight'
      ? i + 1
      : e.key === 'ArrowLeft'
        ? i - 1
        : e.key === 'Home'
          ? 0
          : tabs.length - 1; // End
  e.preventDefault();
  const t = tabs[(next + tabs.length) % tabs.length];
  atlas.setTab(t.id);
  document.getElementById(`tab-${t.id}`)?.focus();
}
</script>

<div class="controls">
  <header>
    <h1 title={atlas.variable}>{atlas.variable}</h1>
    {#if atlas.describe}
      <div class="sub">
        {frameKindLabel(atlas.describe.frameKind)} · {formatCount(atlas.describe.nRows)} rows × {formatCount(atlas.describe.nCols)} columns
      </div>
    {/if}
  </header>

  <!-- Positron segmented toggle: 20px high, 6px corners, outlined active item. -->
  <div class="tabs" role="tablist" aria-label="Control groups" tabindex="-1">
    {#each tabs as t (t.id)}
      <button id="tab-{t.id}" role="tab" class="tab" class:active={atlas.ui.tab === t.id}
        aria-selected={atlas.ui.tab === t.id}
        aria-controls="panel-{t.id}"
        tabindex={atlas.ui.tab === t.id ? 0 : -1}
        title={t.hint}
        onkeydown={onKey}
        onclick={() => atlas.setTab(t.id)}>{t.label}</button>
    {/each}
  </div>

  <!-- All panels stay mounted (hidden when inactive) so their state survives tab switches.
       Only this part scrolls; the header and the tabs stay at the top. -->
  <div class="tab-panels">
  <div id="panel-explore" class="tab-panel" role="tabpanel" aria-labelledby="tab-explore" hidden={atlas.ui.tab !== 'explore'}>
    <ExploreTab {atlas} />
  </div>
  <div id="panel-annotate" class="tab-panel" role="tabpanel" aria-labelledby="tab-annotate" hidden={atlas.ui.tab !== 'annotate'}>
    <AnnotateTab {atlas} />
  </div>
  <div id="panel-export" class="tab-panel" role="tabpanel" aria-labelledby="tab-export" hidden={atlas.ui.tab !== 'export'}>
    <ExportTab {atlas} />
  </div>
  <div id="panel-layout" class="tab-panel" role="tabpanel" aria-labelledby="tab-layout" hidden={atlas.ui.tab !== 'layout'}>
    <MapTab {atlas} />
  </div>
  </div>
</div>
