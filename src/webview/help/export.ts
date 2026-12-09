import type { HelpEntry } from '../help';

export const HELP_EXPORT: Record<string, HelpEntry> = {
  // ---- Export → Image ----------------------------------------------------------

  'export.png': {
    title: 'Export PNG',
    what: 'Saves the current map view as a PNG file.',
    intuition:
      'The exported image matches exactly what is shown on screen: the current point positions, colors, labels, and outlines, ' +
      'at the current zoom level, on the current background color. ' +
      'Resolution equals the canvas size in CSS pixels (the panel width × height).',
    when: 'For presentations, reports, or sharing a snapshot of the current state.',
    cost: 'none',
  },

  // ---- Export → To the DataFrame -----------------------------------------------

  'export.writeSection': {
    title: 'To the DataFrame',
    what: 'Write Atlas results back to the original DataFrame as new columns.',
    intuition:
      'Each entry writes a different kind of annotation: coordinates place each row on the map, ' +
      'cluster names come from the automatic clustering, tags and brush classes come from manual annotation, ' +
      'and shape tags come from closed shapes drawn on the map. ' +
      'The host shows a confirmation dialog before writing; the write cannot be undone inside Atlas.',
    when: 'After computing the layout or annotating points, to save the results for further analysis.',
    cost: 'none',
  },

  'export.addCoordinates': {
    title: 'Write coordinates (umap_x, umap_y)',
    what: 'Writes the 2D (or 3D) map coordinates as new columns to the DataFrame.',
    intuition:
      'Each row that is on the map gets its x and y position in umap_x and umap_y (and umap_z in 3D); ' +
      'rows that were dropped (by sampling, missing-value policy, or not yet placed) receive NaN. ' +
      'Requires all rows to be placed first (Layout → Result → Place all rows) when anchors < all rows.',
    when: 'Before exporting DataMapPlot code, or when you want to use the coordinates in your own analysis.',
    cost: 'none',
  },

  'export.addClusters': {
    title: 'Write cluster names',
    what: 'Writes the name of each row\'s automatic cluster into a new column.',
    intuition:
      'Each row that belongs to a cluster gets its cluster name; rows in no cluster receive NaN. ' +
      'Cluster names come from Annotate → Labels → Name by.',
    when: 'To color or filter by cluster in another tool, or to use cluster membership in a model.',
    cost: 'none',
  },

  'export.addTags': {
    title: 'Write tags',
    what: 'Writes a tag string into a column for every selected row.',
    intuition:
      'Selected rows get the tag you typed; other rows keep their existing value in that column. ' +
      'If the column does not exist it is created. Run multiple writes with different tags to build a multi-class label.',
    when: 'To label a cluster or region of interest for use in downstream analysis.',
    cost: 'none',
  },

  'export.addBrush': {
    title: 'Write brush classes',
    what: 'Writes the brush class names for all painted rows into a column.',
    intuition:
      'Rows you painted with the Brush tool get the name of the class they were assigned; ' +
      'rows you erased or never painted keep their existing value. ' +
      'Use Annotate → Brush tagging to paint rows first.',
    when: 'To write a multi-class annotation built up from several brush strokes.',
    cost: 'none',
  },

  'export.addShapeTag': {
    title: 'Write shape tag',
    what: 'Tags all points inside the selected shape with the current brush class name.',
    intuition:
      'Points whose map coordinates fall inside the selected rectangle, ellipse, polygon, or freehand shape ' +
      'get the current class name; points outside keep their existing value. ' +
      'Select a shape on the map first (Annotate → Shapes, then click a shape).',
    when: 'To annotate a spatial region of the map without manual lasso selection.',
    cost: 'none',
  },

  'export.selectionToFrame': {
    title: 'New DataFrame from selection',
    what: 'Creates a new DataFrame in the kernel session containing only the selected rows.',
    intuition:
      'The new variable is named automatically (e.g. df_selection) and appears in the Positron Variables pane. ' +
      'The rows are taken from the original DataFrame (before sampling), so the full data is preserved.',
    when: 'To investigate a cluster further in the console, or to run a model on a subset of the data.',
    cost: 'none',
  },

  'export.savedSelections': {
    title: 'Write saved selection',
    what: 'Writes the rows of a saved selection as a tag string into a column of the DataFrame.',
    intuition:
      'Choose a saved selection from the list, type a tag label (the string written to the column for the matching rows), ' +
      'and a column name. Other rows keep their existing value in that column. ' +
      'If the column does not exist it is created. ' +
      'Stale selections (from an earlier preparation) cannot be written until you re-prepare with the original settings.',
    when: 'To write the membership of a saved group into the DataFrame for downstream analysis.',
    cost: 'none',
  },

  // ---- Export → Code -----------------------------------------------------------

  'export.copyRGgumap': {
    title: 'Copy as R code (ggumap)',
    what: 'Copies a self-contained R script that reproduces this map with ggplot2 and the ggumap package.',
    intuition:
      'The snippet calls ggplot() + geom_umap() with the current feature columns, UMAP parameters and color aesthetic. ' +
      'If labels are on, a stat_umap(geom = "text") layer is added. ' +
      'Install ggumap first: pak::pak("jeroenjanssens/ggumap").',
    when: 'To reproduce the map in R, or to share the exact configuration as an R script.',
    cost: 'none',
  },

  'export.copyPython': {
    title: 'Copy as Python (umap-learn)',
    what: 'Copies a self-contained Python script that reproduces this map with umap-learn.',
    intuition:
      'The snippet includes the feature list, sampling, standardization, PCA, missing-value handling, and all UMAP parameters ' +
      "with umap-learn's parameter names (n_neighbors, min_dist, etc.). " +
      'Paste it into a notebook cell to reproduce the layout outside Atlas.',
    when: 'To share the exact map configuration, or to run UMAP on a server with umap-learn installed.',
    cost: 'none',
    dataMapPlot: 'umap.UMAP()',
  },

  'export.copyPolarsUmap': {
    title: 'Copy as Python (polars-umap)',
    what: 'Copies a self-contained Python script that reproduces this map with polars-umap (UMAP in Rust, inside Polars).',
    intuition:
      'polars-umap is typically 10–30× faster than umap-learn on large frames and runs UMAP in a Rust thread pool. ' +
      'The snippet uses the same parameters as the umap-learn version but calls polars_umap.umap() on a Polars DataFrame.',
    when: 'When you want the fastest possible UMAP and have polars-umap installed.',
    cost: 'none',
  },

  'export.copyDataMapPlot': {
    title: 'Copy as DataMapPlot code',
    what: 'Copies Python that draws this map as an interactive DataMapPlot visualization.',
    intuition:
      'The snippet calls datamapplot.create_interactive_plot() with the umap_x and umap_y coordinates and the current label column. ' +
      'Add umap_x and umap_y to the DataFrame first (above). ' +
      'If you used automatic cluster labels, add them to the DataFrame first too (Annotate → Labels → Add clusters to DataFrame).',
    when: 'To produce a standalone HTML map that can be shared without Atlas.',
    cost: 'none',
    dataMapPlot: 'datamapplot.create_interactive_plot()',
  },

  'export.exportDataMapPlot': {
    title: 'Export with DataMapPlot',
    what: 'Saves the map as a self-contained interactive HTML file using DataMapPlot.',
    intuition:
      'Opens a save dialog, then calls datamapplot.create_interactive_plot() with the current coordinates, ' +
      'the active label column and the hover-text column. ' +
      'The resulting HTML file contains everything needed to explore the map in any browser.',
    when: 'To share the map as a standalone file without requiring Atlas or Python.',
    cost: 'none',
    dataMapPlot: 'datamapplot.create_interactive_plot()',
  },

  'export.exportHtml': {
    title: 'Export as HTML',
    what: 'Saves the map as a self-contained interactive HTML file that works offline in any browser.',
    intuition:
      'Opens a dialog to choose which columns to show in tooltips, then writes a single HTML file with the viewer JS, ' +
      'point positions, colors, labels, annotations, and tooltip text all embedded. ' +
      'The file supports pan/zoom, hover tooltips, legend toggles, search, and full screen.',
    when: 'To share the map as a standalone file without requiring Atlas, Positron, or Python.',
    cost: 'none',
  },

  'export.video': {
    title: 'Record video',
    what: 'Records a WebM video clip of the map animation or 3D turntable and saves it as a .webm file.',
    intuition:
      'Starts the animation (time mode) or auto-rotation (turntable mode), captures the deck.gl canvas via ' +
      'MediaRecorder for the chosen duration, then writes the resulting WebM file through the host save dialog.',
    when: 'To share a short animated clip of the layout changing over time, or a 3D rotation.',
    cost: 'none',
  },

  // ---- Search ------------------------------------------------------------------

  'search.query': {
    title: 'Search',
    what: 'Filter the map to highlight rows whose title text matches a query.',
    intuition:
      'Type a word or phrase; matching points are shown at full brightness while non-matching points fade. ' +
      'Press Enter to zoom the view to the matching points; press Escape to clear. ' +
      'The search runs locally when titles are preloaded, or via the kernel otherwise.',
    when: 'To find a specific item or group by name.',
    cost: 'none',
  },
};
