import type { HelpEntry } from '../help';

export const HELP_ANNOTATE: Record<string, HelpEntry> = {
  // ---- Annotate → Labels -------------------------------------------------------

  'labels.labelBy': {
    title: 'Label by',
    what: 'The source of the text labels placed on the map.',
    intuition:
      '"Automatic clusters" finds density peaks in the layout and places a label at each; labels update as the map evolves. ' +
      'Choosing a column writes the most frequent value of that column for each group of points near the same position. ' +
      '"None" removes all labels. Labels that would overlap a neighbour are hidden; zoom in to reveal them.',
    when: 'Use automatic clusters for a first read of the map; use a column when you have a known grouping variable.',
    cost: 'none',
  },

  'labels.placement': {
    title: 'Placement',
    what: 'Where each group gets its label.',
    intuition:
      'Densest spot: one label per group, at the densest part of its points, so it always sits on them. ' +
      'Center (medoid): one label per group, at the point closest to all others (as DataMapPlot does); it can fall between two blobs of a split group. ' +
      'Every region: a group whose points form several separate regions gets a label in each, so the same label can appear more than once.',
    when: 'Use Every region when a category is spread over several places on the map.',
    cost: 'none',
  },

  'labels.maxPerGroup': {
    title: 'Labels per group',
    what: 'The most labels one group gets with Every region placement.',
    intuition: 'Its regions are labeled largest first; set 1 to label only the main region.',
    cost: 'none',
  },

  'labels.minRegionShare': {
    title: 'Smallest region',
    what: 'The share of a group\'s points a further region needs to get its own label.',
    intuition: 'The largest region is always labeled. Raise this to skip small fragments; lower it to label small outposts too.',
    cost: 'none',
  },

  'labels.maxLabels': {
    title: 'Max labels',
    what: 'The most labels on the map, largest groups or regions first. 0 means no limit.',
    intuition: 'Labels that would overlap are hidden anyway (larger ones win); this limit keeps a busy map readable at every zoom level.',
    cost: 'none',
  },

  'labels.detail': {
    title: 'Detail',
    what: 'How finely the layout is split into automatically detected clusters.',
    intuition:
      '1 (Coarsest) gives a small number of large, broad clusters. ' +
      '5 (Finest) finds many smaller clusters, including sub-structures inside larger groups. ' +
      'The default of 2 (Coarse) works well for most maps. ' +
      'Re-clustering runs in a background worker when the layout settles.',
    when: 'Raise it to label sub-clusters; lower it for a high-level overview.',
    cost: 'none',
  },

  'labels.nameBy': {
    title: 'Name clusters by',
    what: 'How automatic clusters are named.',
    intuition:
      '"Number" gives each cluster a plain index (Cluster 1, Cluster 2, …). ' +
      '"Distinguishing columns" uses the kernel to find the features whose means differ most from the full dataset ' +
      '(↑ above average, ↓ below average) — good for profiling what makes each cluster distinct. ' +
      '"Most common value of …" names each cluster after the dominant value of a chosen column in its rows.',
    when: 'Use "Distinguishing columns" for exploratory data analysis; use a known category column to validate structure.',
    cost: 'none',
  },

  'labels.outlines': {
    title: 'Show outlines',
    what: 'Draws a boundary polygon around each automatically detected cluster.',
    intuition:
      'Outlines are drawn from the cluster\'s convex-hull-like boundary in the layout and are shown only once the layout has settled. ' +
      'They make it easier to see where one cluster ends and another begins.',
    when: 'Enable when clusters are dense and labels alone are hard to associate with their region.',
    cost: 'none',
  },

  'labels.minSize': {
    title: 'Smallest label',
    what: 'The font size (in pixels) of the label for the smallest group.',
    intuition:
      'Label sizes scale with group size: the largest group gets the "Largest label" font size, ' +
      'the smallest gets this font size, and all others are interpolated. ' +
      'Minimum is 6 px; maximum is capped at the "Largest label" value.',
    cost: 'none',
  },

  'labels.maxSize': {
    title: 'Largest label',
    what: 'The font size (in pixels) of the label for the largest group.',
    intuition:
      'Large labels dominate the map visually and draw the eye to the biggest clusters. ' +
      'Reducing the maximum size makes the font hierarchy less dramatic; a uniform size is achieved by setting both sliders to the same value.',
    cost: 'none',
  },

  'labels.colorText': {
    title: 'Color labels like the points',
    what: 'Gives each label the same color as the points of its group.',
    intuition:
      'Each label is colored with its group\'s point color, slightly shifted toward the contrast text color so it remains legible. ' +
      'This mirrors what DataMapPlot does with its "deep" label palette. ' +
      'Visible only when the label column and the color column are the same.',
    when: 'Disable for maximum readability in a dense map; enable to match the visual feel of DataMapPlot output.',
    cost: 'none',
    dataMapPlot: 'label_color_map',
  },

  'labels.addToFrame': {
    title: 'Add clusters to DataFrame',
    what: 'Writes each row\'s cluster name into the column atlas_cluster of the DataFrame.',
    intuition:
      'Rows that fall in no cluster (noise between clusters) receive a missing value. ' +
      'After adding, you can color by atlas_cluster, filter in the console, or export to code. ' +
      'The column is overwritten on each call.',
    when: 'After automatic clustering has produced names you are happy with.',
    cost: 'none',
  },

  // ---- Annotate → Label typography (A2) ----------------------------------------

  'labels.fontFamily': {
    title: 'Font',
    what: 'The font family used to draw cluster and column labels on the map.',
    intuition:
      'The bundled fonts (Cinzel, Montserrat, Roboto, etc.) are available offline and load instantly. ' +
      'You can also type any font name installed on your machine; deck.gl uses the browser\'s font stack. ' +
      'Google Fonts downloads are supported when positronAtlas.downloadGoogleFonts is set.',
    when: 'To match a DataMapPlot look (Cinzel for a dramatic title style, Montserrat for a modern sans-serif look).',
    cost: 'none',
  },

  'labels.fontWeight': {
    title: 'Font weight',
    what: 'The base font weight for all labels (100 = thin, 400 = regular, 600 = semibold, 700 = bold, 900 = black).',
    intuition:
      'Variable-weight fonts (Montserrat, Roboto, Inter) render smoothly at any weight. ' +
      'The weight range sliders below can give smaller groups lighter labels and larger groups heavier ones, ' +
      'similar to DataMapPlot\'s min_font_weight / max_font_weight.',
    cost: 'none',
  },

  'labels.minFontWeight': {
    title: 'Min weight (small groups)',
    what: 'Font weight for the label of the smallest group.',
    intuition:
      'When set lower than the max weight, smaller groups get lighter labels (e.g. weight 300), ' +
      'while larger groups get heavier ones — the same visual idea as DataMapPlot\'s min_font_weight. ' +
      'Works best with variable-weight fonts (Montserrat, Roboto, Inter).',
    cost: 'none',
    dataMapPlot: 'min_font_weight',
  },

  'labels.maxFontWeight': {
    title: 'Max weight (large groups)',
    what: 'Font weight for the label of the largest group.',
    intuition:
      'The largest group\'s label gets this weight; smaller groups get weights between min and max weight, ' +
      'proportional to the square root of their point count — the same as DataMapPlot\'s max_font_weight. ' +
      'Works best with variable-weight fonts.',
    cost: 'none',
    dataMapPlot: 'max_font_weight',
  },

  'labels.wrapWidth': {
    title: 'Wrap width',
    what: 'The approximate number of characters before a label is wrapped to the next line.',
    intuition:
      'Long group names (e.g. "North American English Dialects") wrap into two lines when the character count exceeds this value. ' +
      'Set to 0 to disable wrapping entirely. ' +
      'Like DataMapPlot\'s label_wrap_width.',
    cost: 'none',
    dataMapPlot: 'label_wrap_width',
  },

  'labels.lineSpacing': {
    title: 'Line spacing',
    what: 'The line height multiplier for multi-line labels.',
    intuition:
      'Values around 0.95–1.1 give compact labels; values above 1.5 spread lines apart noticeably. ' +
      'Like DataMapPlot\'s line_spacing.',
    cost: 'none',
    dataMapPlot: 'line_spacing',
  },

  'labels.haloWidth': {
    title: 'Halo width',
    what: 'The width of the outline/halo drawn behind each label.',
    intuition:
      'A thin halo (10–15) makes labels readable against colorful or cluttered backgrounds by drawing a soft outline in the background color. ' +
      'Set to 0 to remove the halo entirely. ' +
      'Like DataMapPlot\'s text_outline_width.',
    cost: 'none',
    dataMapPlot: 'text_outline_width',
  },

  'labels.haloColor': {
    title: 'Halo color',
    what: 'The color of the label halo/outline.',
    intuition:
      'By default (Auto) the halo matches the map background, making labels appear to float. ' +
      'Set a custom color to create a colored outline effect. ' +
      'Like DataMapPlot\'s text_outline_color.',
    cost: 'none',
    dataMapPlot: 'text_outline_color',
  },

  'labels.textCase': {
    title: 'Letter case',
    what: 'Whether to transform label text to uppercase.',
    intuition:
      '"As is" keeps the original category or cluster name. ' +
      '"UPPERCASE" is a common choice for display-style atlas maps (like DataMapPlot\'s display galleries).',
    cost: 'none',
  },

  // ---- Annotate → Highlighted labels (A9) -------------------------------------

  'labels.highlightGroups': {
    title: 'Highlighted groups',
    what: 'Groups shown as filled badges: solid cluster-color background with white bold text.',
    intuition:
      'Highlighted labels stand out from the rest of the map labels. ' +
      'Use this to call attention to key regions of the map (like DataMapPlot\'s highlight_labels). ' +
      'Enter each group name exactly as it appears in the label column or cluster names.',
    cost: 'none',
    dataMapPlot: 'highlight_labels',
  },

  // ---- Annotate → Labels around the map (A11) ---------------------------------

  'labels.labelStyle': {
    title: 'Label style',
    what: 'Controls where group labels are placed: on top of the points or around the edge of the cloud.',
    intuition:
      '"Over the points" places labels directly on the density center of each group, like DataMapPlot\'s default. ' +
      '"Around the map" places labels outside the point cloud in radial order and connects each label to its group anchor with a leader line, like DataMapPlot\'s static output.',
    cost: 'none',
    dataMapPlot: 'add_labels',
  },

  'labels.leaderStyle': {
    title: 'Leader line style',
    what: 'Visual style of the lines connecting each around-the-map label to its group anchor.',
    intuition:
      '"Straight" draws a simple line. ' +
      '"Curved" adds a slight quadratic bezier arc (like DataMapPlot\'s arc3 style). ' +
      '"Wedge" draws a filled isoceles triangle that widens at the anchor end (like DataMapPlot\'s wedge arrowprops).',
    cost: 'none',
    dataMapPlot: 'arrowprops',
  },

  'labels.leaderColor': {
    title: 'Leader color',
    what: 'Color of the leader lines in around-the-map mode.',
    intuition:
      '"Like the cluster" colors each leader line in the same hue as the cluster it points to, making it easy to match label to region. ' +
      '"Gray" uses a neutral gray for all leaders, which looks cleaner on dark backgrounds.',
    cost: 'none',
  },

  'labels.leaderWidth': {
    title: 'Leader width',
    what: 'Stroke width (CSS pixels) of the leader lines in around-the-map mode.',
    intuition:
      'Thinner lines (1–2 px) look cleaner. Thicker lines (3–5 px) are more legible on complex backgrounds.',
    cost: 'none',
  },

  // ---- Annotate → Label positions (A3/B5) ----------------------------------------

  'labels.resetPositions': {
    title: 'Reset all label positions',
    what: 'Moves all dragged labels back to their automatically computed positions.',
    intuition:
      'Each label is returned to the position chosen by the density-weighted placement algorithm. ' +
      'Individual labels can also be reset by right-clicking them on the map.',
    cost: 'none',
  },

  // ---- Annotate → B5 scale text with zoom ----------------------------------------

  'labels.scaleTextWithZoom': {
    title: 'Scale text with zoom',
    what: 'When on, label text grows and shrinks as you zoom in and out.',
    intuition:
      'Off (default): labels stay the same pixel size at every zoom, like street labels on an online map — readable at all scales. ' +
      'On: labels scale proportionally with the map — useful for figure export where you want text to have a fixed relationship to the data.',
    when: 'Turn on when exporting a figure to a specific scale; leave off for interactive exploration.',
    cost: 'none',
  },

  // ---- Annotate → B5 freeze around-label layout ----------------------------------

  'labels.freezeLayout': {
    title: 'Freeze layout',
    what: 'Locks the around-the-map label ring into map coordinates so it stays in place when panning.',
    intuition:
      'Normally, around-the-map labels are recomputed every frame to stay at the edge of the cloud. ' +
      'Freezing converts the current ring positions to map coordinates, so the labels behave like dragged labels: ' +
      'they pan and zoom with the data, and each label stays near its own group even after panning.',
    when: 'Before exporting a figure where you want the labels to hold their position.',
    cost: 'none',
  },

  'labels.thawLayout': {
    title: 'Unfreeze layout',
    what: 'Returns to automatically recomputed around-the-map label positions.',
    intuition: 'The frozen positions are cleared and the ring algorithm resumes placing labels at the cloud edge.',
    cost: 'none',
  },

  // ---- Annotate → Multi-level labels (A8) -------------------------------------

  'labels.multiLevel': {
    title: 'Show two levels of detail',
    what: 'Adds a second, finer layer of cluster labels that appear when you zoom in.',
    intuition:
      'Coarse labels (fewer, larger clusters) are always visible; fine labels appear as you zoom in and there is room for them. ' +
      'The fine labels have lower collision priority than the coarse ones (like DataMapPlot\'s hierarchical_collision_priority), ' +
      'so they never push out the coarse labels.',
    cost: 'none',
    dataMapPlot: 'hierarchical_collision_priority',
  },

  'labels.fineColumn': {
    title: 'Fine labels by',
    what: 'A second, finer column whose values are drawn as an additional layer of smaller labels.',
    intuition:
      'For example, if the coarse column is "region" and the fine column is "city", ' +
      'region labels are always visible and city labels appear when zoomed in. ' +
      'Fine labels have lower collision priority and are smaller than coarse labels.',
    cost: 'none',
  },

  // ---- Annotate → Tags ---------------------------------------------------------

  'tags.tag': {
    title: 'Tag',
    what: 'The text written into the tag column for all currently selected rows.',
    intuition:
      'You can apply multiple tags over time by selecting different regions and entering a different text each time. ' +
      'Rows that are not in the current selection keep whatever value they had in the column before.',
    when: 'After drawing a lasso around a region of interest.',
    cost: 'none',
  },

  'tags.column': {
    title: 'Column',
    what: 'The DataFrame column that receives the tag values.',
    intuition:
      'The column is created as a string column if it does not exist; existing values in unselected rows are preserved. ' +
      'You can then color or label the map by this column to see your annotations.',
    when: 'Use a descriptive column name (e.g. "region" or "review") that you will remember when inspecting the DataFrame.',
    cost: 'none',
  },

  'tags.apply': {
    title: 'Tag selected rows',
    what: 'Writes the tag text into the tag column for the selected rows.',
    intuition:
      'The button is enabled only when rows are selected and both the tag and column fields are non-empty. ' +
      'After tagging, switch to the Explore tab and color by the tag column to see your annotations on the map.',
    cost: 'none',
  },

  // ---- Annotate → Title (A1) ---------------------------------------------------

  'titleOverlay.title': {
    title: 'Map title',
    what: 'A short title shown in the top-left of the map.',
    intuition:
      'The title appears as an HTML overlay over the map, so it stays crisp at any zoom level. ' +
      'It is included in PNG exports and in the DataMapPlot code snippet (title= parameter).',
    when: 'For presentations, reports, or when exporting the map.',
    cost: 'none',
    dataMapPlot: 'title=',
  },

  'titleOverlay.subtitle': {
    title: 'Subtitle',
    what: 'An optional subtitle shown below the title.',
    intuition:
      'The subtitle is smaller than the title and slightly more transparent. ' +
      'It is included in PNG exports and as the sub_title= parameter in DataMapPlot code.',
    when: 'To add a brief description, date, or data source below the title.',
    cost: 'none',
    dataMapPlot: 'sub_title=',
  },

  'titleOverlay.fontFamily': {
    title: 'Title font',
    what: 'Font family for the title and subtitle text.',
    intuition:
      'Pick a bundled font (e.g. Cinzel, Montserrat) or type any font name. ' +
      'Leave empty to use the editor font. The font is loaded before export.',
    when: 'To match the map style to a presentation or report theme.',
    cost: 'none',
  },

  'titleOverlay.fontSize': {
    title: 'Title size',
    what: 'Font size of the title in CSS pixels.',
    intuition: 'The subtitle is automatically scaled to 60% of the title size.',
    cost: 'none',
  },

  'titleOverlay.color': {
    title: 'Title color',
    what: 'Text color for the title and subtitle.',
    intuition:
      'Pick a color that contrasts with the map background. ' +
      'The title has a subtle text shadow to stay readable over dense clusters.',
    cost: 'none',
  },

  'titleOverlay.logo': {
    title: 'Logo image',
    what: 'An optional image shown above the title.',
    intuition:
      'Pick any image file from your computer. It is stored in the panel state as a data URL ' +
      'so it survives reloads. Keep it small (a few KB) to avoid bloating the state.',
    when: 'To brand the map with a company or project logo.',
    cost: 'none',
  },

  'titleOverlay.logoWidth': {
    title: 'Logo width',
    what: 'Width of the logo image in CSS pixels.',
    intuition: 'The image height is scaled proportionally. Default is 48 px.',
    cost: 'none',
  },

  // ---- Annotate → Annotations (A4) -------------------------------------------

  'pointAnnotations.list': {
    title: 'Annotations list',
    what: 'All point annotations you have added to the map.',
    intuition:
      'Each annotation is linked to a DataFrame row. Click the location icon to zoom to it, ' +
      'or the trash icon to delete it. Export saves all annotations as a JSON file you can re-import later.',
    cost: 'none',
  },

  // ---- Brush (item 7, B4) -------------------------------------------------------
  'brush.size': {
    title: 'Brush size',
    what: 'Radius of the brush tool in screen pixels.',
    intuition:
      'Drag the slider or press [ (decrease) / ] (increase) while the brush tool is active. ' +
      'A smaller brush gives more precise control; a larger brush is faster for tagging dense clusters. ' +
      'Range: 5–100 pixels.',
    cost: 'none',
  },

  'brush.class': {
    title: 'Brush class',
    what: 'The class name that will be assigned to points you paint.',
    intuition:
      'Each class gets a color from the brush palette. Add up to 8 classes. ' +
      'Hold Alt while dragging to erase (remove the pending tag).',
    cost: 'none',
  },

  'brush.fill': {
    title: 'Fill cluster / category',
    what: 'Click a point to tag all points in the same cluster or category.',
    intuition:
      'If a cluster exists, all points in the same cluster as the clicked point are tagged. ' +
      'Otherwise, all points with the same color-column category are tagged. ' +
      'This is useful when you want to quickly assign a whole cluster to a class.',
    cost: 'none',
  },

  'brush.write': {
    title: 'Write to DataFrame',
    what: 'Write the pending brush tags to a column in the DataFrame.',
    intuition:
      'Opens a confirmation dialog. The column name you choose is created (or updated) with ' +
      'one class name per tagged row. Rows you did not paint keep their existing value ' +
      '(keepOthers=true). The pending overlay disappears once written.',
    cost: 'none',
  },

  // ---- Shapes (item 8, B4) -------------------------------------------------------
  'shapes.type': {
    title: 'Shape type',
    what: 'The type of shape to draw: rectangle, ellipse, polygon, freehand (closed), line, arrow, or text.',
    intuition:
      'Rectangle and ellipse are drawn by dragging a bounding box. ' +
      'Polygon and line are built by clicking to place each vertex; double-click to finish. ' +
      'Freehand follows the cursor like a lasso and closes automatically. ' +
      'Arrow is a line with an arrowhead at the end.',
    cost: 'none',
  },

  'shapes.style': {
    title: 'Shape style',
    what: 'Visual appearance of the selected shape: stroke color, fill color, width, opacity and dash.',
    intuition:
      'Changes apply immediately to the selected shape. Stroke color controls the outline; ' +
      'fill color controls the interior (set alpha to 0 for a transparent fill). ' +
      'Text shapes use the stroke color for the text.',
    cost: 'none',
  },

  'shapes.tag': {
    title: 'Tag points inside shape',
    what: 'Assign the current brush class to all points inside a closed shape.',
    intuition:
      'Only closed shapes (rectangle, ellipse, polygon, freehand) can be used for tagging. ' +
      'Uses the same even-odd rule as the lasso selection. Opens the same write dialog as the brush.',
    cost: 'none',
  },
};
