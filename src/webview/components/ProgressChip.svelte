<script lang="ts">
import { untrack } from 'svelte';
import type { Atlas } from '../atlas.svelte';

let { atlas }: { atlas: Atlas } = $props();

/** True while something is running that the chip should report.
 * Includes the paused state so the chip stays visible even when
 * phase transitions to 'ready' before the Pause message is processed. */
const active = $derived(
  atlas.phase === 'embedding' ||
    (atlas.phase === 'ready' && atlas.projection === 'running') ||
    (atlas.paused === true && atlas.umapProgress !== null),
);

// ---- Stage history tracking ----
// We track which stages have completed and whether placing is part of this run
// so the chip can show ONE line: "Neighbors ✓ · Layout 32/200 · Placing –"
// Reset happens when active transitions from false → true (new run).

let wasActive = $state(false);
let neighborsComplete = $state(false);
let seenOptimizing = $state(false);
/** Whether placing (projection) is part of this run. */
let willPlace = $state(false);

$effect(() => {
  const phase = atlas.phase;
  const stage = atlas.umapProgress?.stage;
  const proj = atlas.projection;
  const paused = atlas.paused;
  const umap = atlas.umapProgress;
  // Mirror the `active` derivation above so history stays in sync.
  const isActive =
    phase === 'embedding' || (phase === 'ready' && proj === 'running') || (paused === true && umap !== null);

  untrack(() => {
    if (isActive && !wasActive) {
      // New run started — reset history
      neighborsComplete = false;
      seenOptimizing = false;
      willPlace = proj === 'stale' || proj === 'running';
      wasActive = true;
      // If we re-enter the active state at a mid-run or paused stage (e.g. the
      // 'done' message briefly set active=false before a 'paused' message
      // arrived), restore stage history from the current stage so the label
      // doesn't regress to "Neighbors N % · Layout –".
      if (stage === 'optimizing' || stage === 'paused') {
        neighborsComplete = true;
        seenOptimizing = true;
      }
    } else if (!isActive) {
      wasActive = false;
    } else {
      // Track stage transitions within the run
      if ((stage === 'optimizing' || stage === 'paused') && !neighborsComplete) {
        neighborsComplete = true;
      }
      if (stage === 'optimizing' || stage === 'paused') {
        seenOptimizing = true;
      }
      if (proj === 'running') {
        // Confirm placing is happening (in case it wasn't stale at start)
        willPlace = true;
      }
    }
  });
});

/**
 * Full-line label showing all stages that apply to this run.
 * Done stages:  "Neighbors ✓"  Active stage: "Layout 32/200"  Pending: "Layout –"
 * Example: "Neighbors ✓ · Layout 32/200 · Placing –"
 */
const label = $derived.by((): string => {
  const parts: string[] = [];
  const u = atlas.umapProgress;
  const proj = atlas.projection;

  // --- Neighbors ---
  if (neighborsComplete) {
    parts.push('Neighbors ✓');
  } else if (u && u.stage !== 'optimizing' && u.stage !== 'paused') {
    parts.push(`Neighbors ${Math.round(u.progress * 100)} %`);
  }

  // --- Layout (always present in a UMAP run) ---
  if (u?.stage === 'paused') {
    parts.push(`Layout ${u.epoch}/${u.total} (paused)`);
  } else if (u?.stage === 'optimizing') {
    parts.push(`Layout ${u.epoch}/${u.total}`);
  } else if (seenOptimizing) {
    parts.push('Layout ✓');
  } else {
    // Not yet reached — show as pending
    parts.push('Layout –');
  }

  // --- Placing (only shown when this run includes placement) ---
  if (willPlace) {
    if (proj === 'running') {
      parts.push(`Placing ${Math.round(atlas.projectProgress * 100)} %`);
    } else if (proj === 'done') {
      parts.push('Placing ✓');
    } else {
      // pending
      parts.push('Placing –');
    }
  }

  return parts.join(' · ');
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
    background: color-mix(
      in srgb,
      var(--vscode-positronActionBar-background, var(--vscode-editor-background, #1e1e1e)) 92%,
      transparent
    );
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
    background: var(
      --vscode-positronActionBar-hoverBackground,
      var(--vscode-toolbar-hoverBackground, #2a2d2e)
    );
    border-color: var(--vscode-contrastBorder, transparent);
  }
</style>
