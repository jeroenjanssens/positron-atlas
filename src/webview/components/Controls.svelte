<script lang="ts">
import type { Atlas, SidebarTab } from '../atlas.svelte';
import MapTab from './MapTab.svelte';
import ExploreTab from './ExploreTab.svelte';
import AnnotateTab from './AnnotateTab.svelte';
import ExportTab from './ExportTab.svelte';
import { formatCount } from '../logic';
import { frameKindLabel } from '../frameKind';

let { atlas }: { atlas: Atlas } = $props();

// G4: resize hook — a ResizeObserver keeps atlas.ui.sidebarWidth in sync
// when the sidebar is resized by the SidebarResizer splitter.
let el = $state<HTMLDivElement | null>(null);
$effect(() => {
  if (!el) return;
  const ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width;
    if (typeof w === 'number' && w > 0 && Math.abs(w - (atlas.ui.sidebarWidth ?? 300)) > 2) {
      atlas.ui = { ...atlas.ui, sidebarWidth: Math.round(w) };
    }
  });
  ro.observe(el);
  return () => ro.disconnect();
});

const tabs: { id: SidebarTab; label: string; hint: string }[] = [
  { id: 'map', label: 'Map', hint: 'How the map is computed: data, UMAP and placing all rows' },
  { id: 'explore', label: 'Explore', hint: 'What is in the map: colors, display and selection' },
  { id: 'annotate', label: 'Annotate', hint: 'What the map means: labels and tags' },
  { id: 'export', label: 'Export', hint: 'Take the map out of Atlas: PNG, columns and DataFrames, code' },
];

function onKey(e: KeyboardEvent) {
  const i = tabs.findIndex((t) => t.id === atlas.ui.tab);
  const next =
    e.key === 'ArrowRight'
      ? i + 1
      : e.key === 'ArrowLeft'
        ? i - 1
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? tabs.length - 1
            : -1;
  if (next === -1) return;
  e.preventDefault();
  const t = tabs[(next + tabs.length) % tabs.length];
  atlas.setTab(t.id);
  document.getElementById(`tab-${t.id}`)?.focus();
}
</script>

<div class="controls" bind:this={el}>
  <header>
    <h1 title={atlas.variable}>{atlas.variable}</h1>
    {#if atlas.describe}
      <div class="sub">
        {frameKindLabel(atlas.describe.frameKind)} · {formatCount(atlas.describe.nRows)} rows × {formatCount(atlas.describe.nCols)} columns
      </div>
    {/if}
  </header>

  <!-- Positron segmented toggle: 20px high, 6px corners, outlined active item. -->
  <div class="tabs" role="tablist" aria-label="Control groups" tabindex="-1" onkeydown={onKey}>
    {#each tabs as t (t.id)}
      <button id="tab-{t.id}" role="tab" class="tab" class:active={atlas.ui.tab === t.id}
        aria-selected={atlas.ui.tab === t.id}
        aria-controls="panel-{t.id}"
        tabindex={atlas.ui.tab === t.id ? 0 : -1}
        title={t.hint}
        onclick={() => atlas.setTab(t.id)}>{t.label}</button>
    {/each}
  </div>

  <!-- All panels stay mounted (hidden when inactive) so their state survives tab switches.
       Only this part scrolls; the header and the tabs stay at the top. -->
  <div class="tab-panels">
  <div id="panel-map" class="tab-panel" role="tabpanel" aria-labelledby="tab-map" hidden={atlas.ui.tab !== 'map'}>
    <MapTab {atlas} />
  </div>
  <div id="panel-explore" class="tab-panel" role="tabpanel" aria-labelledby="tab-explore" hidden={atlas.ui.tab !== 'explore'}>
    <ExploreTab {atlas} />
  </div>
  <div id="panel-annotate" class="tab-panel" role="tabpanel" aria-labelledby="tab-annotate" hidden={atlas.ui.tab !== 'annotate'}>
    <AnnotateTab {atlas} />
  </div>
  <div id="panel-export" class="tab-panel" role="tabpanel" aria-labelledby="tab-export" hidden={atlas.ui.tab !== 'export'}>
    <ExportTab {atlas} />
  </div>
  </div>
</div>
