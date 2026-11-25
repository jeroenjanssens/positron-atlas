<script lang="ts">
  import type { Atlas } from '../../atlas.svelte';
  import Section from '../Section.svelte';
  import Checkbox from '../controls/Checkbox.svelte';
  import Info from '../controls/Info.svelte';

  let { atlas }: { atlas: Atlas } = $props();

  // A9: available group names for the highlight picker
  const availableGroups = $derived(
    atlas.labels.clusters
      ? atlas.clusterNames
      : (atlas.labelMeta?.categories ?? [])
  );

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
</script>

<!-- A9: Highlighted labels -->
<Section {atlas} id="labelHighlights" title="Highlighted labels">
  <div class="hint muted">Groups shown as filled badges (cluster color, white text), like DataMapPlot's highlight_labels. <Info id="labels.highlightGroups" /></div>
  {#if availableGroups.length === 0}
    <div class="hint muted">Enable labels above to pick groups to highlight.</div>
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
</Section>

<style>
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
