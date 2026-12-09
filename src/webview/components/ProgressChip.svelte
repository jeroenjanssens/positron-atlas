<script lang="ts">
import type { Atlas } from '../atlas.svelte';

let { atlas }: { atlas: Atlas } = $props();

/** True while something is running that the chip should report. */
const active = $derived(
  atlas.phase === 'embedding' ||
    (atlas.phase === 'ready' && atlas.projection === 'running'),
);

/** Short phase label shown at the left of the chip. */
const label = $derived.by((): string => {
  if (atlas.phase === 'embedding' && atlas.umapProgress) {
    const u = atlas.umapProgress;
    if (u.stage === 'paused') return `Paused at epoch ${u.epoch}/${u.total}`;
    if (u.stage === 'optimizing') return `Layout ${u.epoch}/${u.total}`;
    // neighbors, compression, etc.
    return `Neighbors ${Math.round(u.progress * 100)} %`;
  }
  if (atlas.projection === 'running') {
    return `Placing ${Math.round(atlas.projectProgress * 100)} %`;
  }
  return '';
});

/** Whether the Pause button is applicable (UMAP optimizing only). */
const canPause = $derived(atlas.umapProgress?.stage === 'optimizing');
/** Whether the Stop button is applicable (embedding phase only). */
const canStop = $derived(atlas.phase === 'embedding');
/** Whether the Cancel button is applicable (placement running). */
const canCancel = $derived(atlas.projection === 'running');
</script>

{#if active}
  <div class="progress-chip" aria-live="polite" aria-label="Progress: {label}">
    <span class="chip-label">{label}</span>
    {#if canPause}
      <button
        class="chip-btn"
        aria-label={atlas.paused ? 'Resume' : 'Pause'}
        title={atlas.paused ? 'Resume' : 'Pause layout'}
        onclick={() => (atlas.paused ? atlas.resumeUmap() : atlas.pauseUmap())}
      >
        {atlas.paused ? '▶' : '❚❚'}
      </button>
    {/if}
    {#if canStop}
      <button
        class="chip-btn"
        aria-label="Stop"
        title="Stop here and keep this layout"
        onclick={() => atlas.stopUmap()}
      >
        ■
      </button>
    {/if}
    {#if canCancel && !canStop}
      <button
        class="chip-btn"
        aria-label="Cancel"
        title="Cancel placement"
        onclick={() => atlas.cancelKernel()}
      >
        ✕
      </button>
    {/if}
  </div>
{/if}

<style>
  .progress-chip {
    position: absolute;
    top: 8px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px 6px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--vscode-positronActionBar-background, var(--vscode-editor-background, #1e1e1e)) 92%, transparent);
    border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    height: 28px;
    white-space: nowrap;
    pointer-events: auto;
  }
  .chip-label {
    font-size: 11px;
    color: var(--vscode-foreground, #ccc);
    padding: 0 4px;
  }
  .chip-btn {
    width: 22px;
    height: 22px;
    padding: 0;
    background: none;
    color: var(--vscode-positronActionBar-foreground, var(--vscode-foreground, #ccc));
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
    font-size: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .chip-btn:hover:not(:disabled) {
    background: var(--vscode-positronActionBar-hoverBackground, var(--vscode-toolbar-hoverBackground, #2a2d2e));
    border-color: var(--vscode-contrastBorder, transparent);
  }
</style>
