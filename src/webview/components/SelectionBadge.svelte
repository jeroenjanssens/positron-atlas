<script lang="ts">
import type { Atlas } from '../atlas.svelte';
let { atlas }: { atlas: Atlas } = $props();
</script>

{#if atlas.selectedCount > 0}
  <div class="sel-badge" aria-live="polite" aria-atomic="true">
    <span class="sel-badge-count">{atlas.selectedCount.toLocaleString()} selected</span>
    <span class="sel-badge-sep" aria-hidden="true">·</span>
    <button class="sel-badge-clear link" onclick={() => atlas.clearSelection()}>Clear</button>
  </div>
{/if}

<style>
  .sel-badge {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 6px;
    font-size: 11px;
    white-space: nowrap;
    color: var(--vscode-foreground, #ccc);
  }
  .sel-badge-count {
    font-weight: 600;
  }
  .sel-badge-sep {
    color: var(--vscode-descriptionForeground, #888);
  }
  .sel-badge-clear {
    padding: 0;
    background: none;
    border: none;
    cursor: pointer;
    color: var(--vscode-textLink-foreground, #3794ff);
    font-size: 11px;
  }
  .sel-badge-clear:hover {
    text-decoration: underline;
  }
</style>
