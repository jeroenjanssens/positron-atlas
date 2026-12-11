<script lang="ts">
import type { Atlas } from '../../atlas.svelte';
import Slider from '../Slider.svelte';
import Info from '../controls/Info.svelte';
import Select from '../controls/Select.svelte';
import NumberInput from '../controls/NumberInput.svelte';
import FontPicker from '../controls/FontPicker.svelte';
import type { ShapeType, TextShape } from '../../atlas/shapes';
import { keyPlatform, shortcutLabel } from '../../input/shortcut';

let { atlas }: { atlas: Atlas } = $props();

const platform = $derived(keyPlatform(atlas.platform));
const shapesKey = $derived(shortcutLabel('tool.shapes', platform, atlas.userKeybindings));

// ---- Shapes tool state ----
let shapeTagColumn = $state('shape_tag');
// atlas.shapeDrawType is the single source of truth for the draw type (read by ShapeLayer)
// atlas.shapesSelectedId is the single source of truth for selection (set by ShapeLayer and this list)
const selectedShape = $derived(atlas.shapes.find((s) => s.id === atlas.shapesSelectedId) ?? null);

function onShapesImport(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => atlas.importShapes(String(reader.result));
  reader.readAsText(file);
}
function downloadShapes() {
  const json = atlas.exportShapes();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${atlas.variable || 'shapes'}_shapes.json`;
  a.click();
  URL.revokeObjectURL(url);
}

// Inverted key: 'shapes_open' in closed = section IS open (starts collapsed by default)
const isOpen = $derived(atlas.ui.closed.includes('shapes_open'));
// Chevron direction: follow search override when active, otherwise follow inverted key.
const chevronOpen = $derived(atlas.settingsQuery ? atlas.settingsResults.sectionHasMatch('shapes') : isOpen);
</script>

<!-- Shapes — starts collapsed (inverted key: shapes_open in closed = section is open) -->
<!-- Search overrides: open when any child matches -->
<details
  class="group"
  data-section="shapes"
  open={atlas.settingsQuery ? atlas.settingsResults.sectionHasMatch('shapes') : isOpen}
  hidden={atlas.settingsQuery ? !atlas.settingsResults.sectionHasMatch('shapes') : false}
  ontoggle={(e) => {
    // Don't persist while searching.
    if (!atlas.settingsQuery) atlas.setSectionOpen('shapes_open', !(e.currentTarget as HTMLDetailsElement).open);
  }}>
  <summary>
    <span class="codicon {chevronOpen ? 'codicon-chevron-down' : 'codicon-chevron-right'}" aria-hidden="true"></span>
    <span class="sec-title">Shapes</span>
    {#if atlas.annotateTool !== 'shapes'}
      <button
        class="hdr-btn"
        onclick={(e) => {
          e.stopPropagation();
          atlas.setAnnotateTool('shapes');
          atlas.setSectionOpen('shapes_open', false);
        }}>
        Use the Shapes tool{shapesKey ? ` (${shapesKey})` : ''}
      </button>
      <Info id="shapes.type" />
    {:else}
      <span class="hdr-active codicon codicon-check" aria-hidden="true" title="Shapes tool active"></span>
    {/if}
  </summary>
  <div class="section">
    {#if atlas.annotateTool === 'shapes'}
      <div class="hint muted">
        <Info id="shapes.type" />
        Click to select, drag to move, handles to resize. Delete key removes the selected shape.
      </div>
    {/if}

    <!-- Shape type picker -->
    <div class="select">
      <span>Draw <Info id="shapes.type" /></span>
      <Select
        value={atlas.shapeDrawType}
        ariaLabel="Shape type"
        onchange={(e) => (atlas.shapeDrawType = (e.target as HTMLSelectElement).value as ShapeType)}>
        <option value="rect">Rectangle</option>
        <option value="ellipse">Ellipse</option>
        <option value="polygon">Polygon</option>
        <option value="freehand">Freehand</option>
        <option value="line">Line</option>
        <option value="arrow">Arrow</option>
        <option value="text">Text</option>
      </Select>
    </div>

    <!-- Style controls for selected shape -->
    {#if selectedShape && atlas.shapesSelectedId}
      <div class="select"><span>Stroke <Info id="shapes.style" /></span>
        <input
          type="color"
          class="ctrl-color"
          value={`#${selectedShape.style.strokeColor.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`}
          oninput={(e) => {
            const hex = (e.target as HTMLInputElement).value;
            const r = parseInt(hex.slice(1, 3), 16),
              g = parseInt(hex.slice(3, 5), 16),
              b = parseInt(hex.slice(5, 7), 16);
            atlas.updateShape(selectedShape.id, {
              style: { ...selectedShape.style, strokeColor: [r, g, b, selectedShape.style.strokeColor[3]] },
            });
          }} />
      </div>
      <div class="select"><span>Fill</span>
        <input
          type="color"
          class="ctrl-color"
          value={`#${selectedShape.style.fillColor.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`}
          oninput={(e) => {
            const hex = (e.target as HTMLInputElement).value;
            const r = parseInt(hex.slice(1, 3), 16),
              g = parseInt(hex.slice(3, 5), 16),
              b = parseInt(hex.slice(5, 7), 16);
            atlas.updateShape(selectedShape.id, {
              style: { ...selectedShape.style, fillColor: [r, g, b, selectedShape.style.fillColor[3]] },
            });
          }} />
      </div>
      <Slider
        label="Stroke width"
        value={selectedShape.style.strokeWidth}
        min={0.5}
        max={12}
        step={0.5}
        hint="Stroke width in map pixels"
        onchange={(v) => atlas.updateShape(selectedShape.id, { style: { ...selectedShape.style, strokeWidth: v } })}
        infoId="shapes.style" />
      <Slider
        label="Opacity"
        value={selectedShape.style.opacity}
        min={0}
        max={1}
        step={0.05}
        format={(v) => `${Math.round(v * 100)}%`}
        hint="Overall shape opacity (0=transparent, 1=opaque)"
        onchange={(v) => atlas.updateShape(selectedShape.id, { style: { ...selectedShape.style, opacity: v } })}
        infoId="shapes.style" />
      <div class="select"><span>Dash</span>
        <Select
          value={(() => {
            const d = selectedShape.style.dash;
            if (!d || d.length === 0) return 'solid';
            if (d[0] <= 3) return 'dotted';
            return 'dashed';
          })()}
          ariaLabel="Dash style"
          onchange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            const dash = v === 'dashed' ? [6, 4] : v === 'dotted' ? [2, 4] : [];
            atlas.updateShape(selectedShape.id, { style: { ...selectedShape.style, dash } });
          }}>
          <option value="solid">Solid</option>
          <option value="dashed">Dashed</option>
          <option value="dotted">Dotted</option>
        </Select>
      </div>
      {#if selectedShape.kind === 'line' || selectedShape.kind === 'arrow'}
        <div class="select"><span>Arrowhead</span>
          <Select
            value={selectedShape.style.arrowHead ?? 'none'}
            ariaLabel="Arrowhead"
            onchange={(e) =>
              atlas.updateShape(selectedShape.id, {
                style: {
                  ...selectedShape.style,
                  arrowHead: (e.target as HTMLSelectElement).value as 'none' | 'start' | 'end' | 'both',
                },
              })}>
            <option value="none">None</option>
            <option value="end">At end</option>
            <option value="start">At start</option>
            <option value="both">Both ends</option>
          </Select>
        </div>
      {/if}
      {#if selectedShape.kind === 'text'}
        {@const ts = selectedShape as TextShape}
        <div class="select"><span>Font</span>
          <FontPicker
            value={ts.fontFamily}
            ariaLabel="Text font"
            onchange={(f) => atlas.updateShape(selectedShape.id, { fontFamily: f })} />
        </div>
        <div class="select"><span>Size</span>
          <NumberInput
            value={ts.fontSize}
            min={6}
            max={96}
            step={1}
            ariaLabel="Font size"
            onchange={(e) =>
              atlas.updateShape(selectedShape.id, {
                fontSize: Number((e.target as HTMLInputElement).value),
              })} />
        </div>
      {/if}
      <!-- Tag points inside -->
      {#if selectedShape.kind === 'rect' || selectedShape.kind === 'ellipse' || selectedShape.kind === 'polygon' || selectedShape.kind === 'freehand'}
        <label class="select">
          <span>Column <Info id="shapes.tag" /></span>
          <input class="text" type="text" bind:value={shapeTagColumn} aria-label="Tag column name" />
        </label>
        <div class="btn-row">
          <button class="primary" onclick={() => atlas.tagPointsInShape(selectedShape.id, shapeTagColumn)}>
            Write to DataFrame…
          </button>
          <Info id="shapes.tag" />
        </div>
      {/if}
      <div class="btn-row">
        <button onclick={() => atlas.removeShape(selectedShape.id)}>Delete shape</button>
      </div>
    {:else if atlas.shapes.length}
      <div class="hint muted">Click a shape on the map to select it for editing.</div>
    {/if}

    <!-- Shapes list -->
    {#if atlas.shapes.length}
      <div class="ann-list" role="list">
        {#each atlas.shapes as shape (shape.id)}
          <div class="ann-item" role="listitem">
            <button
              class="ann-goto icon-btn"
              title="Select shape"
              aria-label="Select shape"
              onclick={() => (atlas.shapesSelectedId = shape.id)}>
              <span class="codicon codicon-symbol-misc" aria-hidden="true"></span>
            </button>
            <span class="ann-item-text">{shape.kind} {shape.id.slice(-4)}</span>
            <button
              class="ann-del icon-btn"
              title="Delete"
              aria-label="Delete shape"
              onclick={() => atlas.removeShape(shape.id)}>
              <span class="codicon codicon-trash" aria-hidden="true"></span>
            </button>
          </div>
        {/each}
      </div>
    {/if}
    <div class="btn-row">
      <button onclick={downloadShapes} disabled={!atlas.shapes.length}>Export JSON</button>
      <label class="file-btn" title="Import shapes from JSON">
        Import JSON
        <input type="file" accept=".json,application/json" onchange={onShapesImport} style="display:none" />
      </label>
      {#if atlas.shapes.length}
        <button class="danger" onclick={() => { atlas.shapes = []; atlas.renderer?.setShapes([]); }}>Clear all</button>
      {/if}
    </div>
    {#if atlas.dims === 3}
      <div class="hint muted">Shapes are drawn on the 2D projection plane and are not available in 3D view. Switch to 2D to draw or edit shapes.</div>
    {/if}
    <div class="hint muted">
      <button class="export-link" onclick={() => { atlas.setTab('export'); atlas.setSectionOpen('export-frame', true); }}>
        All writes: Export → To the DataFrame
      </button>
    </div>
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
  .ctrl-color {
    width: 32px;
    height: 22px;
    padding: 1px;
    border: 1px solid var(--vscode-input-border, #3c3c3c);
    border-radius: 3px;
    cursor: pointer;
    background: none;
  }
  .ann-list { display: flex; flex-direction: column; gap: 2px; margin: 4px 0; }
  .ann-item { display: flex; align-items: center; gap: 4px; padding: 2px 0; }
  .ann-item-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.9em; }
  .ann-goto, .ann-del { background: none; border: none; cursor: pointer; color: var(--muted); padding: 0 2px; display: flex; align-items: center; }
  .ann-goto:hover, .ann-del:hover { color: var(--vscode-editor-foreground, #ccc); }
  .ann-goto .codicon, .ann-del .codicon { font-size: 13px; }
  .file-btn { display: inline-block; padding: 3px 10px; background: var(--btn-bg); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer; font: inherit; color: var(--btn-fg); }
  .file-btn:hover { background: var(--btn-hover-bg, var(--btn-bg)); }
  .danger { background: var(--vscode-errorForeground, #f14c4c); color: #fff; }
</style>
