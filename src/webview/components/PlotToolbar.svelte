<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import { tooltip } from './controls/tooltip';
import { keyPlatform, shortcutLabel } from '../input/shortcut';
import SelectionBadge from './SelectionBadge.svelte';
let { atlas, mapWidth = 1400 }: { atlas: Atlas; mapWidth?: number } = $props();

const platform = $derived(keyPlatform(atlas.platform));
/** The shortcut of a navigation action, with the user's own keybindings. */
const key = (actionId: string) => shortcutLabel(actionId, platform, atlas.userKeybindings);

// Keep atlas.fullscreen in sync with the browser Fullscreen API events.
function onFullscreenChange() {
  if (!atlas.isPositron) {
    atlas.fullscreen = !!document.fullscreenElement;
  }
}

/** At map widths < 700 px the view-actions group collapses into an overflow menu. */
const useOverflow = $derived(mapWidth < 700);

let overflowOpen = $state(false);

function toggleOverflow() {
  overflowOpen = !overflowOpen;
  if (overflowOpen) {
    // Focus the first enabled menu item on the next frame
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.overflow-menu button:not(:disabled)')?.focus();
    });
  }
}

function closeOverflow() {
  overflowOpen = false;
}

/** Close the overflow menu and return focus to the ⋯ button. */
function closeOverflowAndRefocus() {
  overflowOpen = false;
  // Return focus to the overflow button so keyboard users don't get lost.
  document.querySelector<HTMLElement>('.overflow-btn')?.focus();
}

function onDocClick(e: MouseEvent) {
  if (!overflowOpen) return;
  const btn = document.querySelector('.overflow-btn');
  const menu = document.querySelector('.overflow-menu');
  if (btn && menu) {
    if (!btn.contains(e.target as Node) && !menu.contains(e.target as Node)) {
      overflowOpen = false;
    }
  }
}

/** Keyboard navigation inside the overflow menu: Escape closes, arrows move focus. */
function onMenuKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeOverflowAndRefocus();
    return;
  }
  const items = Array.from(document.querySelectorAll<HTMLElement>('.overflow-menu button:not(:disabled)'));
  if (items.length === 0) return;
  const current = document.activeElement as HTMLElement;
  const idx = items.indexOf(current);
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    items[(idx + 1) % items.length]?.focus();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    items[(idx - 1 + items.length) % items.length]?.focus();
  }
}
</script>

<svelte:document onfullscreenchange={onFullscreenChange} onclick={onDocClick} />

<!-- ── Left toolbar: selection and annotation tools ── -->
<!-- Plot toolbar styled as Positron action bar: 28px high, 24px transparent icon buttons, 4px radius. -->
<div class="plot-toolbar" role="toolbar" aria-label="Map tools">
  <!-- Pan tool: codicon-move -->
  <button class="tool" class:active={atlas.tool === 'pan'} aria-pressed={atlas.tool === 'pan'} aria-label={atlas.dims === 3 ? 'Rotate' : 'Pan and zoom'}
    use:tooltip={atlas.dims === 3
      ? { label: 'Rotate', description: 'Drag to rotate, Shift-drag to pan, scroll to zoom.', shortcut: key('tool.pan') }
      : { label: 'Pan and zoom', description: 'Drag to pan, scroll to zoom, hover a point for details. Hold Shift (add) or Alt (remove) and drag to select.', shortcut: key('tool.pan') }}
    onclick={() => (atlas.tool = 'pan')}>
    <span class="codicon codicon-move" aria-hidden="true"></span>
  </button>

  <!-- Lasso tool: custom lasso SVG (16 px, currentColor, codicon style) -->
  <button class="tool" class:active={atlas.tool === 'lasso'} aria-pressed={atlas.tool === 'lasso'} aria-label="Lasso select"
    use:tooltip={{ label: 'Lasso select', description: 'Drag around points to select them. Shift adds to the selection, Alt removes, Escape clears.', shortcut: key('tool.lasso') }}
    disabled={!atlas.prepared} onclick={() => (atlas.tool = atlas.tool === 'lasso' ? 'pan' : 'lasso')}>
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true">
      <ellipse cx="8" cy="6.1" rx="5.8" ry="3.5" stroke-dasharray="2 1.5"/>
      <path d="M4.2 9.1c-.6.9-.5 2.1.4 2.6.9.5 1.4 1.4 1 2.4"/>
    </svg>
  </button>

  <!-- Annotate tool: codicon-pin; hidden in 3D -->
  {#if atlas.dims !== 3}
    <button class="tool" class:active={atlas.tool === 'annotate'} aria-pressed={atlas.tool === 'annotate'} aria-label="Annotate"
      use:tooltip={{ label: 'Annotate', description: 'Click a point to add a callout. Drag a callout to move it; double-click it to edit the text.', shortcut: key('tool.annotate') }}
      disabled={!atlas.prepared} onclick={() => (atlas.tool = atlas.tool === 'annotate' ? 'pan' : 'annotate')}>
      <span class="codicon codicon-pin" aria-hidden="true"></span>
    </button>

    <!-- Brush tagging tool -->
    <button class="tool" class:active={atlas.annotateTool === 'brush'} aria-pressed={atlas.annotateTool === 'brush'} aria-label="Brush"
      use:tooltip={{ label: 'Brush', description: 'Drag over points to assign the current class; Alt-drag erases. Click a cluster to fill it. [ and ] change the size.' }}
      disabled={!atlas.prepared}
      onclick={() => atlas.setAnnotateTool(atlas.annotateTool === 'brush' ? null : 'brush')}>
      <span class="codicon codicon-paintcan" aria-hidden="true"></span>
    </button>

    <!-- Shapes tool -->
    <button class="tool" class:active={atlas.annotateTool === 'shapes'} aria-pressed={atlas.annotateTool === 'shapes'} aria-label="Shapes"
      use:tooltip={{ label: 'Shapes', description: 'Draw rectangles, ellipses, polygons, lines, arrows and text on the map.' }}
      disabled={!atlas.prepared}
      onclick={() => atlas.setAnnotateTool(atlas.annotateTool === 'shapes' ? null : 'shapes')}>
      <span class="codicon codicon-symbol-misc" aria-hidden="true"></span>
    </button>
  {/if}

  <!-- T3: 3D camera controls (shown only in 3D mode) -->
  {#if atlas.dims === 3}
    <span class="sep" aria-hidden="true"></span>

    <!-- Auto-rotate toggle -->
    <button class="tool" class:active={atlas.autoRotate} aria-pressed={atlas.autoRotate} aria-label="Auto-rotate"
      use:tooltip={{ label: 'Auto-rotate', description: 'Spin the 3D view continuously.' }} disabled={!atlas.prepared}
      onclick={() => atlas.toggleAutoRotate()}>
      <span class="codicon codicon-sync" aria-hidden="true"></span>
    </button>

    <span class="sep" aria-hidden="true"></span>

    <!-- Camera presets -->
    <button class="tool" aria-label="Top view" use:tooltip={{ label: 'Top view', description: 'Look straight down.', shortcut: key('view.top') }} disabled={!atlas.prepared}
      onclick={() => atlas.setCameraPreset('top')}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
        <rect x="3" y="3" width="10" height="10" rx="1"/>
        <line x1="8" y1="1" x2="8" y2="3"/>
        <line x1="8" y1="13" x2="8" y2="15"/>
      </svg>
    </button>
    <button class="tool" aria-label="Front view" use:tooltip={{ label: 'Front view', description: 'Look along the Y axis.', shortcut: key('view.front') }} disabled={!atlas.prepared}
      onclick={() => atlas.setCameraPreset('front')}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
        <rect x="3" y="3" width="10" height="10" rx="1"/>
        <line x1="1" y1="8" x2="3" y2="8"/>
        <line x1="13" y1="8" x2="15" y2="8"/>
      </svg>
    </button>
    <button class="tool" aria-label="Side view" use:tooltip={{ label: 'Side view', description: 'Look along the X axis.', shortcut: key('view.side') }} disabled={!atlas.prepared}
      onclick={() => atlas.setCameraPreset('side')}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">
        <rect x="3" y="3" width="10" height="10" rx="1"/>
        <line x1="13" y1="8" x2="15" y2="8"/>
        <line x1="1" y1="8" x2="3" y2="8"/>
        <line x1="10" y1="5" x2="13" y2="8"/>
        <line x1="10" y1="11" x2="13" y2="8"/>
      </svg>
    </button>
  {/if}

  <!-- Compass: 2D rotation indicator + reset (item 14, hidden in 3D) -->
  {#if atlas.dims !== 3 && atlas.rotation2D !== 0}
    <button class="tool compass" aria-label="Reset rotation" disabled={!atlas.prepared}
      use:tooltip={{ label: 'Reset rotation', description: `The map is rotated ${atlas.rotation2D.toFixed(0)}°. Click to turn it north-up.`, shortcut: key('view.resetRotation') }}
      onclick={() => atlas.resetRotation2D()}>
      <!-- Compass needle SVG, rotated by rotation2D degrees -->
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
        style="transform: rotate({atlas.rotation2D}deg); transform-origin: 50% 50%;">
        <!-- North arrow (red tip pointing up) -->
        <polygon points="8,2 10,10 8,8.5 6,10" fill="var(--vscode-charts-red, #f14c4c)" />
        <!-- South arrow (grey) -->
        <polygon points="8,14 10,6 8,7.5 6,6" fill="currentColor" opacity="0.5" />
        <!-- Center dot -->
        <circle cx="8" cy="8" r="1.3" fill="currentColor" />
      </svg>
    </button>
  {/if}

  <span class="sep" aria-hidden="true"></span>

  <!-- Undo -->
  <button class="tool" aria-label={atlas.undoLabel ? `Undo: ${atlas.undoLabel}` : 'Undo'}
    use:tooltip={{ label: 'Undo', description: atlas.undoLabel ? atlas.undoLabel : 'Nothing to undo.', shortcut: key('edit.undo') }}
    disabled={!atlas.undoLabel}
    onclick={() => atlas.undo()}>
    <span class="codicon codicon-discard" aria-hidden="true"></span>
  </button>

  <!-- Redo -->
  <button class="tool" aria-label={atlas.redoLabel ? `Redo: ${atlas.redoLabel}` : 'Redo'}
    use:tooltip={{ label: 'Redo', description: atlas.redoLabel ? atlas.redoLabel : 'Nothing to redo.', shortcut: key('edit.redo') }}
    disabled={!atlas.redoLabel}
    onclick={() => atlas.redo()}>
    <span class="codicon codicon-redo" aria-hidden="true"></span>
  </button>

  <!-- Selection badge (stays in left toolbar, after undo/redo) -->
  {#if atlas.selectedCount > 0}
    <span class="sep" aria-hidden="true"></span>
    <SelectionBadge {atlas} />
  {/if}
</div>

<!-- ── Right toolbar: view actions (fit, grid, full screen, controls) ── -->
<div class="plot-toolbar plot-toolbar-right" role="toolbar" aria-label="Map view actions">
  {#if !useOverflow}
    <!-- Fit to view: codicon-screen-normal -->
    <button class="tool" use:tooltip={{ label: 'Fit to view', description: 'Zoom so that all points are visible.', shortcut: key('view.reset') }} aria-label="Fit to view" disabled={!atlas.prepared} onclick={() => atlas.fitView()}>
      <span class="codicon codicon-screen-normal" aria-hidden="true"></span>
    </button>

    <!-- Grid mode -->
    {#if atlas.phase === 'ready' || atlas.paused}
      <button class="tool" class:active={atlas.grid.enabled} aria-pressed={atlas.grid.enabled}
        aria-label={atlas.grid.enabled ? 'Exit grid mode' : 'Grid mode (small multiples)'}
        use:tooltip={atlas.grid.enabled
          ? { label: 'Exit grid mode', shortcut: key('view.toggleGrid') }
          : { label: 'Grid mode', description: 'Split the map into small multiples, each colored by its own column.', shortcut: key('view.toggleGrid') }}
        onclick={() => atlas.toggleGrid()}>
        <span class="codicon codicon-grid" aria-hidden="true"></span>
      </button>
    {/if}

    <!-- Fullscreen -->
    <button class="tool" class:active={atlas.fullscreen} aria-pressed={atlas.fullscreen} aria-label={atlas.fullscreen ? 'Exit full screen' : 'Full screen'}
      use:tooltip={atlas.fullscreen
        ? { label: 'Exit full screen', shortcut: key('view.toggleFullScreen') }
        : { label: 'Full screen', description: 'Maximize the Atlas panel.', shortcut: key('view.toggleFullScreen') }}
      onclick={() => atlas.toggleFullscreen()}>
      <span class="codicon {atlas.fullscreen ? 'codicon-screen-normal' : 'codicon-screen-full'}" aria-hidden="true"></span>
    </button>

    <span class="sep" aria-hidden="true"></span>

    <!-- Show controls / cheat sheet -->
    <button class="tool" class:active={atlas.cheatSheetVisible} aria-pressed={atlas.cheatSheetVisible}
      aria-label="Show controls" use:tooltip={{ label: 'Show controls', description: 'Every mouse and keyboard control of the current navigation preset.', shortcut: key('view.showControls') }}
      onclick={() => { atlas.cheatSheetVisible = !atlas.cheatSheetVisible; }}>
      <span class="codicon codicon-keyboard" aria-hidden="true"></span>
    </button>
  {:else}
    <!-- Overflow button — shown at narrow map widths (<700 px) -->
    <button class="tool overflow-btn" class:active={overflowOpen} aria-pressed={overflowOpen}
      aria-label="More view actions" aria-expanded={overflowOpen}
      use:tooltip={{ label: 'More view actions', description: 'Fit, grid, full screen and controls.' }}
      onclick={toggleOverflow}>
      <span class="codicon codicon-ellipsis" aria-hidden="true"></span>
    </button>

    {#if overflowOpen}
      <!-- Overflow menu panel anchored below the right toolbar -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="overflow-menu" role="menu" aria-label="View actions" tabindex="-1" onkeydown={onMenuKeyDown}>
        <!-- Fit to view -->
        <button class="tool overflow-item" role="menuitem"
          use:tooltip={{ label: 'Fit to view', description: 'Zoom so that all points are visible.', shortcut: key('view.reset') }}
          aria-label="Fit to view" disabled={!atlas.prepared}
          onclick={() => { atlas.fitView(); closeOverflow(); }}>
          <span class="codicon codicon-screen-normal" aria-hidden="true"></span>
          <span class="overflow-label">Fit to view</span>
        </button>

        <!-- Grid mode -->
        {#if atlas.phase === 'ready' || atlas.paused}
          <button class="tool overflow-item" role="menuitem"
            class:active={atlas.grid.enabled}
            aria-label={atlas.grid.enabled ? 'Exit grid mode' : 'Grid mode (small multiples)'}
            use:tooltip={atlas.grid.enabled
              ? { label: 'Exit grid mode', shortcut: key('view.toggleGrid') }
              : { label: 'Grid mode', description: 'Split the map into small multiples, each colored by its own column.', shortcut: key('view.toggleGrid') }}
            onclick={() => { atlas.toggleGrid(); closeOverflow(); }}>
            <span class="codicon codicon-grid" aria-hidden="true"></span>
            <span class="overflow-label">{atlas.grid.enabled ? 'Exit grid mode' : 'Grid mode'}</span>
          </button>
        {/if}

        <!-- Fullscreen -->
        <button class="tool overflow-item" role="menuitem"
          class:active={atlas.fullscreen}
          aria-label={atlas.fullscreen ? 'Exit full screen' : 'Full screen'}
          use:tooltip={atlas.fullscreen
            ? { label: 'Exit full screen', shortcut: key('view.toggleFullScreen') }
            : { label: 'Full screen', description: 'Maximize the Atlas panel.', shortcut: key('view.toggleFullScreen') }}
          onclick={() => { atlas.toggleFullscreen(); closeOverflow(); }}>
          <span class="codicon {atlas.fullscreen ? 'codicon-screen-normal' : 'codicon-screen-full'}" aria-hidden="true"></span>
          <span class="overflow-label">{atlas.fullscreen ? 'Exit full screen' : 'Full screen'}</span>
        </button>

        <!-- Show controls -->
        <button class="tool overflow-item" role="menuitem"
          class:active={atlas.cheatSheetVisible}
          aria-label="Show controls"
          use:tooltip={{ label: 'Show controls', description: 'Every mouse and keyboard control of the current navigation preset.', shortcut: key('view.showControls') }}
          onclick={() => { atlas.cheatSheetVisible = !atlas.cheatSheetVisible; closeOverflow(); }}>
          <span class="codicon codicon-keyboard" aria-hidden="true"></span>
          <span class="overflow-label">Show controls</span>
        </button>
      </div>
    {/if}
  {/if}
</div>

<style>
  /* Overflow menu: drops below the right toolbar, right-aligned */
  .overflow-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 4px;
    min-width: 160px;
    border-radius: 4px;
    background: var(--vscode-positronActionBar-background, var(--vscode-editor-background, #1e1e1e));
    border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
    box-shadow: 0 4px 12px var(--vscode-widget-shadow, rgba(0, 0, 0, 0.36));
  }
  .overflow-item {
    width: auto !important;
    display: flex !important;
    align-items: center;
    gap: 6px;
    padding: 0 8px !important;
    text-align: left;
    justify-content: flex-start !important;
  }
  .overflow-label {
    font-size: 12px;
    color: var(--vscode-positronActionBar-foreground, var(--vscode-foreground, #ccc));
    white-space: nowrap;
  }
</style>
