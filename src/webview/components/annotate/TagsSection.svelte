<script lang="ts">
import type { Atlas } from '../../atlas.svelte';
import Section from '../Section.svelte';
import Info from '../controls/Info.svelte';
import { formatCount } from '../../logic';

let { atlas }: { atlas: Atlas } = $props();

let tag = $state('');
let tagColumn = $state('atlas_tag');
</script>

<Section {atlas} id="tags" title="Tags">
  <label class="select">
    <span>Tag <Info id="tags.tag" /></span>
    <input class="text" type="text" placeholder="e.g. outliers" bind:value={tag} aria-label="Tag" />
  </label>
  <label class="select">
    <span>Column <Info id="tags.column" /></span>
    <input class="text" type="text" bind:value={tagColumn} aria-label="Tag column" />
  </label>
  <div class="btn-row">
    <button class="primary" disabled={!atlas.selection || !tag.trim() || !tagColumn.trim()} onclick={() => atlas.tagSelection(tag, tagColumn)}>
      {atlas.selection ? `Tag ${formatCount(atlas.selectedCount)} selected rows` : 'Tag selected rows'}
    </button>
    <Info id="tags.apply" />
  </div>
  <div class="hint muted">
    {#if !atlas.selection}Select points first, with the lasso tool or Shift-drag.{:else}Writes the tag into {tagColumn.trim() || 'the column'} of {atlas.variable}; you can then color or label by it.{/if}
    This can't be undone in Atlas.
  </div>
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
</style>
