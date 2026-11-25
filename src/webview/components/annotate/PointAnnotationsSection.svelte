<script lang="ts">
  import type { Atlas } from '../../atlas.svelte';
  import Section from '../Section.svelte';
  import Info from '../controls/Info.svelte';

  let { atlas }: { atlas: Atlas } = $props();

  // ---- Annotations list (A4) ----
  const annotationList = $derived([...atlas.annotations.values()]);

  function goToAnnotation(ann: { worldX: number; worldY: number }) {
    // Zoom to and center the annotated point.
    atlas.renderer?.fit([ann.worldX - 1, ann.worldY - 1, ann.worldX + 1, ann.worldY + 1], true, atlas.legendWidth());
  }

  let importError = $state('');

  function onImportFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        atlas.importAnnotationsJson(String(reader.result));
        importError = '';
      } catch (err) {
        importError = `Import failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    };
    reader.readAsText(file);
  }

  function downloadAnnotations() {
    const json = atlas.exportAnnotationsJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${atlas.variable || 'annotations'}_annotations.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<!-- Point annotations (A4) -->
<Section {atlas} id="pointAnnotations" title="Annotations">
  {#if atlas.dims === 3}<div class="hint muted">In 3D: callout boxes are HTML overlays at projected positions with depth fade; offsets move in the XY plane at the point's depth. Dragging resets when you switch back to 2D (offsets are stored in XY map coordinates only).</div>{/if}
  <div class="hint muted">
    <Info id="pointAnnotations.list" />
    Use the <span class="codicon codicon-pin" aria-label="pin" style="font-size:12px;vertical-align:-1px;"></span> Annotate tool in the toolbar to click a point and add a callout, or click <strong>Annotate</strong> on the hover card.
    Drag callouts to reposition them; double-click to edit text.
  </div>
  {#if annotationList.length}
    <div class="ann-list" role="list">
      {#each annotationList as ann (ann.id)}
        <div class="ann-item" role="listitem">
          <button class="ann-goto icon-btn" title="Go to annotation" aria-label="Go to annotation" onclick={() => goToAnnotation(ann)}>
            <span class="codicon codicon-location" aria-hidden="true"></span>
          </button>
          <span class="ann-item-text" title={ann.text}>{ann.text || `Row ${ann.row}`}</span>
          <!-- Q12: keep-near-point toggle — clamps the callout box to 200 px from its anchor on screen -->
          <button
            class="ann-clamp icon-btn"
            class:active={ann.clampToAnchor}
            title={ann.clampToAnchor ? 'Keep near point: on — click to disable' : 'Keep near point: off — click to enable'}
            aria-label={ann.clampToAnchor ? 'Disable keep near point' : 'Enable keep near point'}
            onclick={() => atlas.updateAnnotationClamp(ann.id, !ann.clampToAnchor)}
          >
            <span class="codicon codicon-pin" aria-hidden="true"></span>
          </button>
          <button class="ann-del icon-btn" title="Delete" aria-label="Delete annotation" onclick={() => atlas.removeAnnotation(ann.id)}>
            <span class="codicon codicon-trash" aria-hidden="true"></span>
          </button>
        </div>
      {/each}
    </div>
    <div class="btn-row">
      <button onclick={downloadAnnotations} title="Export annotations as JSON">Export JSON</button>
      <button class="danger" onclick={() => atlas.clearAnnotations()} title="Remove all annotations">Clear all</button>
    </div>
  {:else}
    <div class="hint muted">No annotations yet.</div>
  {/if}
  <div class="btn-row">
    <label class="file-btn" title="Import annotations from a JSON file">
      Import JSON
      <input type="file" accept=".json,application/json" onchange={onImportFile} style="display:none" />
    </label>
  </div>
  {#if importError}<div class="hint error">{importError}</div>{/if}
</Section>

<style>
  .ann-list { display: flex; flex-direction: column; gap: 2px; margin: 4px 0; }
  .ann-item { display: flex; align-items: center; gap: 4px; padding: 2px 0; }
  .ann-item-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.9em; }
  .ann-goto, .ann-del, .ann-clamp { background: none; border: none; cursor: pointer; color: var(--muted); padding: 0 2px; display: flex; align-items: center; }
  .ann-goto:hover, .ann-del:hover, .ann-clamp:hover { color: var(--vscode-editor-foreground, #ccc); }
  .ann-goto .codicon, .ann-del .codicon, .ann-clamp .codicon { font-size: 13px; }
  .ann-clamp.active { color: var(--vscode-textLink-foreground, #3794ff); }
  .file-btn { display: inline-block; padding: 3px 10px; background: var(--btn-bg); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; cursor: pointer; font: inherit; color: var(--btn-fg); }
  .file-btn:hover { background: var(--btn-hover-bg, var(--btn-bg)); }
  .hint.error { color: var(--vscode-errorForeground, #f14c4c); }
  .danger { background: var(--vscode-errorForeground, #f14c4c); color: #fff; }
</style>
