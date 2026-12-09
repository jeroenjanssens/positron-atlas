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

/** Codicon name for the kind. */
const icon = $derived(
  kind === 'noNumeric'
    ? 'codicon-info'
    : kind === 'dataReleased'
      ? 'codicon-debug-disconnect'
      : kind === 'sessionRestarted'
        ? 'codicon-warning'
        : 'codicon-sync', // waitingForVariable
);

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

<!-- Backdrop dims the stale map canvas behind the panel. -->
<div class="empty-state" role="status" aria-live="polite">
  <div class="empty-panel">
    <span class="empty-icon codicon {icon}" aria-hidden="true"></span>
    <p class="empty-msg">{message}</p>
    {#if kind === 'noNumeric'}
      <p class="empty-hint">Convert columns to numbers, or use Layout → From columns if the frame has coordinates.</p>
    {/if}
    <div class="empty-actions">
      {#if kind === 'noNumeric'}
        <button class="primary" onclick={openDataFrame}>Open another DataFrame…</button>
        {#if hasCoordCols}
          <button onclick={useColumns}>Use coordinate columns</button>
        {/if}
        <Info id="data.noNumeric" label="Learn more" />
      {:else if kind === 'sessionRestarted' || kind === 'dataReleased'}
        <button class="primary" onclick={reload}>Reload</button>
      {:else if kind === 'waitingForVariable'}
        <!-- No action: waiting for the variable to appear in the session. -->
      {/if}
    </div>
  </div>
</div>
