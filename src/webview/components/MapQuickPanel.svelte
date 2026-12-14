<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import Select from './controls/Select.svelte';
import Info from './controls/Info.svelte';
import { MAX_LABELS } from '../atlas.svelte';

interface Props {
  atlas: Atlas;
  /** Called when "More settings…" is clicked so App.svelte can show the sidebar. */
  onShowSidebar?: () => void;
}
let { atlas, onShowSidebar }: Props = $props();

const collapsed = $derived(atlas.ui.quickPanelCollapsed === true);

function toggle() {
  atlas.ui = { ...atlas.ui, quickPanelCollapsed: !collapsed };
}

// Color by: same logic as ExploreTab
const colorSelectValue = $derived(
  atlas.colorByCluster ? '__clusters' : atlas.colorColumn === null ? '' : String(atlas.colorColumn),
);
function onColorChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  if (v === '__clusters') {
    atlas.setColorByCluster(true);
  } else {
    atlas.setColorByCluster(false);
    atlas.setColorColumn(v === '' ? null : Number(v));
  }
}

// Palette: show only for categorical colors (same condition as ExploreTab)
const showPalette = $derived(
  atlas.colorMeta?.kind === 'categorical' || (atlas.colorByCluster && atlas.clusterCount > 0),
);

// Label by: same logic as LabelsSection
const labelColumns = $derived(
  (atlas.describe?.columns ?? []).filter(
    (c) =>
      c.kind === 'categorical' ||
      c.kind === 'bool' ||
      (c.kind === 'numeric' && /int/i.test(c.dtype) && (c.n_unique_est ?? Infinity) <= MAX_LABELS),
  ),
);
const labelSource = $derived(
  atlas.labels.clusters ? 'clusters' : atlas.labels.column === null ? '' : String(atlas.labels.column),
);
function onLabelChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value;
  atlas.setLabelSource(v === '' ? null : v === 'clusters' ? 'clusters' : Number(v));
}

function openMoreSettings() {
  // Show the sidebar if it was hidden, then navigate to Explore → Color.
  onShowSidebar?.();
  atlas.setTab('explore');
  atlas.setSectionOpen('color', true);
}
</script>

<!-- K: map quick panel — top-left of the map, below the search box. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  id="map-quick-panel"
  class="qp"
  class:qp-collapsed={collapsed}
  role="region"
  aria-label="Map settings"
>
  <div class="qp-header">
    <span class="qp-title">
      <span class="codicon codicon-symbol-color" aria-hidden="true"></span>
      Map settings
    </span>
    <button
      class="qp-toggle"
      title={collapsed ? 'Expand map settings' : 'Collapse map settings'}
      aria-expanded={!collapsed}
      onclick={toggle}
    >
      <span class="codicon {collapsed ? 'codicon-chevron-down' : 'codicon-chevron-up'}" aria-hidden="true"></span>
    </button>
  </div>

  {#if !collapsed}
    <div class="qp-body">
      <div class="qp-row">
        <span class="qp-label">Color by <Info id="explore.colorBy" /></span>
        <Select value={colorSelectValue} ariaLabel="Quick panel color by" onchange={onColorChange}>
          <option value="">None</option>
          {#if atlas.clusterCount > 0}
            <option value="__clusters">Clusters</option>
          {/if}
          {#each atlas.describe?.columns ?? [] as c (c.index)}
            {#if c.kind !== 'other'}<option value={String(c.index)}>{c.name}</option>{/if}
          {/each}
        </Select>
      </div>

      {#if showPalette}
        <div class="qp-row">
          <span class="qp-label">Palette <Info id="explore.palette" /></span>
          <Select
            value={atlas.view.palette}
            ariaLabel="Quick panel palette"
            onchange={(e) => {
              const v = (e.target as HTMLSelectElement).value as 'map' | 'tableau' | 'cvd';
              atlas.setView({ palette: v });
              if (atlas.colorByCluster) atlas.recolorByClusters();
            }}
          >
            <option value="map">Follows the map</option>
            <option value="tableau">Tableau 20</option>
            <option value="cvd">Color-vision-safer</option>
          </Select>
        </div>
      {/if}

      <div class="qp-row">
        <span class="qp-label">Label by <Info id="labels.labelBy" /></span>
        <Select value={labelSource} ariaLabel="Quick panel label by" onchange={onLabelChange}>
          <option value="">None</option>
          {#if atlas.clusterCount > 0}
            <option value="clusters">Clusters</option>
          {/if}
          {#each labelColumns as c (c.index)}
            <option value={String(c.index)}>{c.name}</option>
          {/each}
        </Select>
      </div>

      <div class="qp-more">
        <!-- svelte-ignore a11y_invalid_attribute -->
        <a href="#" class="qp-more-link" onclick={(e) => { e.preventDefault(); openMoreSettings(); }}>More settings…</a>
      </div>
    </div>
  {/if}
</div>

<style>
  .qp {
    position: absolute;
    left: 8px;
    top: calc(var(--search-top, 44px) + 36px);
    z-index: 10;
    min-width: 200px;
    max-width: 240px;
    background: color-mix(in srgb, var(--vscode-sideBar-background, #252526) 90%, transparent);
    border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    border-radius: 4px;
    backdrop-filter: blur(4px);
    overflow: hidden;
    font-size: var(--vscode-font-size, 13px);
    /* The outer frame must not block map interaction or other overlay elements
       (e.g. search-box label-filter checkboxes that share the same y-band).
       Specific interactive children re-enable pointer events individually. */
    pointer-events: none;
  }

  .qp-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 26px;
    padding: 0 6px 0 8px;
    border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    cursor: default;
    /* header background is decorative — only the toggle button is interactive */
    pointer-events: none;
  }
  .qp-collapsed .qp-header {
    border-bottom: none;
  }

  .qp-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--vscode-sideBarSectionHeader-foreground, var(--vscode-foreground, #ccc));
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .qp-toggle {
    background: none;
    border: none;
    color: var(--vscode-foreground, #ccc);
    cursor: pointer;
    width: 20px;
    height: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 3px;
    flex: none;
    font-size: 11px;
    padding: 0;
    opacity: 0.7;
    pointer-events: auto;
  }
  .qp-toggle:hover {
    background: var(--vscode-toolbar-hoverBackground, rgba(90, 93, 94, 0.31));
    opacity: 1;
  }
  .qp-toggle:focus-visible {
    outline: 1px solid var(--vscode-focusBorder, #007fd4);
    outline-offset: 1px;
  }

  .qp-body {
    padding: 6px 8px 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    /* body background is decorative — only controls inside are interactive */
    pointer-events: none;
  }

  .qp-row {
    display: grid;
    grid-template-columns: 60px 1fr;
    align-items: center;
    gap: 6px;
    min-height: 22px;
    pointer-events: none;
  }
  /* selects and links inside rows are interactive */
  .qp-row :global(select) {
    pointer-events: auto;
  }

  .qp-label {
    font-size: 11px;
    color: var(--vscode-descriptionForeground, #9d9d9d);
    white-space: nowrap;
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .qp-more {
    margin-top: 2px;
    text-align: right;
  }
  .qp-more-link {
    font-size: 11px;
    color: var(--vscode-textLink-foreground, #3794ff);
    text-decoration: none;
    pointer-events: auto;
  }
  .qp-more-link:hover {
    text-decoration: underline;
  }
</style>
