<script lang="ts">
import type { Atlas } from '../../atlas.svelte';
import Slider from '../Slider.svelte';
import Checkbox from '../controls/Checkbox.svelte';
import Info from '../controls/Info.svelte';
import { formatCount } from '../../logic';
import { BRUSH_PALETTE } from '../../atlas/brush';
import { keyPlatform, shortcutLabel } from '../../input/shortcut';

let { atlas }: { atlas: Atlas } = $props();

const platform = $derived(keyPlatform(atlas.platform));
const brushKey = $derived(shortcutLabel('tool.brush', platform, atlas.userKeybindings));

// ---- Brush tool state ----
let brushColumn = $state('brush_tag');
const pendingTagCount = $derived.by(() => {
  const codes = atlas.pendingBrushCodes;
  if (!codes) return 0;
  let n = 0;
  for (let i = 0; i < codes.length; i++) if (codes[i] !== 65535) n++;
  return n;
});

function addBrushClass() {
  const idx = atlas.brush.classes.length;
  if (idx >= BRUSH_PALETTE.length) return;
  atlas.brush = { ...atlas.brush, classes: [...atlas.brush.classes, `Class ${idx + 1}`] };
}
function removeBrushClass(i: number) {
  if (atlas.brush.classes.length <= 1) return;
  const classes = atlas.brush.classes.filter((_, j) => j !== i);
  const currentClass = Math.min(atlas.brush.currentClass, classes.length - 1);
  atlas.brush = { ...atlas.brush, classes, currentClass };
}
function renameBrushClass(i: number, name: string) {
  const classes = atlas.brush.classes.map((c, j) => (j === i ? name : c));
  atlas.brush = { ...atlas.brush, classes };
}

// Inverted key: 'brush_open' in closed = section IS open (starts collapsed by default)
const isOpen = $derived(atlas.ui.closed.includes('brush_open'));
// Chevron direction: follow search override when active, otherwise follow inverted key.
const chevronOpen = $derived(atlas.settingsQuery ? atlas.settingsResults.sectionHasMatch('brush') : isOpen);
</script>

<!-- Brush tagging — starts collapsed (inverted key: brush_open in closed = section is open) -->
<!-- Search overrides: open when any child matches -->
<details
  class="group"
  data-section="brush"
  open={atlas.settingsQuery ? atlas.settingsResults.sectionHasMatch('brush') : isOpen}
  hidden={atlas.settingsQuery ? !atlas.settingsResults.sectionHasMatch('brush') : false}
  ontoggle={(e) => {
    // Don't persist while searching.
    if (!atlas.settingsQuery) atlas.setSectionOpen('brush_open', !(e.currentTarget as HTMLDetailsElement).open);
  }}>
  <summary>
    <span class="codicon {chevronOpen ? 'codicon-chevron-down' : 'codicon-chevron-right'}" aria-hidden="true"></span>
    <span class="sec-title">Brush tagging</span>
    {#if atlas.dims !== 3 && atlas.annotateTool !== 'brush'}
      <button
        class="hdr-btn"
        onclick={(e) => {
          e.stopPropagation();
          atlas.setAnnotateTool('brush');
          atlas.setSectionOpen('brush_open', false);
        }}>
        Use the Brush tool{brushKey ? ` (${brushKey})` : ''}
      </button>
      <Info id="brush.size" />
    {:else if atlas.annotateTool === 'brush'}
      <span class="hdr-active codicon codicon-check" aria-hidden="true" title="Brush tool active"></span>
    {/if}
  </summary>
  <div class="section">
    {#if atlas.dims === 3}
      <div class="hint muted">Brush works in 2D. Switch Dimensions to 2D in Layout.</div>
    {:else}
      {#if atlas.annotateTool === 'brush'}
        <div class="hint muted">
          <Info id="brush.size" />
          Drag over points to assign the current class. Alt+drag to erase. Click a cluster or category point to fill.
        </div>
      {/if}
      <Slider
        label="Brush size"
        value={atlas.brush.sizePx}
        min={5}
        max={100}
        step={5}
        hint="Brush radius in screen pixels. [ to decrease, ] to increase while the brush tool is active."
        onchange={(v) => atlas.adjustBrushSize(v - atlas.brush.sizePx)}
        infoId="brush.size" />
      <Checkbox checked={atlas.brush.erasing} onchange={(v) => (atlas.brush = { ...atlas.brush, erasing: v })}>
        Eraser mode (Alt while dragging also erases)
      </Checkbox>
      <div class="hint muted">Click a dense cluster or category to fill all points at once. <Info id="brush.fill" /></div>
      <!-- Class legend -->
      <div class="brush-classes">
        <span class="label-row">Classes <Info id="brush.class" /></span>
        {#each atlas.brush.classes as cls, i (i)}
          {@const [r, g, b] = BRUSH_PALETTE[i] ?? [128, 128, 128]}
          <div
            class="brush-class-row"
            class:current={atlas.brush.currentClass === i}
            role="button"
            tabindex="0"
            onclick={() => (atlas.brush = { ...atlas.brush, currentClass: i })}
            onkeydown={(e) => e.key === 'Enter' && (atlas.brush = { ...atlas.brush, currentClass: i })}>
            <span class="brush-swatch" style="background:rgb({r},{g},{b})"></span>
            <input
              class="text cls-name"
              type="text"
              value={cls}
              oninput={(e) => renameBrushClass(i, (e.target as HTMLInputElement).value)}
              onclick={(e) => e.stopPropagation()}
              aria-label="Class name" />
            <button
              class="icon-btn"
              title="Remove class"
              aria-label="Remove brush class"
              onclick={(e) => { e.stopPropagation(); removeBrushClass(i); }}
              disabled={atlas.brush.classes.length <= 1}>
              <span class="codicon codicon-trash" style="font-size:11px;"></span>
            </button>
          </div>
        {/each}
        {#if atlas.brush.classes.length < BRUSH_PALETTE.length}
          <button class="small" onclick={addBrushClass}>+ Add class</button>
        {/if}
      </div>
      <!-- Column + write -->
      <label class="select">
        <span>Column <Info id="brush.write" /></span>
        <input class="text" type="text" bind:value={brushColumn} aria-label="Column name" />
      </label>
      {#if pendingTagCount > 0}
        <div class="hint muted">{formatCount(pendingTagCount)} rows tagged (pending, not yet written).</div>
      {/if}
      <div class="btn-row">
        <button class="primary" disabled={pendingTagCount === 0} onclick={() => atlas.commitBrush(brushColumn)}>
          Write to DataFrame…
        </button>
        {#if atlas.annotateTool === 'brush'}
          <button disabled={pendingTagCount === 0} onclick={() => atlas.cancelBrush()}>Discard pending</button>
        {/if}
      </div>
      <div class="hint muted">
        <button class="export-link" onclick={() => { atlas.setTab('export'); atlas.setSectionOpen('export-frame', true); }}>
          All writes: Export → To the DataFrame
        </button>
      </div>
    {/if}
  </div>
</details>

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


  .sec-title { flex: 1; }
  .hdr-btn {
    margin-left: 4px;
    font-weight: normal;
    text-transform: none;
    letter-spacing: normal;
    font-size: 11px;
    padding: 2px 8px;
    background: var(--btn-bg);
    border: 1px solid var(--vscode-button-border, transparent);
    border-radius: 2px;
    color: var(--btn-fg);
    cursor: pointer;
    flex-shrink: 0;
    line-height: 1.4;
  }
  .hdr-btn:hover { background: var(--btn-hover-bg, var(--btn-bg)); }
  .hdr-active { margin-left: auto; color: var(--vscode-charts-green, #89d185); font-size: 14px; }
  .section { display: flex; flex-direction: column; gap: 8px; padding: 6px 0 6px; }
  .brush-classes { display: flex; flex-direction: column; gap: 4px; margin: 4px 0; }
  .label-row { font-size: 11px; color: var(--muted); display: flex; align-items: center; gap: 4px; }
  .brush-class-row { display: flex; align-items: center; gap: 6px; padding: 2px 4px; border-radius: 3px; cursor: pointer; }
  .brush-class-row:hover { background: var(--vscode-list-hoverBackground, rgba(255,255,255,0.05)); }
  .brush-class-row.current { background: var(--vscode-list-activeSelectionBackground, rgba(0,120,255,0.2)); }
  .brush-swatch { width: 14px; height: 14px; border-radius: 50%; flex-shrink: 0; border: 1px solid rgba(255,255,255,0.3); }
  .cls-name { flex: 1; min-width: 60px; }
  button.small { padding: 2px 8px; font-size: 12px; }
</style>
