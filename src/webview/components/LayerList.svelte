<script lang="ts">
import type { Atlas, LayerState } from '../atlas.svelte';
import Select from './controls/Select.svelte';
import { DECK_LAYER_IDS } from '../atlas/layers';
import { numInput } from './controls/numInput.js';

let { atlas }: { atlas: Atlas } = $props();

/** Layers sorted by draw order (lowest order = bottom of stack). */
const sortedLayers = $derived([...atlas.layers].sort((a, b) => a.order - b.order));

function toggleVisible(layer: LayerState) {
  atlas.updateLayer(layer.id, { visible: !layer.visible });
}

function setOpacity(layer: LayerState, v: number) {
  atlas.updateLayer(layer.id, { opacity: v });
}

function setBlending(layer: LayerState, e: Event) {
  const v = (e.target as HTMLSelectElement).value as 'normal' | 'additive';
  atlas.updateLayer(layer.id, { blending: v });
}

// Drag-to-reorder state
let dragId = $state<string | null>(null);

function onDragStart(e: DragEvent, id: string) {
  dragId = id;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
  }
}

function onDragOver(e: DragEvent, targetId: string) {
  e.preventDefault();
  if (!dragId || dragId === targetId) return;
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
}

function onDrop(e: DragEvent, targetId: string) {
  e.preventDefault();
  if (!dragId || dragId === targetId) return;
  const targetIdx = sortedLayers.findIndex((l) => l.id === targetId);
  if (targetIdx >= 0) atlas.reorderLayer(dragId, targetIdx);
  dragId = null;
}

function onDragEnd() {
  dragId = null;
}

// Opacity drag state (pointer-based, one active drag at a time)
let opacityDragState: { layerId: string; startX: number; startVal: number } | null = $state(null);

function onOpacityPointerDown(e: PointerEvent, layer: LayerState) {
  if (e.button !== 0) return;
  const el = e.currentTarget as HTMLInputElement;
  el.setPointerCapture(e.pointerId);
  opacityDragState = { layerId: layer.id, startX: e.clientX, startVal: layer.opacity };
}

function onOpacityPointerMove(e: PointerEvent, layer: LayerState) {
  if (!opacityDragState || opacityDragState.layerId !== layer.id) return;
  if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return;
  const delta = (e.clientX - opacityDragState.startX) * 0.005;
  const newVal = Math.round(Math.max(0, Math.min(1, opacityDragState.startVal + delta)) * 100) / 100;
  setOpacity(layer, newVal);
}

function onOpacityPointerUp() {
  opacityDragState = null;
}

function onOpacityChange(e: Event, layer: LayerState) {
  const inp = e.target as HTMLInputElement;
  const v = Number(inp.value.replace(',', '.'));
  if (Number.isFinite(v)) {
    setOpacity(layer, Math.max(0, Math.min(1, Math.round(v * 100) / 100)));
  }
}

// "Add DataFrame..." inline form state
let addingOverlay = $state(false);
let overlayVariable = $state('');

function startAddOverlay() {
  addingOverlay = true;
  overlayVariable = '';
}

function cancelAddOverlay() {
  addingOverlay = false;
  overlayVariable = '';
}

function confirmAddOverlay() {
  const v = overlayVariable.trim();
  if (v) {
    atlas.addOverlay(v);
  }
  addingOverlay = false;
  overlayVariable = '';
}

function onOverlayKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') confirmAddOverlay();
  else if (e.key === 'Escape') cancelAddOverlay();
}
</script>

<div class="layer-list">
  {#each sortedLayers as layer (layer.id)}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="layer-card"
      data-setting-label={layer.name}
      class:dragging={dragId === layer.id}
      draggable="true"
      ondragstart={(e) => onDragStart(e, layer.id)}
      ondragover={(e) => onDragOver(e, layer.id)}
      ondrop={(e) => onDrop(e, layer.id)}
      ondragend={onDragEnd}
    >
      <span class="drag-handle codicon codicon-grabber" aria-hidden="true"></span>

      <button
        class="eye-btn"
        onclick={() => toggleVisible(layer)}
        aria-label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}
        title={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}
      >
        <span
          class="codicon {layer.visible ? 'codicon-eye' : 'codicon-eye-closed'}"
          aria-hidden="true"
        ></span>
      </button>

      <span class="layer-name" title={layer.name}>{layer.name}</span>

      <input
        class="opacity-num"
        type="text"
        inputmode="decimal"
        spellcheck="false"
        autocomplete="off"
        min="0"
        max="1"
        step="0.01"
        value={layer.opacity}
        title="Drag or type"
        aria-label="Opacity"
        use:numInput={{ min: 0, max: 1, step: 0.01 }}
        onpointerdown={(e) => onOpacityPointerDown(e, layer)}
        onpointermove={(e) => onOpacityPointerMove(e, layer)}
        onpointerup={onOpacityPointerUp}
        onpointercancel={onOpacityPointerUp}
        onchange={(e) => onOpacityChange(e, layer)}
      />

      {#if DECK_LAYER_IDS.has(layer.id)}
        <Select
          value={layer.blending}
          ariaLabel="Blending"
          onchange={(e) => setBlending(layer, e)}
        >
          <option value="normal">Normal</option>
          <option value="additive">Additive</option>
        </Select>
      {/if}

      {#if layer.kind === 'point-overlay'}
        <button
          class="remove-btn"
          onclick={() => atlas.removeOverlay(layer.id)}
          aria-label="Remove layer {layer.name}"
          title="Remove layer"
        >
          <span class="codicon codicon-close" aria-hidden="true"></span>
        </button>
      {/if}
    </div>
  {/each}

  <!-- Add DataFrame overlay -->
  {#if atlas.phase === 'ready'}
    {#if addingOverlay}
      <div class="add-overlay-form">
        <input
          class="overlay-input"
          type="text"
          placeholder="Variable name (e.g. df2)"
          bind:value={overlayVariable}
          onkeydown={onOverlayKeydown}
          aria-label="Python variable name for overlay DataFrame"
        />
        <button class="add-btn" onclick={confirmAddOverlay} title="Add DataFrame" disabled={!overlayVariable.trim()}>
          <span class="codicon codicon-check" aria-hidden="true"></span>
        </button>
        <button class="add-btn" onclick={cancelAddOverlay} title="Cancel">
          <span class="codicon codicon-close" aria-hidden="true"></span>
        </button>
      </div>
    {:else}
      <button class="add-overlay-btn" onclick={startAddOverlay}>
        <span class="codicon codicon-add" aria-hidden="true"></span>
        Add DataFrame…
      </button>
    {/if}
  {/if}
</div>

<style>
  .layer-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .layer-card {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 4px;
    padding: 3px 4px;
    border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border, rgba(128, 128, 128, 0.35)));
    border-radius: 3px;
    cursor: default;
    flex-wrap: wrap;
  }

  .layer-card.dragging {
    opacity: 0.4;
  }

  .drag-handle {
    cursor: grab;
    color: var(--vscode-descriptionForeground, #888);
    font-size: 12px;
    line-height: 20px;
    user-select: none;
    flex-shrink: 0;
  }

  .eye-btn {
    all: unset;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 3px;
    color: var(--vscode-foreground, currentColor);
    flex-shrink: 0;
  }

  .eye-btn:hover {
    background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2));
  }

  .layer-name {
    flex: 1;
    min-width: 50px;
    font-size: 12px;
    line-height: 20px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .opacity-num {
    width: 44px;
    text-align: right;
    font-size: 11px;
    padding: 1px 3px;
    border: 1px solid var(--vscode-input-border, rgba(128, 128, 128, 0.4));
    background: var(--vscode-input-background, transparent);
    color: var(--vscode-input-foreground, inherit);
    border-radius: 2px;
    cursor: ew-resize;
    flex-shrink: 0;
    /* remove browser spin arrows */
    appearance: textfield;
    -moz-appearance: textfield;
  }

  .opacity-num::-webkit-inner-spin-button,
  .opacity-num::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .opacity-num:focus {
    cursor: text;
    outline: 1px solid var(--vscode-focusBorder, #0078d4);
    outline-offset: -1px;
  }

  .remove-btn {
    all: unset;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 3px;
    color: var(--vscode-foreground, currentColor);
    flex-shrink: 0;
    font-size: 11px;
  }

  .remove-btn:hover {
    background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2));
    color: var(--vscode-errorForeground, #f44);
  }

  .add-overlay-btn {
    display: flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
    font-size: 11px;
    padding: 3px 10px;
    border-radius: 2px;
    margin-top: 2px;
    background: var(--btn-bg, var(--vscode-button-secondaryBackground, #3a3a3a));
    color: var(--btn-fg, var(--vscode-button-secondaryForeground, #ccc));
    border: 1px solid var(--vscode-button-border, transparent);
  }

  .add-overlay-btn:hover {
    background: var(--btn-hover, var(--vscode-button-secondaryHoverBackground, #444));
  }

  .add-overlay-form {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 4px;
  }

  .overlay-input {
    flex: 1;
    min-width: 0;
    font-size: 11px;
    padding: 2px 4px;
    border: 1px solid var(--vscode-input-border, #ccc);
    background: var(--vscode-input-background, #fff);
    color: var(--vscode-input-foreground, #000);
    border-radius: 2px;
    outline: none;
  }

  .overlay-input:focus {
    border-color: var(--vscode-focusBorder, #0078d4);
  }

  .add-btn {
    all: unset;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 3px;
    color: var(--vscode-foreground, currentColor);
    flex-shrink: 0;
  }

  .add-btn:hover:not(:disabled) {
    background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2));
  }

  .add-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
