import type { HelpEntry } from '../help';

export const HELP_TOOLBAR: Record<string, HelpEntry> = {
  // ---- Plot toolbar ------------------------------------------------------------

  'toolbar.pan': {
    title: 'Pan and zoom',
    what: 'The default tool: drag to pan, scroll to zoom, hover for point details.',
    intuition:
      'While in pan mode you can still select points by holding Shift (adds to the selection) or Alt (removes from the selection) ' +
      'and dragging. Escape clears the selection.',
    cost: 'none',
  },

  'toolbar.lasso': {
    title: 'Lasso select',
    what: 'Draw a freehand outline around points to select them.',
    intuition:
      'Drag to draw the lasso; release to close it and select all points inside. ' +
      'Hold Shift while drawing to add to an existing selection; hold Alt to remove from it. ' +
      'The lasso is disabled until data preparation is complete.',
    cost: 'none',
  },

  'toolbar.fitView': {
    title: 'Fit to view',
    what: 'Resets the zoom and pan so all points are visible.',
    intuition: 'Equivalent to double-clicking the background. Useful after zooming into a cluster.',
    cost: 'none',
  },

  'toolbar.annotate': {
    title: 'Annotate',
    what: 'Click a point to add a callout annotation.',
    intuition:
      'While in annotate mode the cursor changes to a crosshair. ' +
      'Clicking a point opens a callout showing the title column value (or "Row N" if no title column is configured). ' +
      'Drag the callout to reposition it; double-click the text to edit it.',
    cost: 'none',
  },

  'toolbar.compass': {
    title: 'Compass / Rotation reset',
    what: 'Shows the current map rotation and resets it to north-up (0°) on click.',
    intuition:
      'The compass needle rotates with the map. ' +
      'Only visible when the map has been rotated away from the default north-up orientation. ' +
      'Click it to snap back to 0°. Use the [ and ] keys to rotate by 15° steps, or right-drag to rotate freely.',
    cost: 'none',
  },

  'toolbar.undo': {
    title: 'Undo',
    what: 'Undo the last action in Atlas (label drag, annotation edit, legend toggle, selection, histogram range, etc.).',
    intuition:
      'Atlas keeps up to 200 actions in its undo history for the current session. ' +
      'Consecutive dragging operations are merged into a single undo step. ' +
      'Keyboard shortcut: Ctrl+Z (Cmd+Z on Mac). ' +
      'Note: writes to the DataFrame (tags, coordinates) cannot be undone.',
    cost: 'none',
  },

  'toolbar.redo': {
    title: 'Redo',
    what: 'Redo the last undone action.',
    intuition:
      'Reapplies changes that were undone with Undo. The redo stack is cleared whenever a new action is recorded. ' +
      'Keyboard shortcut: Ctrl+Shift+Z / Ctrl+Y (Cmd+Shift+Z on Mac).',
    cost: 'none',
  },

  // ---- Navigation settings (item 1) --------------------------------------------

  'nav.preset': {
    title: 'Navigation preset',
    what: 'Sets the mouse and gesture control scheme.',
    intuition:
      '"Data map" (default): scroll to zoom, drag to pan, right-drag to rotate (2D). ' +
      '"Molecular viewer": same as Data map; intended for 3D point clouds. ' +
      '"3D / CAD": middle-drag to pan, left-drag to rotate, scroll to zoom. ' +
      '"Design": Space+drag to pan, Ctrl+scroll to zoom; mimics Figma/Sketch.',
    when: 'Change when the default drag-to-pan conflicts with your workflow, or when you prefer CAD/design conventions.',
    cost: 'none',
  },

  'nav.scrollGesture': {
    title: 'Scroll gesture',
    what: 'What happens when you scroll (or use a two-finger trackpad swipe) over the map.',
    intuition:
      '"Zoom" (default) zooms in and out. ' +
      '"Pan" scrolls the map vertically, with horizontal two-finger swipe panning horizontally.',
    when: 'Set to "Pan" if your workflow involves a lot of vertical scrolling rather than zooming.',
    cost: 'none',
  },

  'nav.zoomToCursor': {
    title: 'Zoom to cursor',
    what: 'When enabled, zooming keeps the point under the cursor stationary.',
    intuition:
      'With "Zoom to cursor" on (default) the map zooms into the spot where your mouse is, like a geographic map. ' +
      'With it off, the map always zooms toward the view center.',
    cost: 'none',
  },

  'nav.invertZoom': {
    title: 'Invert zoom direction',
    what: 'Reverses the scroll-to-zoom direction.',
    intuition:
      'By default, scrolling up / pinching out zooms in. ' +
      'Enable this to reverse that so scrolling up zooms out, matching some CAD or mapping applications.',
    cost: 'none',
  },

  'nav.emulateMiddleButton': {
    title: 'Emulate middle button',
    what: 'Treats Alt + left-drag as a middle-button drag.',
    intuition:
      'Useful with the "3D / CAD" preset on a laptop trackpad where there is no physical middle button. ' +
      'Enable this and Alt+drag will pan instead of rotate in that preset.',
    cost: 'none',
  },

  // ---- Layers (A2) ------------------------------------------------------------

  'layers.visibility': {
    title: 'Layer visibility',
    what: 'Show or hide a layer on the map.',
    intuition:
      'Click the eye icon to toggle a layer on or off. ' +
      'Hiding the base map removes all data points from the view, leaving only label and outline layers. ' +
      'Useful for checking that labels are positioned correctly against a blank background.',
    cost: 'none',
  },

  'layers.opacity': {
    title: 'Layer opacity',
    what: 'Multiplies the layer opacity on top of the global point-opacity setting.',
    intuition:
      'At 1.0 (the default) the layer renders at the opacity set by the Display → Opacity slider. ' +
      'Lower values fade the layer without changing the global opacity. ' +
      'Setting a layer to 0.5 and the global opacity to 0.8 gives an effective opacity of 0.4 for that layer.',
    cost: 'none',
  },

  'layers.blending': {
    title: 'Layer blending',
    what: 'How the layer is composited over the layers behind it.',
    intuition:
      '"Normal" (default) draws points with standard alpha compositing: each point covers what is behind it. ' +
      '"Additive" adds point colors together — dense areas become brighter and saturate toward white, ' +
      'which makes it easy to see where many points pile up.',
    when: 'Use "Additive" when many points overlap and you want density to show up as brightness rather than a uniform mass.',
    cost: 'none',
  },
};
