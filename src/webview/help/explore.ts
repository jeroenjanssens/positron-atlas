import type { HelpEntry } from '../help';

export const HELP_EXPLORE: Record<string, HelpEntry> = {
  // ---- Explore → Color ---------------------------------------------------------

  'explore.colorBy': {
    title: 'Color by',
    what: 'The DataFrame column used to color the points on the map.',
    intuition:
      'Categorical and boolean columns produce a palette of distinct colors (one per category). ' +
      'Numeric columns use a sequential colormap (Colormap setting). ' +
      'Choosing "None" renders all points in the default blue.',
    when: 'Switch to any column whose values you want to see reflected spatially.',
    cost: 'none',
  },

  'explore.treatAsCategories': {
    title: 'Treat as categories',
    what: 'Forces a numeric column to be colored as if it were categorical.',
    intuition:
      'Useful for integer columns that represent labels or IDs (e.g. a cluster index from an earlier run). ' +
      'Each unique integer value gets its own distinct color instead of a gradient.',
    when: 'When the numeric column contains a small number of discrete codes that represent groups.',
    cost: 'none',
  },

  'explore.palette': {
    title: 'Palette',
    what: 'How the colors are assigned to the categories of a categorical column.',
    intuition:
      '"Follows the map" (the default) picks each group\'s color from its position in the layout: ' +
      'groups that are close on the map get related hues, outlying groups are more saturated, and a ' +
      'repulsion pass ensures every pair of colors is perceptually distinct (OKLab ΔE ≥ 0.08). ' +
      'This is the same approach used by DataMapPlot. ' +
      'For maximum contrast regardless of layout, choose Tableau 20 or CVD-safe.',
    when: 'Switch to Tableau 20 or CVD-safe when you need stable, presentation-ready colors that do not change as the layout evolves.',
    cost: 'none',
    dataMapPlot: 'color_label_sides / color_label_text (DataMapPlot assigns colors from the layout similarly)',
  },

  'explore.colormap': {
    title: 'Colormap',
    what: 'The sequential colormap used to map numeric values to colors.',
    intuition:
      'Available colormaps: viridis (blue–green–yellow, perceptually uniform), cividis (blue–olive, colorblind-safe), ' +
      'magma, plasma, inferno (dark-to-light variants), and a blue–red diverging map. ' +
      'All are linearly interpolated between the range endpoints.',
    when: 'Choose cividis or viridis for publication figures; use blue–red diverging for data with a natural midpoint.',
    cost: 'none',
  },

  'explore.colorRange': {
    title: 'Range',
    what: 'The numeric interval mapped to the full colormap.',
    intuition:
      '"2nd–98th percentile" (the default) clips outliers so the colormap covers the typical data range; ' +
      '"Min–max" maps the full spread from the absolute minimum to the maximum. ' +
      'Outliers look like the extreme color in both cases.',
    when: 'Switch to Min–max when the extreme values carry meaning and should not be clipped.',
    cost: 'none',
  },

  // ---- Explore → Display -------------------------------------------------------

  'explore.pointSize': {
    title: 'Point size',
    what: 'The diameter of each point in pixels.',
    intuition:
      'Smaller points (1–3) work better for large, dense datasets where individual points overlap. ' +
      'Larger points (5–10) make sparse maps and selected subsets easier to see. ' +
      'Point size also sets the hover hit radius.',
    cost: 'none',
  },

  'explore.opacity': {
    title: 'Opacity',
    what: 'The transparency of the points (1 = fully opaque, 0.05 = nearly transparent).',
    intuition:
      'Lower opacity reveals dense overlapping regions because layers of semi-transparent points accumulate visually. ' +
      'This is an alternative to density mode for showing crowded areas. ' +
      'Very low opacity (0.05–0.2) can make clusters look like a heatmap without switching the render mode.',
    when: 'Lower it when the center of clusters is overplotted and you want to see the density.',
    cost: 'none',
  },

  'explore.mode': {
    title: 'Mode',
    what: 'How the points are rendered: as individual points or as an additive density estimate.',
    intuition:
      '"Points" draws each row as a circle. ' +
      '"Density (additive)" accumulates the contribution of nearby points into a smooth image that shows where rows are most concentrated, ' +
      'similar to a 2D histogram. Density mode is useful for very large datasets (millions of points) where individual points are indistinguishable.',
    when: 'Switch to Density when points are too dense to see structure.',
    cost: 'none',
  },

  'explore.background': {
    title: 'Background',
    what: 'The background color of the map.',
    intuition:
      'By default it follows the current editor theme (dark or light). ' +
      'You can override it with any color; click "Theme" to revert. ' +
      'The background color also affects label contrast and the "Follows the map" palette lightness.',
    when: 'Set a custom color for screenshots or presentations.',
    cost: 'none',
  },

  'explore.images': {
    title: 'Points are images',
    what: 'Shows a thumbnail image in the hover tooltip for each row, using pixel columns in the DataFrame.',
    intuition:
      'Atlas detects numeric columns named with a common prefix followed by a number (e.g. px0, px1, … px783 for MNIST 28×28). ' +
      'When this option is enabled, hovering a point shows a small grayscale image reconstructed from those columns. ' +
      'The checkbox is disabled when no pixel columns are detected.',
    when: 'Enable when your DataFrame contains image pixel data (e.g. MNIST, CIFAR, Fashion-MNIST).',
    cost: 'none',
  },

  'explore.imageWidth': {
    title: 'Image width',
    what: 'The width of the image in pixels, used to reshape the flat pixel vector into a 2D image.',
    intuition:
      'Atlas guesses the width automatically as the square root of the pixel count when it is a perfect square (e.g. 784 → 28). ' +
      'If your images are not square, enter the correct width here. ' +
      'The height is computed as ⌈total pixels / width⌉.',
    when: 'Set it when the auto-detected shape looks wrong in the hover thumbnail.',
    cost: 'none',
  },

  'explore.imageInvert': {
    title: 'Invert image colors',
    what: 'Swaps dark and light in image thumbnails (pixel columns and image-URL columns).',
    intuition:
      'Some datasets (e.g. MNIST) encode digits as bright pixels on a black background, ' +
      'which can look muddy on a light map background. ' +
      'Invert swaps the intensity so digits appear dark on white, matching a printed appearance. ' +
      'The Auto option inverts only in dark VS Code themes (dark or high-contrast), ' +
      'so the same atlas looks correct whether the editor is light or dark.',
    when:
      'Use Auto for datasets whose images look better inverted in dark themes ' +
      '(black-on-white images like MNIST). Use On to always invert regardless of theme.',
    cost: 'none',
  },

  // ---- Explore → Display → Show points ------------------------------------

  'explore.showPoints': {
    title: 'Show points',
    what: 'Draws the base scatter points. When off, only the glow, shadows, labels, outlines, and overlay layers are rendered.',
    intuition:
      'Turning off points while keeping glow on reveals the density structure of each cluster without individual point markers cluttering the view. ' +
      'Hidden points are also excluded from hover and lasso selection.',
    when: 'Disable to show only the glow halo for a cleaner cluster overview.',
    cost: 'none',
  },

  // ---- Explore → Display → Glow -----------------------------------------

  'explore.glow': {
    title: 'Glow',
    what: 'Adds a soft colored halo around each cluster, drawn underneath the points. Works in both 2D and 3D.',
    intuition:
      'Two styles are available: Halo (sprites) and Density (blur). ' +
      'Halo draws each point as a Gaussian-falloff billboard with max blending — the halo brightness is uniform regardless of cluster density. ' +
      "Density renders an additive splat texture and applies a separable Gaussian blur, so denser clusters produce a brighter halo — similar to DataMapPlot's add_glow. " +
      'Both styles are rendered on the GPU. Rendered on a secondary canvas positioned behind the deck.gl canvas for the blur style.',
    when: 'Enable to emphasize cluster shapes, especially on dark backgrounds.',
    cost: 'none',
    dataMapPlot: 'add_glow',
  },

  'explore.glowStyle': {
    title: 'Glow style',
    what: 'Selects the glow rendering algorithm.',
    intuition:
      'Halo (sprites) uses max-blended Gaussian billboard sprites. ' +
      'The halo opacity is the same regardless of how many points are in a cluster — density does not affect brightness. ' +
      'Density (blur) renders all glow points additively into a low-resolution buffer, then applies a separable Gaussian blur and tone-maps the result. ' +
      'Dense clusters produce a brighter, broader halo; sparse clusters have a subtle glow. ' +
      'The blur style is a GPU prototype: it uses a secondary WebGL2 canvas and may fall back to no glow on older hardware.',
    when: 'Use Density (blur) when you want cluster density to be visible in the glow (like DataMapPlot). Use Halo (sprites) for a uniform, stylistic effect.',
    cost: 'none',
  },

  'explore.glowStrength': {
    title: 'Glow strength',
    what: 'Overall opacity of the glow layer (0 = invisible, 1 = fully opaque).',
    intuition: 'Lower values produce a subtle ambient halo; higher values create a vivid neon effect.',
    cost: 'none',
  },

  'explore.glowRadius': {
    title: 'Glow radius',
    what: 'Radius of each glow sprite in screen pixels.',
    intuition:
      'A small radius (10–20 px) gives a tight glow close to each point. ' +
      'A large radius (50–100 px) creates a diffuse bloom that covers a wider area. ' +
      'Each point is a billboard circle with this radius; the Gaussian falloff makes the visible halo somewhat smaller.',
    cost: 'none',
  },

  // ---- Explore → Display → Point shadows ------------------------------------

  'explore.pointShadows': {
    title: 'Point shadows',
    what: 'Draws a soft dark shadow disc beneath each point, offset down-right in screen space.',
    intuition:
      'Each point gets a second Gaussian-falloff circle rendered slightly below and to the right of its true center. ' +
      'The result is a subtle lift effect that makes individual points more legible, especially on light backgrounds. ' +
      'Shadows double the point-draw pass, so the per-frame cost is roughly the same as the base point layer. ' +
      'Works in both 2D and 3D, respects category filters, and depth-fades along with the base layer in 3D.',
    when: 'Enable when points are hard to tell apart from the background, particularly on light themes.',
    cost: 'none',
  },

  'explore.pointShadowOpacity': {
    title: 'Shadow opacity',
    what: 'Peak opacity of the shadow disc (0 = invisible, 1 = fully opaque).',
    intuition: 'Values around 0.2–0.4 give a subtle lift; values above 0.6 produce a prominent shadow.',
    cost: 'none',
  },

  'explore.pointShadowSoftness': {
    title: 'Shadow softness',
    what: 'Controls how wide and soft the shadow disc is relative to the point radius.',
    intuition:
      'Low values (0.5–1) produce a tight shadow close to the point. ' +
      'High values (3–5) create a broad, very soft shadow that extends well beyond the point. ' +
      'The default value of 2 gives a natural-looking soft shadow.',
    cost: 'none',
  },

  // ---- Explore → Selection -----------------------------------------------------

  'explore.compareSelection': {
    title: 'Compare with all rows',
    what: 'Computes how the selected rows differ from the full dataset and shows the most striking differences.',
    intuition:
      'For categorical columns it shows over-represented values (the share in the selection vs. the share overall). ' +
      'For numeric columns it shows the columns with the largest mean shift (expressed in standard deviations). ' +
      'Based on a random sample of up to 50,000 rows for large frames.',
    when: 'After drawing a lasso around an interesting region of the map to characterize what makes those rows different.',
    cost: 'none',
  },

  // ---- Explore → Selection: named selections (M2) -------------------------

  'explore.savedSelections': {
    title: 'Saved selections',
    what: 'A list of named selections you have saved. Each entry shows its name, row count, and whether it is stale.',
    intuition:
      'A saved selection stores the exact set of rows you selected at the time of saving. ' +
      'If you re-prepare the data with different settings, saved selections become stale and cannot be applied until you re-prepare with the original settings. ' +
      'Use ✓ to restore a selection, ✏ to rename it, the tag icon to write it as a tag column, and the trash icon to delete it.',
    when: 'To keep track of interesting groups you found by lassoing the map.',
    cost: 'none',
  },

  'explore.compareAvsB': {
    title: 'Compare A with B',
    what: 'Compares two saved selections against each other: how the rows in A differ from the rows in B.',
    intuition:
      'Uses the same statistics as "Compare with all rows" but uses selection B as the reference population instead of all rows. ' +
      'The result shows columns where A and B differ most in their means or category distributions.',
    when: 'To characterize the difference between two specific groups you have already identified and saved.',
    cost: 'none',
  },

  // ---- Explore → Size ----------------------------------------------------

  'explore.symbolBy': {
    title: 'Symbol by',
    what: 'Assign a distinct point shape (circle, square, triangle, …) to each category of a categorical column with ≤ 8 unique values.',
    intuition:
      'Shapes are assigned in order: circle → square → triangle → diamond → cross → star → hexagon → x. ' +
      'Use this together with Color by to encode two categorical dimensions simultaneously. ' +
      'A symbol legend appears in the map legend. The hovered point shows its category in the tooltip.',
    when: 'When you have a small categorical column (e.g. a data-source or split label) and want to tell groups apart even when colors are similar.',
    cost: 'none',
  },

  'explore.sizeBy': {
    title: 'Size by',
    what: "Scale each point's radius by the value of a numeric column.",
    intuition:
      'Uses a square-root scale (like a bubble chart) so area is proportional to the value. ' +
      'Useful for showing magnitude alongside the UMAP layout. ' +
      'Values are clamped to the range of the column; missing values get the smallest radius.',
    when: 'When the magnitude of a column (e.g. a count, a price, a frequency) is as important as the structural grouping.',
    cost: 'none',
    dataMapPlot: 'marker_size_array',
  },

  // ---- Explore → Filter / Histogram --------------------------------------

  'explore.histFilter': {
    title: 'Histogram filter',
    what: 'Shows a histogram of a numeric column and lets you drag a range to show only points in that range.',
    intuition:
      'Each bin shows how many prepared rows fall in that range. ' +
      'Drag the left or right handle to narrow the range, or drag the filled area to slide it. ' +
      'The filter combines with the legend toggles: a point must be both in the range and in a visible legend category to be shown. ' +
      'Click Reset to show all values again.',
    when: 'To focus on a subset of rows by value, for example outliers in a score column or a specific time window.',
    cost: 'none',
    dataMapPlot: 'histogram_*',
  },

  // ---- Explore → Tooltip -----------------------------------------------

  'tooltip.titleColumn': {
    title: 'Title column',
    what: 'The column shown as the card heading when you hover or click a point.',
    intuition:
      'Atlas auto-detects a column named title, name, label, or text on first load and defaults to showing only the title (Fields = None). ' +
      'Set to "(none / auto)" to fall back to "Row N". ' +
      'Only text and categorical columns are listed; use Link column for URLs.',
    cost: 'none',
  },

  'tooltip.fields': {
    title: 'Fields',
    what: 'Which columns appear as key–value rows in the hover card.',
    intuition:
      '"None" hides all fields — useful when the title or image is enough to identify a point. ' +
      '"All columns" shows every column returned by the kernel. ' +
      '"Chosen columns" lets you pick exactly the columns you care about.',
    cost: 'none',
  },

  'tooltip.linkColumn': {
    title: 'Link column',
    what: 'A column containing a URL; the card shows an "Open link" button and Cmd/Ctrl+click opens it directly.',
    intuition:
      'Atlas auto-detects columns named url, link, href, or uri. ' +
      'Only valid http/https/mailto values are treated as links; other values are ignored.',
    cost: 'none',
  },

  'tooltip.imageUrlColumn': {
    title: 'Image URL column',
    what: 'A column containing an image file path or URL; the card fetches and shows the image.',
    intuition:
      'Atlas auto-detects columns named image, img, photo, picture, thumbnail, or thumb. ' +
      'Local file paths are served by the extension without a network request. ' +
      'For http/https URLs, use "Load images" to control whether fetching is allowed.',
    cost: 'none',
  },

  'tooltip.loadImages': {
    title: 'Load images',
    what: 'Whether the extension fetches images from http/https URLs in the image column.',
    intuition:
      '"Ask first" shows a one-time dialog the next time an http/https image is requested. ' +
      '"Always" loads silently without prompting. ' +
      '"Never" blocks remote fetching; local file paths still work.',
    cost: 'none',
  },

  'explore.hiddenPoints': {
    title: 'Filtered points',
    what: 'What happens to points that a filter removes: legend entries you hid, the histogram range, the time window.',
    intuition:
      'Hide removes them completely. Show faded keeps them as faint context, in a color and opacity of your choice, so you still see where the rest of the data is.',
    cost: 'none',
  },

  'explore.hiddenColor': {
    title: 'Faded color',
    what: 'The color of filtered points when they are shown faded.',
    intuition: "Own color keeps each point's color; a single gray or the background color makes them recede.",
    cost: 'none',
  },

  'explore.hiddenOpacity': {
    title: 'Faded opacity',
    what: 'How opaque filtered points are when shown faded, from 0 (invisible) to 1 (as visible as the others).',
    intuition: 'Around 0.1–0.2 keeps them as quiet context.',
    cost: 'none',
  },

  // ---- Grid mode (small multiples) -------------------------------------------------

  'grid.enabled': {
    title: 'Grid mode (small multiples)',
    what: 'Shows the same layout in multiple panels side by side, each colored by a different column.',
    intuition:
      'The camera is shared across all panels, so panning, zooming and rotating in any panel ' +
      'updates all panels together. ' +
      'Hover and lasso work in any panel; the selection is reflected across the whole grid. ' +
      'PNG export includes all panels.',
    when:
      'Use when you want to compare how two or more attributes distribute across the same layout — ' +
      'for example, "how do cluster membership and cell type relate?".',
    cost: 'none',
  },

  'grid.layout': {
    title: 'Grid layout',
    what: 'How many panels to show and how they are arranged.',
    intuition:
      '1 × 2 is two panels side by side; 2 × 2 is four panels in a square; ' +
      '2 × 3 and 3 × 3 give six or nine panels.',
    when: 'Choose based on how many columns you want to compare and how much screen space you have.',
    cost: 'none',
  },

  // ---- Bounding boxes -------------------------------------------

  'labels.outlineStyle': {
    title: 'Outline style',
    what: 'Whether to draw group boundaries as convex hull polygons ("Hull") or as axis-aligned bounding boxes ("Box").',
    intuition:
      'Hull polygons hug the actual shape of the cluster and work only in 2D. ' +
      'Box outlines are axis-aligned rectangles (2D) or wireframe cubes (3D); they extend to the 2nd–98th percentile of each group so outliers do not blow the box up. ' +
      'In 3D, box is the only option because hulls require a flat 2D projection.',
    when: 'Use "Box" to get a quick axis-aligned extent per group, especially in 3D.',
    cost: 'none',
  },

  'explore.show3DDataBox': {
    title: 'Data box',
    what: 'Shows a wireframe bounding box around the entire 3D point cloud as an orientation frame.',
    intuition:
      'The box outlines the extent of your data in all three dimensions, so you can see at a glance how wide the cloud is and which direction is "up". ' +
      'It has no tick labels — UMAP coordinates are dimensionless.',
    cost: 'none',
  },

  'explore.show3DFloorGrid': {
    title: 'Floor grid',
    what: 'Draws a reference grid on three planes: the floor (XY) and the two back walls that face the camera. Cells are cubic — the same spacing on all three axes — and use a "nice" step size (1, 2 or 5 × 10^k) to fit roughly 10 cells along the longest axis.',
    intuition:
      'The 3-plane grid helps you judge depth and position within the bounding box. ' +
      'The back walls switch automatically as you orbit so the visible face is always the one facing you.',
    when: 'Enable when you need depth or position cues while exploring 3D data.',
    cost: 'none',
  },

  'explore.show3DGizmo': {
    title: 'Orientation gizmo',
    what: 'Shows a small X/Y/Z axis indicator overlaid in the bottom-left corner of the plot. Red = X, green = Y, blue = Z.',
    intuition:
      'The gizmo updates live as you orbit. ' +
      'Click an axis end to snap the camera to that standard view (click again to flip to the opposite side). ' +
      'Drag on the gizmo to orbit without touching the main plot. ' +
      'The gizmo also appears in PNG exports when this option is enabled.',
    when: 'Enable when you want a persistent orientation reference or need quick axis-aligned views.',
    cost: 'none',
  },

  // ---- 3D view options ----
  'explore.orthographic3D': {
    title: 'Projection',
    what: 'Sets the 3D camera projection to perspective (depth cues, default) or orthographic (parallel lines).',
    intuition:
      'Perspective makes near objects look bigger and far objects smaller, giving a natural depth impression. ' +
      'Orthographic keeps sizes equal regardless of distance, like a technical drawing — useful for comparing cluster sizes accurately. ' +
      'Press 5 to toggle (like Blender Numpad 5).',
    when: 'Switch to orthographic when you need to compare cluster sizes or positions without perspective distortion.',
    cost: 'none',
  },

  'explore.depthFade': {
    title: 'Depth fade',
    what: 'Fades points that are farther from the camera to emphasise depth (3D only). 0 = off, 1 = full effect.',
    intuition:
      'When the cloud is dense, far points can visually compete with near ones. ' +
      'Depth fade makes near points more opaque and far points more transparent, strengthening the sense of 3D structure. ' +
      'The slider linearly blends between no fade (0) and the maximum fade (1). ' +
      'The effect is applied in the GPU fragment shader — no CPU cost even at 1 M points. ' +
      'The glow halo and point shadows also fade with depth when this is enabled.',
    when: 'Raise above 0 when the 3D structure is hard to read because near and far points look equally bright.',
    cost: 'none',
  },

  // ---- Explore → Selection empty state ----------------------------------------

  'explore.selectionEmpty': {
    title: 'Selection',
    what: 'No rows are currently selected.',
    intuition:
      'Draw a lasso on the map to select rows: click the Lasso tool in the toolbar, then click and drag to draw a shape. ' +
      'Hold Shift while dragging to add rows to an existing selection. ' +
      'Hold Alt while dragging to remove rows from the selection. ' +
      'Press Escape to clear the selection.',
    when: 'Use the selection to compare a subset of rows with the rest, export them to a new DataFrame, or tag them.',
    cost: 'none',
  },

  // ---- Explore → Filter: overlay layer select ---------------------------------

  'explore.filterLayer': {
    title: 'Filter layer',
    what: 'Which data layer the histogram filter applies to.',
    intuition:
      'When overlay layers are loaded, the histogram can filter a column from any of them instead of the base map. ' +
      'The filter still hides or fades points on the base map.',
    when: 'Switch to an overlay layer when you want to filter by one of its columns.',
    cost: 'none',
  },

  // ---- Explore → Time: Animate by ---------------------------------------------

  'time.animateBy': {
    title: 'Animate by',
    what: 'A numeric column used as the time axis for animation.',
    intuition:
      'Atlas shows only the rows whose value falls inside a sliding window on this column. ' +
      'Press Play to advance the window automatically; adjust Window size to widen or narrow the slice. ' +
      'The window position and size are both normalised 0–1 fractions of the column range.',
    when: 'Set this to a time, frame, or step column to animate the map over time.',
    cost: 'none',
  },

  'time.windowPos': {
    title: 'Window position',
    what: 'The leading edge of the animation window, as a fraction of the column range (0 = minimum, 1 = maximum).',
    intuition: 'Drag this to scrub through the data manually without pressing Play.',
    cost: 'none',
  },

  'time.windowSize': {
    title: 'Window size',
    what: 'The width of the animation window as a fraction of the column range.',
    intuition:
      'A larger window includes more rows at once, which can smooth the animation; ' +
      'a smaller window shows fewer rows and makes transitions sharper.',
    cost: 'none',
  },

  'time.animateSpeed': {
    title: 'Speed',
    what: 'How fast the animation window advances, in window-widths per second.',
    intuition: 'At speed 0.1, it takes 10 seconds to traverse the full range with a 100 % window size.',
    cost: 'none',
  },

  'time.animateLoop': {
    title: 'Loop',
    what: 'Whether the animation restarts automatically when the window reaches the end.',
    cost: 'none',
    intuition: 'Enable for a continuous looping playback; disable to have it stop at the end.',
  },

  // ---- Explore → Time: Connect rows by (tracks) --------------------------------

  'time.trackId': {
    title: 'Connect rows by',
    what: 'A categorical or numeric column that groups rows into tracks. Rows with the same value are connected by a line.',
    intuition:
      'Each unique value in this column becomes a separate track. ' +
      'The lines connect rows in the order set by the Order by column. ' +
      'If Order by is not set, rows are connected in their original row order.',
    when: 'Use when each entity has multiple rows over time and you want to see its trajectory on the map.',
    cost: 'none',
  },

  'time.trackTime': {
    title: 'Order by',
    what: 'A numeric column that determines the order of points within each track.',
    intuition:
      'Typically a time, step, or sequence column. ' +
      'Points within each track are sorted by this column before the lines are drawn.',
    cost: 'none',
  },

  'time.trackColorBy': {
    title: 'Track color by',
    what: 'How the track lines are colored: by track ID (each track its own color) or by time (a gradient along the track).',
    intuition:
      'Color by ID assigns a distinct color to each track from a qualitative palette. ' +
      'Color by time colors each segment from dark (early) to bright (late), showing the direction of movement.',
    cost: 'none',
  },

  'time.fadingTail': {
    title: 'Fading tail',
    what: 'Fades earlier segments of each track so the most recent position stands out.',
    intuition:
      'With fading tail on, each track looks like a comet: the leading edge is bright and earlier positions fade to transparent. ' +
      'This makes it easier to see the direction of movement at a glance.',
    cost: 'none',
  },

  // ---- Explore → Compare (vectors) -------------------------------------------

  'time.vectors': {
    title: 'Compare with layout',
    what: 'Shows displacement vectors from a saved layout to the current one.',
    intuition:
      'When you turn this on, Atlas saves the current point positions and draws arrows from each saved position to its new position. ' +
      'This lets you see how much each point moved after changing a parameter (such as UMAP min-dist or n-neighbors). ' +
      'Turn it off and on again to update the saved baseline.',
    when: 'Use to compare how a parameter change shifts the layout.',
    cost: 'none',
  },

  // ---- Search controls -------------------------------------------------------

  'search.step': {
    title: 'Step through results',
    what: 'Navigate through matching points one at a time.',
    intuition:
      'Press ↓ or Enter to fly to the next match; ↑ or Shift+Enter goes to the previous one. ' +
      'The map animates to center each matched point and opens its data card. ' +
      'The counter shows "3 / 41" to indicate your position in the list. ' +
      'The match order follows left-to-right position on the map.',
    when: 'To review individual matches by name, or to compare a specific subset of rows.',
    cost: 'none',
  },

  'search.filterLabels': {
    title: 'Filter labels',
    what: 'Hides map labels for groups that have no matching points.',
    intuition:
      'When checked, only the labels whose group contains at least one search match remain visible. ' +
      'This keeps the map readable when a search narrows the data to a small region. ' +
      'Uncheck or clear the search to restore all labels.',
    when: 'Use when searching within a labeled map to see which groups contain matches.',
    cost: 'none',
  },

  'search.zoomAll': {
    title: 'Zoom to all matches',
    what: 'Fits the view to show all matching points at once.',
    intuition:
      'Clicking this button zooms and pans the map so that every matching point is visible. ' +
      'Use it after searching to get an overview of where the matches are. ' +
      'Press ↓/↑ or Enter/Shift+Enter to step through individual matches.',
    when: 'After searching, to see the spatial distribution of all matches at a glance.',
    cost: 'none',
  },

  // ---- Hover card: Show neighbors -----------------------------------------------

  'rowsPanel.neighborSpace': {
    title: 'Neighbors in: Features / Map',
    what: 'Whether neighbor lists measure distance in the prepared feature space or on the map.',
    intuition:
      '"Features" (the default) finds the nearest rows in the data UMAP lays out: the chosen feature columns, ' +
      'standardized and PCA-reduced as set under Layout › Data, with the layout metric. ' +
      '"Map" finds the rows nearest by position on the map (2D or 3D), so the list matches what looks close on screen. ' +
      'UMAP keeps local structure only roughly, so the two lists can differ: a point that looks close on the map ' +
      'can be far in feature space, and the other way around. ' +
      'Applies to Show neighbors and to the neighborhood the rows panel shows when nothing is selected; ' +
      'the Dist. column shows the distance in the chosen space. Before all rows are placed, "Map" searches the anchors only.',
    when:
      'Use "Map" to see which rows look close in the layout; use "Features" to see which rows are actually similar. ' +
      'Comparing the two shows where the layout distorts the data.',
    cost: 'none',
  },

  'hoverCard.showNeighbors': {
    title: 'Show neighbors',
    what: 'Highlights the k nearest rows to the pinned point in the prepared feature space.',
    intuition:
      'Uses the same metric and feature space as the layout (Euclidean by default, cosine if chosen). ' +
      'The neighbors appear as teal rings on the map, and their rows and distances are listed ' +
      'in the rows panel: the pinned point is row 0, its neighbors rows 1 to k, nearest first. ' +
      'A "Neighbors of …" chip is added to the filter bar; ✕ or Escape clears the highlight.',
    when:
      'Pin a row on the map (click a point) and use Show neighbors to explore what is nearby in feature space — ' +
      'regardless of how close the points appear visually.',
    cost: 'none',
  },
};
