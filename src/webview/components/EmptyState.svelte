<script lang="ts">
import type { ErrorKind } from '../../shared/protocol';
import type { Atlas } from '../atlas.svelte';
import { coordEligibleColumns } from '../atlas/coords';
import Info from './controls/Info.svelte';

let {
  atlas,
  kind,
  message,
}: {
  atlas: Atlas;
  kind: ErrorKind;
  message: string;
} = $props();

const hasCoordCols = $derived(atlas.describe ? coordEligibleColumns(atlas.describe.columns).length >= 2 : false);

function reload() {
  atlas.reload();
}

function openDataFrame() {
  atlas.post({ type: 'openDataFrame' });
}

function useColumns() {
  atlas.setLayoutMode('columns');
}
</script>

<div class="empty-state" role="status" aria-live="polite">
  <p class="empty-msg">{message}</p>
  <div class="empty-actions">
    {#if kind === 'noNumeric'}
      <button class="primary" onclick={openDataFrame}>Open another DataFrame…</button>
      {#if hasCoordCols}
        <button onclick={useColumns}>Use coordinate columns</button>
      {/if}
      <span class="empty-info"><Info id="data.noNumeric" /></span>
    {:else if kind === 'sessionRestarted' || kind === 'dataReleased'}
      <button class="primary" onclick={reload}>Reload</button>
    {:else if kind === 'waitingForVariable'}
      <!-- No action: waiting for the variable to appear in the session. -->
    {/if}
  </div>
</div>
