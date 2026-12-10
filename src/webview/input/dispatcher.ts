/**
 * Input dispatcher — routes keyboard events to Atlas actions.
 *
 * Responsibilities:
 *  - In Positron (VS Code webview, no harness): all keyboard shortcuts arrive via
 *    ToWebview { type: 'command' } forwarded by the VS Code keybinding machinery.
 *    No window keyboard listener is registered — avoids double-dispatch.
 *  - In a plain browser (dev server) or the Playwright harness: a window-level
 *    keyboard listener is registered so shortcuts work without VS Code.
 *    The harness defines window.__harness (acquireVsCodeApi is mocked but Playwright
 *    key events reach the DOM), so we detect it and register the listener.
 *  - Routes keys to atlas methods based on 2D/3D mode.
 *  - Does NOT intercept pointer/wheel events (handled by the deck.gl controller
 *    and by LassoLayer for the lasso overlay).
 *
 * Key policy (browser-only listener):
 *  - Skip when an input, select, or textarea has focus (the user is typing).
 *  - Skip modifier-only keys (Shift, Alt, Ctrl, Meta on their own).
 *  - ctrl+z / ctrl+shift+z handled before the modifier guard.
 *
 * Usage:
 *   const d = new InputDispatcher(atlas);
 *   // call d.destroy() when the Atlas instance is torn down.
 */

import type { Atlas } from '../atlas.svelte';
import { isVsCodeWebview } from '../vscode';
import type { ActionId } from './bindings';

/**
 * Milliseconds after markEscConsumed() during which dispatch('select.esc') is a no-op.
 * In-progress interactions (histogram drag, lasso, shapes drawing) call markEscConsumed()
 * in their capture-phase keydown handler; this prevents the VS Code keybinding's async
 * select.esc message from ALSO running when the interaction already handled Escape.
 */
const ESC_CONSUMED_MS = 50;
let _escConsumedUntil = 0;

/**
 * Mark that an in-progress UI interaction (histogram drag, lasso drawing, etc.) has
 * consumed the current Escape keypress. Call this from a capture-phase keydown handler
 * alongside stopImmediatePropagation(). It guards against the VS Code keybinding's
 * async select.esc message arriving after the interaction already handled Escape.
 */
export function markEscConsumed(): void {
  _escConsumedUntil = Date.now() + ESC_CONSUMED_MS;
}

/** How many world units to pan per key press (at current zoom). */
const KEY_PAN_FRACTION = 0.2;
/** Rotation step in degrees for [ and ] keys. */
const KEY_ROTATE_STEP = 15;
/** Zoom step per key press (deck.gl zoom levels). */
const KEY_ZOOM_STEP = 0.5;

/** True when the event target is an interactive text element (suppress navigation keys). */
function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (t.isContentEditable) return true;
  return false;
}

export class InputDispatcher {
  private readonly atlas: Atlas;
  private readonly onKey: ((e: KeyboardEvent) => void) | null;

  constructor(atlas: Atlas) {
    this.atlas = atlas;
    // Register the keydown listener when:
    //  - Not a VS Code webview (plain browser / dev server), OR
    //  - Running in the harness (window.__harness defined): acquireVsCodeApi is mocked but
    //    real Playwright key events reach the DOM, so we need the listener.
    // In production Positron: isVsCodeWebview = true and no __harness → listener omitted;
    // VS Code keybindings send { type: 'command' } messages instead.
    const isHarness = typeof (window as unknown as { __harness?: unknown }).__harness !== 'undefined';
    if (!isVsCodeWebview || isHarness) {
      this.onKey = (e) => this.handleKey(e);
      window.addEventListener('keydown', this.onKey);
    } else {
      this.onKey = null;
    }
  }

  destroy(): void {
    if (this.onKey) {
      window.removeEventListener('keydown', this.onKey);
    }
  }

  /**
   * Execute an action by its action id.
   * Called both from the keyboard handler and from the host's 'command' message.
   */
  dispatch(actionId: ActionId): void {
    const a = this.atlas;
    switch (actionId) {
      // ---- View -------------------------------------------------------------------
      case 'view.reset':
        a.fitView();
        break;
      case 'view.zoomIn':
        a.renderer?.adjustZoom(KEY_ZOOM_STEP);
        break;
      case 'view.zoomOut':
        a.renderer?.adjustZoom(-KEY_ZOOM_STEP);
        break;
      case 'view.panLeft':
        a.renderer?.panByFraction(-KEY_PAN_FRACTION, 0);
        break;
      case 'view.panRight':
        a.renderer?.panByFraction(KEY_PAN_FRACTION, 0);
        break;
      case 'view.panUp':
        a.renderer?.panByFraction(0, -KEY_PAN_FRACTION);
        break;
      case 'view.panDown':
        a.renderer?.panByFraction(0, KEY_PAN_FRACTION);
        break;
      // ---- 2D rotation ------------------------------------------------------------
      case 'view.rotateLeft':
        if (a.dims === 2) {
          a.renderer?.adjustRotation2D(-KEY_ROTATE_STEP);
          a.rotation2D = a.renderer?.getRotation2D() ?? 0;
        }
        break;
      case 'view.rotateRight':
        if (a.dims === 2) {
          a.renderer?.adjustRotation2D(KEY_ROTATE_STEP);
          a.rotation2D = a.renderer?.getRotation2D() ?? 0;
        }
        break;
      case 'view.resetRotation':
        if (a.dims === 2) {
          a.renderer?.setRotation2D(0);
          a.rotation2D = 0;
        }
        break;
      // ---- 3D camera presets -----------------------------------------------------
      case 'view.top':
        if (a.dims === 3) a.setCameraPreset('top');
        break;
      case 'view.front':
        if (a.dims === 3) a.setCameraPreset('front');
        break;
      case 'view.side':
        if (a.dims === 3) a.setCameraPreset('side');
        break;
      // ---- Tools ------------------------------------------------------------------
      case 'tool.pan':
        a.tool = 'pan';
        break;
      case 'tool.lasso':
        a.tool = a.tool === 'lasso' ? 'pan' : 'lasso';
        break;
      case 'tool.annotate':
        if (a.dims !== 3) a.tool = a.tool === 'annotate' ? 'pan' : 'annotate';
        break;
      case 'tool.brush':
        if (a.dims !== 3) {
          a.tool = 'annotate';
          a.setAnnotateTool('brush');
        }
        break;
      case 'tool.shapes':
        if (a.dims !== 3) {
          a.tool = 'annotate';
          a.setAnnotateTool('shapes');
        }
        break;
      // ---- Select -----------------------------------------------------------------
      case 'select.all':
        // Select all visible points (creates a mask of all ones)
        if (a.prepared && a.prepared.nKept > 0) {
          const mask = new Uint8Array(Math.ceil(a.prepared.nKept / 8));
          mask.fill(0xff);
          a.setSelection(mask);
        }
        break;
      case 'select.clear':
        a.clearSelection();
        break;
      case 'select.esc':
        // Guard: an in-progress interaction (histogram drag, lasso, shapes drawing) consumed
        // this Esc via its capture-phase handler and called markEscConsumed(). Skip here so
        // the VS Code keybinding's async message does not also clear selection/filters.
        if (Date.now() < _escConsumedUntil) break;
        // Priority: cheat sheet → pinned card → selection → neighbors → other filters.
        // "neighbors" sit between selection and other filters because they are displayed as
        // a filter chip and are independent of the pinned card (unpinning keeps neighbors).
        // Each press closes exactly one layer so the user knows what each Esc did.
        if (a.cheatSheetVisible) {
          a.cheatSheetVisible = false;
        } else if (a.pinnedCard) {
          a.closePinnedCard();
        } else if (a.selection) {
          a.clearSelection();
        } else if (a.neighborState) {
          a.clearNeighbors();
        } else if (a.histFilter || a.hiddenCategories.size > 0 || a.searchMask) {
          if (a.histFilter) a.setHistRange(null);
          if (a.hiddenCategories.size > 0) a.showAllCategories();
          if (a.searchMask) a.clearSearch();
        }
        break;
      // ---- Misc -------------------------------------------------------------------
      case 'view.toggleFullScreen':
        a.toggleFullscreen();
        break;
      case 'view.toggle3D':
        a.setDims(a.dims === 2 ? 3 : 2);
        break;
      case 'view.toggle3DOrtho':
        if (a.dims === 3) {
          a.setView({ orthographic3D: !a.view.orthographic3D });
        }
        break;
      case 'view.showControls':
        a.cheatSheetVisible = !a.cheatSheetVisible;
        break;
      case 'edit.undo':
        a.undo();
        break;
      case 'edit.redo':
        a.redo();
        break;
      // ---- Brush tool --------------------------------------------------
      case 'brush.sizeUp':
        a.adjustBrushSize(5);
        break;
      case 'brush.sizeDown':
        a.adjustBrushSize(-5);
        break;
      // ---- Shapes order ------------------------------------------------
      case 'shapes.order.front':
        a.bringToFront(a.shapesSelectedId ?? '');
        break;
      case 'shapes.order.back':
        a.sendToBack(a.shapesSelectedId ?? '');
        break;
      case 'animate.playPause':
        a.togglePlay?.();
        break;
      // ---- Grid mode ---------------------------------------------------
      case 'view.toggleGrid':
        a.toggleGrid();
        break;
    }
  }

  private handleKey(e: KeyboardEvent): void {
    if (isTyping(e)) return;
    // Don't fire on modifier-only presses.
    if (e.key === 'Shift' || e.key === 'Alt' || e.key === 'Control' || e.key === 'Meta') return;

    const key = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;
    const alt = e.altKey;

    // Space key — play/pause animation (must check raw e.key, space doesn't lowercase).
    if (e.key === ' ' && !ctrl && !alt && !shift) {
      this.dispatch('animate.playPause');
      e.preventDefault();
      return;
    }

    // undo/redo need modifiers; skip if no modifier or non-matching combo.
    if (ctrl && key === 'z' && !shift) {
      this.dispatch('edit.undo');
      e.preventDefault();
      return;
    }
    if (ctrl && key === 'z' && shift) {
      this.dispatch('edit.redo');
      e.preventDefault();
      return;
    }

    // Grid toggle: Ctrl/Cmd+G.
    if (ctrl && key === 'g' && !shift && !alt) {
      this.dispatch('view.toggleGrid');
      e.preventDefault();
      return;
    }

    // Escape: clear selection / filters (priority order in dispatch below).
    // In-progress interactions (histogram drag, lasso, shapes drawing) use a capture-phase
    // listener with stopImmediatePropagation() — this handler never fires for those presses.
    if (key === 'escape' && !ctrl && !alt && !shift) {
      this.dispatch('select.esc');
      e.preventDefault();
      return;
    }

    // All navigation keys below are plain (no modifier) or we check explicitly.
    // Skip modifier combos we don't handle (let other handlers run).
    if (ctrl || alt) return;

    switch (key) {
      case 'r':
        if (!shift) {
          this.dispatch('view.reset');
          e.preventDefault();
        }
        break;
      case 'f':
        if (shift) {
          this.dispatch('view.toggleFullScreen');
          e.preventDefault();
        } else {
          this.dispatch('view.reset');
          e.preventDefault();
        }
        break;
      case 'home':
        if (!shift) {
          this.dispatch('view.reset');
          e.preventDefault();
        }
        break;
      case '+':
      case '=':
        this.dispatch('view.zoomIn');
        e.preventDefault();
        break;
      case '-':
        this.dispatch('view.zoomOut');
        e.preventDefault();
        break;
      case 'arrowleft':
        this.dispatch('view.panLeft');
        e.preventDefault();
        break;
      case 'arrowright':
        this.dispatch('view.panRight');
        e.preventDefault();
        break;
      case 'arrowup':
        this.dispatch('view.panUp');
        e.preventDefault();
        break;
      case 'arrowdown':
        this.dispatch('view.panDown');
        e.preventDefault();
        break;
      case '[':
        // In brush mode, [ decreases brush size.
        // In shapes mode with a selected shape, [ sends it to back.
        // Otherwise, [ rotates left.
        if (this.atlas.annotateTool === 'brush') {
          this.dispatch('brush.sizeDown');
        } else if (this.atlas.annotateTool === 'shapes' && this.atlas.shapesSelectedId) {
          this.dispatch('shapes.order.back');
        } else {
          this.dispatch('view.rotateLeft');
        }
        e.preventDefault();
        break;
      case ']':
        // In brush mode, ] increases brush size.
        // In shapes mode with a selected shape, ] brings it to front.
        // Otherwise, ] rotates right.
        if (this.atlas.annotateTool === 'brush') {
          this.dispatch('brush.sizeUp');
        } else if (this.atlas.annotateTool === 'shapes' && this.atlas.shapesSelectedId) {
          this.dispatch('shapes.order.front');
        } else {
          this.dispatch('view.rotateRight');
        }
        e.preventDefault();
        break;
      case 'v':
        this.dispatch('tool.pan');
        e.preventDefault();
        break;
      case 'l':
        this.dispatch('tool.lasso');
        e.preventDefault();
        break;
      case 'a':
        this.dispatch('tool.annotate');
        e.preventDefault();
        break;
      case 'b':
        this.dispatch('tool.brush');
        e.preventDefault();
        break;
      case 's':
        this.dispatch('tool.shapes');
        e.preventDefault();
        break;
      case 'd':
        this.dispatch('view.toggle3D');
        e.preventDefault();
        break;
      case 'n':
        this.dispatch('view.resetRotation');
        e.preventDefault();
        break;
      case '?':
        this.dispatch('view.showControls');
        e.preventDefault();
        break;
      case '1':
        if (shift) {
          this.dispatch('view.reset');
          e.preventDefault();
        } else if (this.atlas.dims === 3) {
          this.dispatch('view.top');
          e.preventDefault();
        }
        break;
      case '2':
        if (!shift && this.atlas.dims === 3) {
          this.dispatch('view.front');
          e.preventDefault();
        }
        break;
      case '3':
        if (!shift && this.atlas.dims === 3) {
          this.dispatch('view.side');
          e.preventDefault();
        }
        break;
      case '5':
        // Toggle orthographic / perspective (Blender numpad-5 analogue).
        if (!shift && this.atlas.dims === 3) {
          this.dispatch('view.toggle3DOrtho');
          e.preventDefault();
        }
        break;
      case 'numpad7':
        if (this.atlas.dims === 3) {
          this.dispatch('view.top');
          e.preventDefault();
        }
        break;
      case 'numpad1':
        if (this.atlas.dims === 3) {
          this.dispatch('view.front');
          e.preventDefault();
        }
        break;
      case 'numpad3':
        if (this.atlas.dims === 3) {
          this.dispatch('view.side');
          e.preventDefault();
        }
        break;
    }
  }
}
