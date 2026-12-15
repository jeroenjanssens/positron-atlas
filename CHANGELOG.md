# Changelog

All notable changes to Positron Atlas are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0] - Unreleased

### Added

#### Documentation

- **Documentation website** at [positron-atlas.jeroenjanssens.com](https://positron-atlas.jeroenjanssens.com):
  get started in five minutes (Python or R), task guides, concepts, and a complete reference of every
  setting, panel control, tool, shortcut, command and Python API call, with an A–Z index. The
  reference is generated from the code, so it can't fall behind. The README is now a short overview.
- **"Read more in the documentation"** in every ⓘ help popover, linking to that control's entry.

#### Map layout and navigation

- **Tabs reordered** to Explore · Annotate · Export · Layout; new tabs open on **Explore**.
  The former Map tab is now **Layout** (holds Data, UMAP parameters and Result).
- **Quick panel** on the top left of the map: Color by, categorical palette and Label by,
  synchronized with the sidebar. Collapses to an icon. **More settings…** opens Explore → Color
  and reveals the sidebar if hidden.
- **Resizable sidebar**: drag the splitter (240–560 px); double-click to reset; arrow keys while
  the splitter is focused; width persisted per tab.
- **Split toolbar**: tool buttons on the left, view actions (fit, grid, full screen, controls) on
  the right. An overflow menu (⋯) appears below about 700 px of map width.
- **Progress chip** at the top center of the map while UMAP or placement runs: shows stage and
  progress, with Pause and Stop. Disappears when the run completes.

#### Selection and rows

- **Rows panel** docked below the map: shows selected rows paged 100 at a time, with sortable
  column headers (kernel-side sort, stable, nulls last). Hover a row to highlight its point;
  click to fly to it and pin its hover card. When nothing is selected the panel shows the nearest
  rows to the hovered point. Available in 2D only.
- **Lasso modes**: a segmented control (Replace / Add / Remove / Intersect) in the toolbar while
  the lasso is active; mode remembered per tab. Shift and Alt still work as temporary overrides.
- **Named selections**: save the current selection under a name; list, apply, rename and delete
  saved selections. Selections are persisted in the tab state and shown as stale after a new
  prepare. **Compare A with B** runs the comparison statistics between two saved selections
  (Python and R, using a new `baseline_path` argument on `compare_selection`).
- **Write saved selection as tag**: writes a named selection to a string column through the
  Export → To the DataFrame flow.
- **Selection badge** on the toolbar: "N selected · Clear" appears while a selection is active.

#### Neighbors

- **Neighbors on the map or in feature space.** A **Features** / **Map** toggle in the rows panel
  header chooses how neighbor lists measure distance: in the prepared feature space (the default,
  computed in the kernel) or by position on the map (computed in the panel). Show neighbors, its
  rings and the hover neighborhood follow the choice, which is saved with the map.
- **Show neighbors** on the pinned hover card: highlights the k nearest rows in feature space
  on the map, lists them in the rows panel with distances, and adds a **Neighbors of row N ✕**
  filter chip. The highlight survives unpinning; ✕, Clear or Esc removes it.
- **`neighbors(job, row, k)`** kernel helper (Python and R): returns exact k nearest kept rows in
  the prepared feature space using the same metric as `project()`. Python uses chunked numpy
  brute force; R uses blocked tcrossprod. Warm queries take about 2–3 ms on 70k × 50 features.
- **`sort_rows(job, indices_path, column, descending)`** kernel helper (Python and R): sorts
  kept-row indices by any column; nulls last, stable; result written as uint32 LE file.

#### Filters and legend

- **Filter chips** under the toolbar: one chip per active filter (hidden legend categories,
  histogram range, search highlight, selection, neighbors). Click a chip to open its control;
  ✕ removes the filter.
- **Legend counts**: row count shown for each category; share shown on hover.
- **Legend gestures**: double-click (or Alt-click) to solo a category; Shift-click to toggle one
  entry without affecting others; ⊕ button on hover to zoom to that group's bounds.
- **Legend filter box** above the entries when there are more than 15 categories.
- **Search stepping**: ↓ / ↑ (or Enter / Shift+Enter) fly to the next or previous match with an
  animated zoom; counter shows "n / total" while stepping. A zoom button fits all matches.
- **Filter labels** checkbox in the search box hides map labels that don't match the query.

#### Settings search

- **Settings search** (Ctrl/Cmd+F while the sidebar is focused): type to filter every tab to
  matching controls; matching sections open; empty sections hide. A summary line shows match
  counts per tab, linked to jump there. Esc clears. The placeholder shows ⌘F on macOS and
  Ctrl+F on other platforms.

#### Writes and export

- **Export → To the DataFrame** lists every write in one place: coordinates, cluster names, tags,
  brush classes, shape tags and saved selections. Each entry shows its column name and a
  **Write to DataFrame…** button. The host confirmation dialog is unchanged.
- Tags, Brush, Shapes and Labels keep their own **Write to DataFrame…** buttons and add a link
  "All writes: Export → To the DataFrame".

#### Errors and empty states

- **Empty state panel** for frames with no numeric columns: gives the reason and three actions —
  Open another DataFrame…, Use coordinate columns, and Learn more. The Data and UMAP sections
  are disabled while it shows.
- **Error kinds** (`noNumeric`, `waitingForVariable`, `sessionRestarted`, `dataReleased`,
  `other`): non-fatal non-other errors show the same EmptyState panel instead of the banner.
- **"Up to date" status text** on the UMAP prepare button: shows a muted "✓ Up to date" when
  nothing has changed, and the primary Reapply button only when something did.

#### Annotate improvements

- Time features mounted: **Explore → Time** section with Animate by and Connect rows by.
  **Compare with layout** in Explore → Layers draws vectors from saved positions to current ones.
- Shapes Draw select writes the correct draw type; selecting a shape on the map opens its style
  controls.
- Label section reorganized: show only Label by when labels are off; Appearance, Highlights and
  Positions as collapsed disclosures when labels are on.
- Brush and Shapes sections start collapsed with a **Use the … tool** button in their header.

#### Colors

- **Stable "Follows the map" colors**: assigned once when the layout settles; cross-fade over
  300 ms (instant when prefers-reduced-motion is set). Later runs keep the settled colors and
  reassign only after a large layout change.
- **Distinct categorical colors**: the layout palette guarantees minimum OKLab ΔE ≥ 0.08 at
  the hex level for all group counts from 2 to 20, using four-phase OKLCH repulsion and
  lightness-band assignment.

#### Keys

- Single-key tool shortcuts: **V** pan, **L** lasso, **A** annotate, **B** brush, **S** shapes,
  **D** toggle 2D/3D, **Shift+F** full screen. All contributed as VS Code keybindings.
- **Esc** clears the selection first, then the active filters (one press each).
- **Undo** extended to cover legend toggles, histogram ranges and search highlights; slider and
  brush drags debounced into one step; maximum 100 steps.
- **Atlas: Navigation preset…** command in the Command Palette switches the mouse mapping.
- Cheat sheet and toolbar tooltips show the new keys.

#### Opening and data

- Open a pandas, polars, pyarrow or narwhals (DuckDB, lazy frame, …) DataFrame from the Data
  Explorer toolbar button (**Open in Atlas**) or the **Atlas: Open DataFrame…** command.
- **Atlas: Open example…** downloads and opens a sample dataset (MNIST, Fashion MNIST, or Forest
  Cover Type) without leaving Positron.
- Example notebooks in `examples/`, grouped by domain: basics, text, pharma (clinical trials,
  the CDISC pilot study in SDTM (Python) and ADaM (R, pharmaverseadam), eICU, NHANES labs, GDSC,
  PRISM, TCGA breast cancer, FAERS, ChEMBL, UniProt), finance (Taiwanese and Polish bankruptcy,
  FDIC bank financials, Porto Seguro, credit card fraud, FRED-MD) and integrations.
- Row sampling (0.1–100 %), standardization (z-score), optional PCA and a
  missing-value policy are configurable per tab.

#### Layout

- **Live UMAP** in the browser using the Rust/WASM port from
  [apple/embedding-atlas](https://github.com/apple/embedding-atlas) (WebGPU when available, CPU
  fallback); the layout animates while it converges.
- Live parameter sliders: `min_dist`, `spread`, repulsion strength, negative sample rate and
  learning rate. `n_neighbors`, metric, epochs and seed rebuild the neighbor graph.
- Pause, +1 / +10 epochs, resume, done, and "Restart paused" to step through optimization.
- **Anchor + projection** for large data: UMAP runs on up to 100,000 anchor rows; remaining rows
  are placed in the kernel at the weighted average of their 10 nearest anchors. A bundled Rust
  core does this 8–13× faster than numpy (10⁷ rows in ~15 s on 4 cores).
- **Refine placement** (Map → Result, on by default): after placing rows by their nearest anchors, runs 30 epochs
  of UMAP's optimizer on the placed rows with the anchors fixed, as umap-learn's `transform`
  does. Rows whose nearest anchors lie in two clusters no longer end up as dust in the gap
  between them (MNIST with 12,700 anchors: stray rows 8.0 % → 5.4 %).
- **Exact mode**: run full UMAP in the kernel with `polars-umap` (Rust, 3.5–20× faster) or
  `umap-learn` when installed.
- **UMAP in the kernel when there is no WebGPU** (`positronAtlas.cpuEngine`, default `kernel`):
  when UMAP would run on one CPU thread in the panel (no WebGPU, or `useWebGpu` off) and the
  kernel has `polars-umap` (Python) or `uwot` (R), Atlas lays out the anchors in the kernel on
  all cores, as a background job with progress and Cancel, using the full `maxAnchors` limit
  (up to 100,000). There is no live animation in this mode. `auto` asks once per window session
  instead; `browser` keeps the in-panel CPU UMAP.
- **Layout from precomputed columns**: switch to "From columns" to use existing UMAP, t-SNE or
  PCA coordinates without rerunning UMAP.
- Fast re-placement: after a live UMAP change, rows are re-placed from cached nearest anchors
  (27–110× faster than the first placement).
- 2D rotation: right-drag, `[`/`]` in 15° steps, `N` back to north-up. Labels stay upright.

#### Colors and legend

- Color by any column: continuous colormaps (viridis, cividis, magma, …) for numeric and
  datetime columns; categorical colors for text, boolean and low-cardinality integer columns.
- Categorical palette that follows the map layout (default): groups that are close together get
  related hues, outlying groups more chroma. Computed in OKLCH when the layout settles.
- Tableau 20 palette and a color-vision-safer palette (Bang Wong 2011 / IBM Design) are also
  available.
- Legend shows categories with toggle visibility (hide/show), "other" and "missing" can be
  hidden; filtered points can be shown faded in a custom color and opacity.
- Alt-click a legend entry to show only that group.

#### Navigation and selection

- Pan, zoom and lasso tool on the map toolbar; fit to view (`R` or `F`).
- Lasso selection with Shift (add) and Alt (remove) modifiers; unselected points fade.
- Four navigation presets: Data map, Molecular, 3D/CAD, Design. All settings available in
  `positronAtlas.navigation.*`.
- Select all visible points, clear and invert selection.
- **New DataFrame from selection** puts selected rows into a new variable
  (`<name>_selection`) and opens it in the Data Explorer.
- **Compare with all rows**: over-represented values and largest standardized mean differences,
  computed in the kernel.

#### Hover and tooltips

- Instant hover tooltip with a title column (auto-detected), row fields loaded in the background
  (prefetched for nearby points, cached with LRU).
- Click a point to pin its tooltip card; links in a URL column open from the card or directly
  with Cmd/Ctrl-click. **Show in Data Explorer** on the card creates `<name>_row` with that row
  and opens it in the Data Explorer.
- **Points are images**: tooltip shows rows of pixel columns (e.g. `px0`…`px783`) as a picture;
  width is auto-detected (square) or configurable, colors can be inverted.
- Image URLs and local file paths in a designated column: extension downloads and shows the image
  after a one-time consent prompt.

#### Labels and annotations

- Label the map by a categorical, boolean or integer column, or by **automatic density
  clusters** (embedding-atlas clustering, 5 detail levels, optional outlines).
- Label placement: densest spot of each group (default), center (medoid, as DataMapPlot does),
  or once per separate region.
- Two levels of detail: a main set at normal zoom and a finer set that appears as you zoom in.
- Cluster naming: by number, by the most distinguishing columns ("↑ income ↓ age", kernel
  `describe_groups`), or by the most common value of a column.
- Labels around the map with straight, curved or wedge leader lines.
- Draggable labels that remember their position; highlighted labels in filled badges.
- Label style controls: font, weight and weight range, wrap width, halo, letter case; label
  sizes by group size with a configurable maximum.
- **Title, subtitle and logo** overlay (shown in PNG and HTML exports). The logo row uses a
  shared file-upload control: a button, the file name, and a Clear action.
- **Point annotations**: click a point to add a callout with its title or image, then drag it.

#### Shapes, brush and undo

- **Brush tool**: paint class tags onto points (Alt erases, `[`/`]` change size, cluster fill);
  write the tags to a new string column in the DataFrame.
- **Shapes**: draw rectangles, ellipses, polygons, freehand outlines, lines, arrows and text
  (map coordinates); select, move, copy/paste, delete, vertex editing, front/back order; tag
  points inside a closed shape; JSON export and import.
- **Undo/redo**: Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z undoes label moves, annotations, title changes,
  legend toggles, selections, brush strokes and shape edits.

#### Filters

- **Histogram filter**: drag a range on a numeric or date column histogram to show only points
  in that range; the filter combines with legend toggles on the GPU, at up to 10⁷ points.
- **Time animation**: Explore → Animate by a date or numeric column; a window slider with
  play/pause, speed and loop steps through time. Space plays and pauses.
- **Export → Video**: records a WebM of the time animation or a 3D turntable (frames per
  second, duration) and saves it via a file dialog.
- **Search**: type in the search box to highlight matching rows in the title column; Enter zooms
  to them.
- **Size by**: size points by a numeric column value.

#### Layers and overlays

- Everything on the map is a **layer** (Explore → Layers) with show/hide, opacity and blending.
- **Add DataFrame…**: place another frame's rows on the existing map (same feature columns)
  without rerunning UMAP; its own color, symbol, hover cards and legend.
- **Marker symbols**: circle, square, triangle, diamond, cross, star, … by a categorical column
  (Explore → Symbol by).
- **Bounding boxes** (outline style Box): a box around each group/cluster and a live selection
  box.
- **Tracks**: connect rows by an ID column, ordered by a time column; lines per ID, colored by
  ID or by time, with optional fading tail; 2D and 3D.
- **Vectors**: draw a line from each row's position in a saved layout to its current position.

#### 3D

- Switch to 3D (orbit, reset, auto-rotate, top/front/side views), perspective or orthographic
  (`5`), **depth-fade strength** slider (0 = off → 1 = strong; migrates from previous boolean),
  automatic cluster boxes, data box with floor grid and axis gizmo.
- Labels, point annotations, legend and filters all work in 3D.
- 2D and 3D grid mode (small multiples, `Cmd/Ctrl+G`): 2×2 panels each with its own color
  column; linked cameras.

#### Export

- **PNG**: the map as shown — labels, outlines, annotations, title and glow included.
- **Self-contained HTML**: interactive viewer with data embedded (works offline; ~2.7 MB for
  MNIST with images). Works in 2D and 3D.
- **DataMapPlot**: export via `datamapplot.create_interactive_plot()` when `datamapplot` is
  installed.
- **Write coordinates back** to the DataFrame (`umap_x`, `umap_y`).
- **Copy as Python**: umap-learn or polars-umap code for pandas or polars.
- **Copy as DataMapPlot code**: Python that draws the same map with DataMapPlot.
- **Tag selected rows** (`atlas_tag`) or **write cluster names** (`atlas_cluster`) to the
  DataFrame; new column is immediately available for colors and labels.

#### Python API

- `positron_atlas` module injected by the extension: `atlas.open(df)`, `color_by`, `label_by`,
  `dims`, `annotate`, `selected_rows`, `selection`, `on_select`, `save_png`, `save_html`,
  `close`. Non-blocking; `save_png` waits for the map to finish drawing.

#### Accessibility, help and navigation

- Controls cheat sheet (`?` or the keyboard button): all mouse and keyboard shortcuts for the
  active preset, with a live preset switcher.
- Help popover (`ⓘ`) next to every setting: what it does, intuition, and what a change triggers.
- Soft **glow** around clusters (Explore → Glow). Two styles available via a toggle:
  - **Sprites** (default for single plots): GPU Gaussian-sprite layer with max blending;
    halo brightness is density-invariant.
  - **Blur** (new): 4-pass WebGL2 pipeline (splat → Gaussian H → Gaussian V → tone-map) on a
    secondary canvas behind the deck.gl canvas. Additive accumulation makes dense clusters
    glow proportionally brighter than sparse ones. Works in 2D and 3D and is composited into
    PNG, video and HTML exports.
- **Point shadows**: soft drop-shadow disc per point, offset down-right in screen space.
  Opacity and softness are configurable. Works in 2D and 3D; included in PNG exports.
- **Points or additive density** mode, background color picker.
- Full screen toggle.

#### R

- **R session support:** Atlas works with `data.frame`, `tibble`, and `data.table` in Positron R sessions. All core features are available: UMAP projection, color/label/filter/overlay/tracks, selection → Data Explorer, PNG/HTML export.
- **Background compute with mirai:** when `mirai` (≥ 2.0) is installed, prepare and placement run in a background worker so the R console stays responsive.
- **Overlay layers:** a second R data frame can be added as an overlay layer with the same feature columns as the base frame.
- **R examples:** two built-in examples — Synthetic clusters (50k × 20, pure base R) and Forest Cover Type (581k × 10, ~11 MB download) — available from **Atlas: Open example…** when an R session is foreground.
- **Language-aware UI:** the Export tab, Python-code snippets, and DataMapPlot export are hidden when an R session is active; the picker prompt uses R type names (`data.frame / tibble / data.table`).
- **No-session notification** now offers both "Start Python Console" and "Start R Console".

#### Reliability and polish

- **Friendly session errors:** Atlas shows a human-readable error panel when it cannot connect to a session (no session running, unsupported variable type, comm failure) with a **Reload** button.
- **Data-released recovery:** when the kernel evicts a panel's job (e.g. after clearing the workspace), Atlas shows a "data released — Reload" notice and lets you rebuild the map without losing the layout settings.
- **Icon:** Positron Atlas now has a 256×256 icon shown in the Extensions view and the Activity Bar.
- **Faster label placement on large maps:** label positions are cached by array identity and reused on re-renders triggered only by settings changes (histogram drags, time animation). The full placement algorithm runs only when the layout or data changes.

#### Privacy

- **Image consent for files outside the workspace:** an image column pointing to local file paths outside the current workspace now triggers the same one-time consent dialog as external URLs, preventing accidental access to files outside the project.
- **"Load images" toggle takes effect immediately:** the display-settings toggle that enables or disables image loading now applies on the next hover without requiring a page reload.

### Changed

- **Neighbor lists start with the point itself as row 0.** In the rows panel, both
  **Show neighbors** and the hover neighborhood (shown when nothing is selected) list the point
  first, highlighted, as row 0; its neighbors follow as rows 1 to k, nearest first.
- **Anchor UMAP in the kernel runs as a background job with progress and Cancel**: the
  `anchor_umap` kernel helper (Python and R) now starts a background thread and returns
  `{ok, jobId}` immediately, matching the existing `exact_umap` protocol. Progress is polled
  and a Cancel button appears in the progress chip. Previously it blocked the kernel session
  until completion.

- **Map toolbar tooltips look like Positron's:** theme colors, the button's name with its keyboard
  shortcut (your own keybindings first) and a short description. They appear after a short hover,
  at once while moving along the toolbar, on keyboard focus, and on disabled buttons.

- **Better maps of wide data by default:** PCA (50 components) is on by default when more than 100
  feature columns are selected (`positronAtlas.pcaAutoColumns`), and **Standardize columns** is
  now **Auto**: it z-scores the columns unless they already share one scale (image pixels,
  expression matrices, embeddings). Z-scoring pixels blew up near-empty border pixels and, with
  only ~12,700 anchors at 785 dimensions, left MNIST with 17 % stray rows; the defaults now give
  2.6 %, the same as umap-learn on raw pixels. Mixed-unit tables are still standardized.

- **Data box and cluster outlines are off by default:** turn them on in Explore → Display
  (**Data box**, in 3D) and Annotate → Labels (**Show outlines**).

- **Navigation commands hidden from Command Palette:** navigation commands (pan, zoom, rotate, etc.) are no longer listed in the Command Palette; they remain available as keyboard shortcuts and in the controls cheat sheet (`?`). Only **Atlas: Open DataFrame…**, **Atlas: Open example…**, and **Atlas: Show Controls** are listed.

- **Faster first search**: search texts are now prefetched during idle time after the map is
  ready, eliminating a kernel round trip (~200 ms, ~24 s in the harness under load) on the first
  query. Persistent `Float32Array` filter buffers and an identity cache cut per-frame allocations
  while a search is active.

- **Faster Compare A with B** on wide frames: ~2.6× faster with polars at 785 columns (MNIST),
  using a single vectorized query plan instead of a per-column Python loop. Constant columns are
  now skipped in both Python and R.

- **Less memory in color cross-fades**: blend buffers are reused across animation frames (~72 MB
  of GC churn saved per cross-fade at 1 M rows).

- **Rows panel collapses in 3D**: the rows panel reduces to its header strip in 3D mode, freeing
  the full canvas height. The panel is available in 2D only.

### Fixed

- **Reloading a map no longer reports its data as released.** A request still running from
  before the reload could fail on the old, cleaned-up job and show "data was released" on the
  reopened map. Errors about a job the map no longer uses are now ignored.
- **A kernel restart says so.** After the session restarted, an open map said its data was
  "released"; it now says the session restarted.
- **Number fields show decimals with a point on every system,** matching the rest of the UI.
  On a Mac with a comma-decimal region, Min distance showed "0,1" next to "1,000 rows".
- **Kernel errors show their message.** When the kernel helper failed to load (for example
  R without jsonlite), Atlas showed "[object Object]" instead of the reason.
- **Pause and Stop work while the neighbor graph is being built.** Pressing them before the
  first epoch used to do nothing; the run now pauses or stops as soon as the graph is ready.
- **R: rows are placed next to their nearest anchors again.** The R helper's nearest-anchor
  search had a sign error (it ranked anchors by ‖q + a‖ instead of ‖q − a‖), so every row placed
  from anchors, and every overlay row, landed next to the wrong anchors.

- **Restored tabs find their data again:** after Positron restarts, an Atlas tab looks for its
  variable in every running session (its notebook's session first) and, until the variable
  exists, waits for it: rerunning the notebook opens the map, no Reload needed.

- **Overlay histogram filter:** the histogram filter on an overlay layer now returns the correct value range (was returning an empty list).

- **Filter Layer select reactivity:** the Filter Layer select in Explore now appears and updates
  correctly after an overlay's describe completes (was non-reactive on the Map tab).

- **Black PNG exports while the rows panel is open:** the rows panel changes the canvas size
  before the PNG is taken, causing a blank or clipped image. Export now flushes the renderer
  before reading back the pixels.

- **Legend fly-to in 3D:** the fly-to target used `stride 2` for all projections, landing at
  the wrong point in 3D (which uses stride 3). Now uses the correct stride for the current
  dimensions.

- **Mask-format bugs in named selections:** `compareAvsB` sent a byte-per-row mask to the
  kernel instead of packed bits; `tagSavedSelection` read packed bits as byte-per-row. Both
  paths now use the same packed-bit encoding as `compare_selection`.

- **Esc priority order:** Esc now closes an in-progress interaction (histogram drag, lasso,
  shape draw) first; then the cheat sheet; then the pinned card; then clears the selection;
  then clears the active filters.

- **Stale map colors after a small layout change**: the palette now reassigns when existing
  colors violate minimum ΔE, even when cluster centroids barely moved.

- **Labels-around incorrect positions in 3D**: the stride used when reading anchor coordinates
  was always 2; it now matches the projection dimensions (3 in 3D mode).

- **Hover unresponsive near map controls**: mouse events landing on overlay elements (toolbar
  buttons, quick panel) are now re-dispatched to the deck.gl canvas so hover tracking stays
  active.

- **Grid hover stale after a resize**: grid viewport bounds are now read directly from deck.gl
  and rebuilt on canvas resize, so the hit index stays correct after the panel reflows.

- **Search box overlapping the neighbor filter chip**: both the search box and the filter chips
  now derive "chips are showing" from the same source, so the search box offsets correctly when
  only the neighbors chip is active.

- **Rows panel showing no columns** when field mode is 'none': the title column is now always
  included as the first column in the panel.

- **Light theme docs screenshots were identical to dark**: each light screenshot now uses a full
  separate harness run with the correct theme tokens loaded from the start.

- **Brush drag records one undo entry per gesture instead of one per stroke.** Under load,
  Playwright CDP round-trips between individual pointer events within a single drag could exceed
  the 1-second coalesce window, leaving multiple history entries per drag. Clicking Undo once
  would only reverse the last segment, leaving painted pixels behind. The fix captures a
  before-snapshot on pointer-down, applies strokes without recording history during the drag, and
  commits a single entry on pointer-up.

<br>

---

[0.1.0]: https://github.com/jeroenjanssens/positron-atlas/releases/tag/v0.1.0
