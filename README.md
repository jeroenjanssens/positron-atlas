# Positron Atlas

Interactive UMAP scatter plots of high-dimensional DataFrames, right inside [Positron](https://positron.posit.co).

Open a pandas or polars DataFrame (or a pyarrow Table, DuckDB relation, or lazy frame through narwhals), or an R data.frame, tibble or data.table, with many numeric columns and Atlas shows a 2D or 3D map of its rows in an editor tab. The layout animates while it converges, the UMAP parameters are sliders, and you can color, label, filter, annotate and export the map, in the style of [DataMapPlot](https://github.com/TutteInstitute/datamapplot).

![Atlas laying out Fashion-MNIST, coloring and labeling the clusters, and lasso-selecting the sneakers](docs/images/hero.gif)

## Quick start

1. **Install** from a prebuilt `.vsix` file (see [Releases](https://github.com/jeroenjanssens/positron-atlas/releases)) via **Extensions: Install from VSIX…** in the Positron Command Palette, then reload the window.
2. **Open a DataFrame.** From the Data Explorer, click **Open in Atlas** (top-left toolbar button), or run **Atlas: Open DataFrame…** from the Command Palette.
3. **No DataFrame yet?** Run **Atlas: Open example…** to open a built-in sample dataset (MNIST, Fashion MNIST, or Forest Cover Type) — no data download required beyond numpy and polars.

## Features

- **Layout from precomputed columns.** If your DataFrame already has UMAP, t-SNE or PCA coordinates (e.g. `umap_x`, `umap_y`, `umap_z`), switch Map → Layout → From columns, pick the x/y/z axes (auto-detected), and the map appears instantly — no UMAP runs. Hover, legend, search, filters, lasso, clusters, labels, annotations and exports all work normally. 2D and 3D both work.
- **Live UMAP in the browser.** UMAP runs in a web worker using the Rust/WASM port from [apple/embedding-atlas](https://github.com/apple/embedding-atlas), on the GPU (WebGPU) when available. You watch the layout converge.
- **Live parameters.** `min_dist`, `spread`, repulsion strength, negative sample rate and learning rate change the running layout. `n_neighbors`, metric, epochs and seed rebuild the neighbor graph.
- **Large data (10⁴ to 10⁷ rows).** UMAP runs on up to 100,000 *anchor* rows. The remaining rows are placed in the kernel by their nearest anchors, streamed in chunks. Platform builds include a small Rust core that does this 8–13× faster (10⁷ rows in about 15 s on 4 cores); elsewhere, or with `positronAtlas.nativeCore` off, the same algorithm runs in numpy.
- **Sampling, standardization, optional PCA** (off by default) and a missing-value policy.
- **Labels on the map.** Label the map by a categorical column, or by **automatic clusters** of the layout (density clustering from embedding-atlas, with outlines). Choose where labels go: at the densest spot of each group (default), at its center (medoid, as DataMapPlot does), or once per separate region, so a category spread over several places is labeled in each (the same label can repeat). Labels are sized by group size, can be capped at a maximum number, and labels that would overlap are hidden (larger groups win). Clusters can be named by number, by their most distinguishing columns ("↑ income ↓ age", computed in the kernel) or by the most common value of a column.
- **Color by any column.** Numeric and datetime columns get continuous colormaps (viridis, cividis, magma, …). Text, categorical, boolean and low-cardinality integer columns get categorical colors, with a legend. By default the categorical palette follows the map: groups that are close together get related hues and outlying groups are more saturated (after DataMapPlot).
- **Lasso selection.** Draw around points with the lasso tool, or hold Shift (add) or Alt (remove) and drag. The other points fade. **Compare with all rows** lists the most over-represented values and the largest differences in column means; **New DataFrame** puts the selected rows in a new variable (`<name>_selection`). The selection is kept when the layout changes.
- **Hover and pinned cards.** The tooltip appears instantly with a title from a text column (detected automatically), with the row's fields loaded in the background (prefetched for nearby points, cached). Click a point to pin its card; links in a URL column open from the card, or directly with Cmd/Ctrl-click.
- **Points are images.** For image data with one pixel per column (such as `px0` … `px783`), or a column of image URLs or file paths (downloaded by the extension after you allow it), the card shows the row as a picture.
- **Legend toggles, search and filters.** Click a legend entry to hide a group (also "other" and "missing"), Alt-click to show only that group. Filtered points are removed, or, with Explore → Filter → Filtered points: Show faded, drawn faintly in their own color or one you pick, at an opacity you choose. Search the title column (matches are highlighted, Enter zooms to them). Drag a range on a histogram of a numeric or date column to filter points. All filters combine on the GPU, also at 10⁷ points.
- **DataMapPlot-style annotation.** A font picker (bundled fonts, any Google Font, or an installed font), label weight by group size, wrapping and halos; labels at two levels of detail that appear as you zoom in; draggable labels that remember their position; highlighted labels in filled badges; labels **around the map** with straight, curved or wedge leader lines; a soft **glow** around clusters; color by cluster with gray "Unlabeled" points; point size by a column; a title, subtitle and logo; and **point annotations**: click a point to add a callout with its title or, for image data, its image, then drag it where you want.
- **3D.** Switch Map → UMAP → Dimensions to 3D for a rotatable map (orbit, reset, auto-rotate, top/front/side views), with hover, lasso, legend and filters; perspective or orthographic projection (`5`), depth fade, automatic clusters with boxes as outlines, a data box with floor grid and axis gizmo, labels and point annotations that stay put while you orbit. HTML exports work in 3D too.
- **Rotate the 2D map.** Right-drag or Ctrl-drag, `[` and `]` in 15° steps, `N` (or the compass button) back to north-up. Labels stay upright; labels, callouts, shapes and boxes stay on their data.
- **Points or additive density mode**, a background color picker, pan and zoom, full screen.
- **Export** a PNG of the map as shown (labels, annotations and title included), a **self-contained HTML file** with an interactive viewer and the data embedded (works offline; 2.7 MB for MNIST with images), or an interactive DataMapPlot page (when `datamapplot` is installed).
- **Write coordinates back** to the DataFrame (`umap_x`, `umap_y`) and **copy equivalent umap-learn code**.
- **Tags and clusters back to the DataFrame.** Tag the selected rows (`atlas_tag`) or write the automatic cluster names (`atlas_cluster`); the new column can be used for colors and labels right away. **Copy as DataMapPlot code** draws the same map with [DataMapPlot](https://github.com/TutteInstitute/datamapplot).
- **Optional exact mode**: if [polars-umap](https://polars-umap.jeroenjanssens.com) or `umap-learn` is installed in the kernel, run full UMAP on all rows there instead (Map → UMAP → Compute). polars-umap is UMAP in Rust and 3.5–20× faster. Without WebGPU, polars-umap can also lay out just the anchors in the kernel (much faster than the browser's CPU fallback).
- **Fast re-placement.** After a live UMAP change, rows are placed again from their cached nearest anchors, 27–110× faster than the first placement; the neighbor search runs while the browser computes UMAP.
- **Help next to every setting.** An ⓘ explains what each control does, how to think about it, and whether changing it is live or rebuilds the layout. The interface uses Positron's own controls and theme colors.
- **Layers.** Everything on the map is a layer you can show, hide, reorder and fade in Explore → Layers. **Add DataFrame…** places the rows of another frame (same feature columns) on the existing map without rerunning UMAP, with its own color or symbol, hover cards and legend: "where do my new compounds land?".
- **Marker symbols.** Explore → Symbol by a categorical column (circle, square, triangle, diamond, cross, star, …).
- **Bounding boxes.** Outline style Box draws a box around each group or cluster (robust extents, 1st–99th percentile), and a live box around the selection.
- **Brush and shapes.** Annotate → Brush paints class tags onto points (Alt erases, `[`/`]` change the size, click fills a cluster); write them to a string column. Annotate → Shapes draws rectangles, ellipses, polygons, freehand outlines, lines, arrows and text on the map, with move, resize, rotate, vertex editing and front/back order; tag the points inside a shape in one step. Shapes are in the PNG and HTML exports.
- **Undo and redo.** Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z (or the toolbar) undo label moves, annotations, title changes, legend toggles, selections, brush strokes and shape edits. Writing to the DataFrame can't be undone.
- **Grid mode (small multiples).** Press `Cmd/Ctrl+G` (or the grid button in the toolbar) to split the map into a 2×2 grid of panels. Each panel can have its own color column; cameras are linked so panning, zooming and rotating in any panel moves all of them together. Lasso selects across panels. Works in 2D and 3D. PNG export captures all panels; the HTML viewer shows the first panel's colors.
- **Time animation.** Explore → **Animate by** a date or numeric column. A window slider (e.g. one year) with play/pause, speed and loop steps through time. Rows outside the window fade or hide; labels update when the window settles. Combined with any other filter. Space plays and pauses. **Export → Video** records a WebM of the time animation or a 3D turntable (frames per second, duration) and saves it where you choose. The video shows the map canvas, labels included; HTML overlays such as the title and callouts are not in it yet.
- **Tracks.** Explore → **Connect rows by** an ID column, ordered by a time column. Lines connect each ID's points (2D and 3D), colored per ID or by time, optionally with a fading tail; a layer in the layer list. Example: the same patient across visits.
- **Vectors.** Explore → **Compare with layout** draws a line from each row's position in a saved layout (Keep this layout for comparison) to its current position, thinned automatically for large frames.

| | |
|---|---|
| ![Labels around the map with leader lines](docs/images/labels-around.png) | ![A 3D map with a data box](docs/images/3d.png) |
| Labels around the map | 3D |
| ![Grid mode: four linked panels colored by label, ink, split and clusters](docs/images/grid.png) | ![A title, a shape and a point annotation](docs/images/annotations.png) |
| Grid mode (small multiples) | Title, shapes and annotations |

## Requirements

- Positron 2026.10 or newer.
- A **Python** session with **numpy** and the DataFrame library you use (pandas, polars, pyarrow, or any narwhals-supported source).
- **Or an R** session with **jsonlite** (≥ 1.8) and optionally **mirai** (≥ 1.3), **uwot**, **data.table**, and **tibble**. See [R support](#r-support) below.

**Optional** (install in the Python session, not globally):
- [`umap-learn`](https://umap-learn.readthedocs.io) or [`polars-umap`](https://polars-umap.jeroenjanssens.com) — for exact kernel-side UMAP (Map → UMAP → Compute → Kernel).
- [`datamapplot`](https://datamapplot.readthedocs.io) — for the DataMapPlot HTML export.

## Install

**From a release (recommended):** Download a `.vsix` file for your platform from the [Releases](https://github.com/jeroenjanssens/positron-atlas/releases) page. Platform packages (darwin-arm64, darwin-x64, linux-x64, linux-arm64, win32-x64) include a Rust core for faster placement of large frames. The universal package falls back to numpy. Install via **Extensions: Install from VSIX…** in the Command Palette, then reload the window.

**Building from source:** See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the full build and test workflow. Quick start:

```sh
npm install && npm run build
npm run package                                    # universal .vsix (numpy fallback)
# or for a platform build with the Rust core:
npm run build:native -- --release
npm run package:target -- darwin-arm64             # darwin-arm64, darwin-x64, linux-x64, linux-arm64, win32-x64
```

Install the resulting `.vsix` from the Command Palette.

## Using Atlas

![The Open in Atlas button in the Data Explorer toolbar](docs/images/data-explorer.png)

- **From the Data Explorer.** Open a DataFrame (or R data.frame / tibble / data.table) from the Variables pane, then click **Open in Atlas**, the first button in the Data Explorer's toolbar (top left).
- **From the Command Palette.** Run **Atlas: Open DataFrame…** and pick a DataFrame from the foreground Python or R session, or enter an expression.
- **Try a built-in example.** Run **Atlas: Open example…** from the Command Palette to pick a sample dataset. Python examples: MNIST, Fashion MNIST, Forest Cover Type. R examples: Synthetic clusters, Forest Cover Type. Atlas downloads and caches the data (~11 MB for the large ones), creates a variable in your session, and opens it.

Positron does not yet let extensions add items to the Variables pane itself, so the Data Explorer button is the closest entry point.

### Selection to Data Explorer

After you use **New DataFrame from selection** in the Export tab, Atlas automatically opens the new DataFrame in Positron's Data Explorer, so you can inspect the rows you selected.

### Example notebooks

The `examples/` folder in the source repository has notebooks with real data: MNIST and Fashion-MNIST (70,000 × 784 each), Covertype (581,012 rows), HIGGS (11,000,000 × 28), and **Wikipedia titles** (11.8 million English, German and French articles with titles and URLs, embedded with a static embedding model on the CPU), all as polars DataFrames. Each one downloads its dataset once; the Wikipedia notebook needs `uv sync --group wikipedia` in `examples/` and about 40 minutes on the first run (mostly downloading).

Three pharma/bio notebooks are also included: **ChEMBL chemical space** (100,000 small molecules as 64-component Morgan-fingerprint projections with structure images and phase metadata), **UniProt protein embeddings** (the full human proteome — ~20,000 proteins — using 1,024-dim ProtT5 embeddings from the UniProt FTP), and **ClinicalTrials.gov** (612,000+ studies embedded from their titles with model2vec).

### Anchors

UMAP runs in the browser on the *anchors*, a random subset of the (sampled) rows. Every other row is placed in the kernel at the weighted average position of its 10 nearest anchors (measured in the original feature space). By default the number of anchors is the smallest of:

- 100,000 with WebGPU, or 25,000 on the CPU (settings `positronAtlas.maxAnchors` and `positronAtlas.maxAnchorsCpu`),
- 10 million values ÷ the number of dimensions (`positronAtlas.anchorBudget`; with 785 columns that is about 12,700, so apply PCA for wide data),
- the number of rows.

The **Anchors** slider in the Data section changes it per tab, within the last two limits. When every row is an anchor, no placement is needed.

### Navigation presets

Atlas ships four navigation presets, selectable in Settings (`positronAtlas.navigation.preset`) or directly in the Controls cheat sheet:

| Preset | Left-drag (2D) | Right-drag (2D) | Left-drag (3D) |
|---|---|---|---|
| **Data map** (default) | Pan | Rotate | Orbit |
| **Molecular** | Pan | — | Orbit |
| **3D / CAD** | Lasso | — | Middle-drag orbit |
| **Design** | Select | Rotate | — |

Additional settings: `scrollGesture` (`zoom` / `pan`), `zoomToCursor`, `invertZoom`, `emulateMiddleButton`. The preset also applies to the exported HTML viewer.

### Controls cheat sheet

Press **`?`** (or the keyboard button in the toolbar, or **Atlas: Show Controls** in the Command Palette) to open a panel at the bottom of the map listing all mouse and keyboard controls for the active preset. It stays open while you try controls. The preset dropdown lets you switch presets live. Key notation uses macOS glyphs (⌘ ⌥ ⇧) or Windows/Linux words depending on your OS.

### Controls

The sidebar has four tabs. The map has its own toolbar (top left): **Pan and zoom**, **Lasso select**, **Annotate**, **Fit to view**, **Grid mode** (`Cmd/Ctrl+G`), **Full screen** and **Show controls** (plus the camera buttons in 3D), with a **search box** below it. Every setting has an ⓘ with an explanation.

| Tab | Section | Control | Effect |
|---|---|---|---|
| Map | Layout | Layout mode: UMAP or From columns | Switches between UMAP and precomputed coordinates |
| Map | Layout | X, Y, Z columns (From columns mode) | Columns to use as layout axes (auto-detected: `umap_x/y/z`, `x/y/z`, `tsne_1/2`, `pc1/2`, …) |
| Map | Data | Features, sample %, standardize, PCA, anchors, missing values, seed | Click **Apply** to re-prepare in the kernel |
| Map | UMAP | Neighbors, epochs, metric, seed (`rebuild`) | Restarts UMAP |
| Map | UMAP | Min distance, spread, advanced (`live`) | Applied to the running layout |
| Map | UMAP | Pause, +1 / +10 epochs, resume, done; restart paused | Step through the optimization epoch by epoch |
| Map | UMAP | Dimensions: 2D or 3D (`rebuild`) | Restarts UMAP |
| Map | Result | Place all rows (when UMAP ran on anchors) | Kernel |
| Explore | Color | Color by (a column or the automatic clusters), treat as categories, palette (follows the map, Tableau 20, or color-vision-safer [Bang Wong / IBM]), colormap, range | Recolors |
| Explore | Size, Filter | Size by a column; drag a range on a histogram of a numeric or date column to filter | Rendering; the values come from the kernel |
| Explore | Display | Point size, opacity, points/density, glow, background color (or follow the theme), points are images (image width, invert colors) | Rendering only |
| Explore | Tooltip | Title column, fields, link column, image URL column, load images from URLs | Hover and pinned cards |
| Explore | Selection | Selected rows, clear, invert, compare with all rows | The comparison runs in the kernel |
| Annotate | Labels | Label by a column or by automatic clusters; placement (densest spot, center, every region with labels per group and smallest region), max labels (detail, two levels of detail, name by number, distinguishing columns or the most common value of a column, outlines), finer labels by a second column, label style (over the points or around the map with leader lines), sizes, color labels like the points | Rendering; clusters are found when the layout settles |
| Annotate | Typography, highlights, positions | Font, weight and weight range, wrap width, line spacing, halo, letter case; highlighted labels; reset dragged label positions | Rendering only |
| Annotate | Title, annotations | Title, subtitle, font, size, color, logo; the list of point annotations (go to, rename, delete, export and import as JSON) | Rendering only; shown in exports |
| Annotate | Tags | Tag the selected rows (writes a string column, `atlas_tag` by default) | Writes to the DataFrame after a confirmation |
| Annotate | Brush | Paint over points with a size-adjustable brush to assign class labels; eraser (Alt), cluster fill; write to a new string column | Writes to the DataFrame after a confirmation |
| Annotate | Shapes | Draw rectangles, ellipses, polygons, freehand lines, arrows and text on the map (map coordinates); select, move, copy/paste, delete; tag points inside a closed shape; JSON export and import | PNG and HTML exports include shapes |
| Export | Image | Export PNG (with labels, outlines, annotations, title and glow) | |
| Export | Interactive | HTML… (self-contained viewer with the data; sample, tooltip columns, images), Export with DataMapPlot | Save dialog |
| Export | To the DataFrame | Add coordinates (`umap_x`, `umap_y`), new DataFrame from the selection | Kernel; asks before modifying the DataFrame |
| Export | Code | Copy as Python (umap-learn or polars-umap; pandas or polars code), copy as DataMapPlot code | Clipboard |

The active tab and collapsed sections are remembered per tab.

## Python API

You can drive an Atlas panel from a notebook cell or script using the `positron_atlas` module that the extension provides automatically:

```python
import positron_atlas as atlas

m = atlas.open(df)          # opens a tab, returns a handle immediately
m.color_by("phase")         # color by any column (name or index)
m.label_by("cluster")       # label by a categorical column
m.dims = 3                  # switch to 3D view
m.annotate(row=42, text="Interesting outlier")

# Read the current lasso selection (updates while the kernel is idle)
m.selected_rows             # → numpy array of row indices
m.selection                 # → filtered DataFrame

# Callback when the selection changes
m.on_select(lambda rows: print(f"{len(rows)} rows selected"))

# Save to disk once the map has finished loading (returns at once)
req = m.save_png("map.png")
m.save_html("map.html")
req.done, req.error         # in a later cell: True, None once the file is written

m.close()
```

`atlas.open(df)` creates a Positron comm channel and returns the handle at once — it never blocks the cell. Commands (`color_by`, `label_by`, `dims`, `annotate`) are sent as comm messages and are fire-and-forget. `save_png` and `save_html` don't block either: the map is prepared by the same kernel that runs your cell, so waiting in the cell would deadlock. Commands are applied in order once the map has finished loading (layout done, colors loaded), so `atlas.open(df); m.color_by('phase'); m.save_png('map.png')` in one cell saves the colored map. The returned request's `done` and `error` report the result.

Selection changes from the UI are delivered to the kernel between cell executions via `comm.on_msg`; `on_select` callbacks fire at that point.

The module is not installed — it is injected into `sys.modules` by the kernel helper when you first call `atlas.open`. Nothing is added to your namespace until then.

**Python API reference:**

| Method | Returns | Description |
|---|---|---|
| `atlas.open(df)` | `AtlasHandle` | Open `df` in a new Atlas tab. Returns immediately. |
| `m.color_by(col)` | — | Color by column name or index. |
| `m.label_by(col)` | — | Label by a categorical column. |
| `m.dims = 2\|3` | — | Switch between 2D and 3D. |
| `m.annotate(row, text)` | — | Add a callout annotation for a row. |
| `m.selected_rows` | `np.ndarray` | Row indices currently selected in the UI. |
| `m.selection` | `DataFrame` | The selected rows as a filtered DataFrame. |
| `m.on_select(fn)` | — | Register a callback for selection changes. |
| `m.save_png(path)` | `SaveRequest` | Save the map as a PNG once drawing is complete. |
| `m.save_html(path)` | `SaveRequest` | Save the map as a self-contained HTML file. |
| `req.done`, `req.error` | `bool`, `str\|None` | Check whether the save completed. |
| `m.close()` | — | Close the Atlas tab. |

See `examples/python-api.ipynb` for a worked example.

## Settings

| Setting | Default | |
|---|---|---|
| `positronAtlas.maxAnchors` | 100000 | Maximum number of rows UMAP runs on in the browser (with WebGPU) |
| `positronAtlas.maxAnchorsCpu` | 25000 | The same limit when UMAP runs on the CPU (no WebGPU) |
| `positronAtlas.useWebGpu` | true | Run UMAP on the GPU when available; falls back to the CPU |
| `positronAtlas.anchorBudget` | 10000000 | Maximum values (anchors × dimensions) sent to the browser |
| `positronAtlas.defaultSamplePct` | 100 | Default sample percentage |
| `positronAtlas.pcaEnabled` | false | Apply PCA by default |
| `positronAtlas.pcaDims` | 50 | Default PCA components |
| `positronAtlas.nativeCore` | true | Place rows with the bundled Rust core when this platform has one (numpy otherwise) |
| `positronAtlas.neighborCacheMB` | 1024 | Memory for each row's cached nearest anchors (makes re-placement fast); above it, rows are searched again |
| `positronAtlas.maxLazyRows` | 10000000 | Rows collected from a lazy frame (polars LazyFrame, DuckDB relation, …) when opening it |
| `positronAtlas.downloadGoogleFonts` | ask | Download Google Fonts for labels and titles on demand: `ask` once, `always`, or `never` (sends the font name and your IP address to Google) |

## Keyboard shortcuts

Press **`?`** (or **Atlas: Show Controls**) to open the cheat sheet with all shortcuts for the active navigation preset.

| Key | Action |
|---|---|
| `R` / `F` | Fit to view |
| `+` / `-` | Zoom in / out |
| `←` `→` `↑` `↓` | Pan |
| `[` / `]` | Rotate 15° (or brush size / shape order in Annotate mode) |
| `N` | Reset rotation (north-up) |
| `1` `2` `3` | Top / front / side view (3D) |
| `5` | Toggle perspective / orthographic (3D) |
| `Cmd/Ctrl+Z` | Undo |
| `Cmd/Ctrl+Shift+Z` | Redo |
| `Space` | Play / pause animation |
| `Cmd/Ctrl+G` | Toggle grid mode |
| `?` | Show controls cheat sheet |

## Privacy

Atlas does not collect telemetry. Network access happens only in two cases, both requiring your consent:

- **Google Fonts**: when you pick a font family for labels or titles, Atlas asks once before downloading from `fonts.googleapis.com` and `fonts.gstatic.com`. The request sends the font name and your IP address to Google. Set `positronAtlas.downloadGoogleFonts` to `never` to disable.
- **Image URLs**: when a DataFrame column contains `http://` or `https://` image URLs, Atlas asks once per origin before fetching them. The images are only used as hover thumbnails and are not stored permanently.

Local file paths are served directly from the job directory without any external requests.

## R support

Atlas works with R `data.frame`, `tibble`, and `data.table` in Positron R sessions (requires ark).

**Requirements:**
- **jsonlite** ≥ 1.8 (required; `install.packages("jsonlite")`)
- **mirai** ≥ 1.3 (recommended for background compute — keeps the R console responsive during prepare)
- **uwot** (optional — for exact UMAP in the kernel via Map → UMAP → Compute → Kernel)
- **data.table**, **tibble**, **dplyr** — Atlas automatically detects which class your object is

**What works:** Everything available to Python sessions — UMAP, all color and label modes, overlay layers, filters, tracks, the selection → Data Explorer flow, and the PNG/HTML export. The full feature set is available in R sessions.

**What is Python-only:** "Copy Python" snippets in the Export tab, the DataMapPlot HTML export, polars-based Export tab operations, and the Python comm API (`import positron_atlas`). These are silently disabled when an R session is active.

**Quick start:**
```r
install.packages(c("jsonlite", "mirai", "uwot"))
df <- data.frame(matrix(rnorm(10000 * 20), 10000, 20))
df$group <- sample(letters[1:5], 10000, replace = TRUE)
# In Positron: open df in the Data Explorer, then click "Open in Atlas"
```

**Performance note:** With `mirai` installed, the kernel runs prepare and placement in a background worker so the R console stays responsive. Without `mirai`, the console is blocked during prepare (same as Python). For frames larger than ~200k rows, install `mirai` for the best experience.

**Troubleshooting R:** If Atlas fails to open with an R session, check the Atlas output channel (View → Output → Positron Atlas) for details. The most common cause is a missing `jsonlite`; run `install.packages("jsonlite")` in R and try again.

## Troubleshooting / FAQ

**"No session" / Atlas does not open**
Make sure a Python or R session is running in Positron (start one from the interpreter picker). Atlas requires an active session and will not open without one.

**"No WebGPU" / UMAP is slow**
Atlas falls back to CPU UMAP automatically. The CPU limit is 25,000 anchors (setting `positronAtlas.maxAnchorsCpu`). For large frames with the CPU fallback, use Map → UMAP → Compute → Kernel (requires `umap-learn` or `polars-umap`).

**Fewer rows than expected**
Row sampling is on by default at 100 %. If you see fewer rows, check Map → Data → Sample rows. Rows with missing values in all feature columns are also dropped.

**Placement is slow**
Large frames (> 100k rows) are placed in the kernel; watch the status bar. Enable the Rust core (`positronAtlas.nativeCore: true`) for 8–13× speed-up. Run **Map → Result → Place all rows** to place all rows at once.

**R support?**
Yes — Atlas works with R `data.frame`, `tibble`, and `data.table` in Positron. See [R support](#r-support) for requirements and known gaps.

## Limitations

- **Python-only features** (not available in R sessions): "Copy Python" snippets in the Export tab, DataMapPlot HTML export, the Python API (`import positron_atlas`), and polars-based operations in the Export tab. Use the Python path for those workflows.
- The kernel and the extension host must share a file system (local sessions, Remote-SSH and Posit Workbench all work).
- The bundled UMAP (embedding-atlas 0.26 from npm) supports the Euclidean and cosine metrics and the SGD optimizer.
- In 3D, automatic clusters, outlines, labels around the map, glow, label dragging, point annotations and the DataMapPlot and HTML exports are turned off; switch back to 2D for them.
- The neighbor cache holds Euclidean neighbors; with the cosine metric, rows are searched again for each placement.
- Positron 2026.10 does not expose the Data Explorer's variable to extensions. Atlas reads it from the tab title (`Data: <name>`) and uses `positron.dataExplorer.getContext()` when available.
- Dragged label and callout box positions saved before this version may be reset on import (offsets were stored in screen pixels and are now in map coordinates).

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the code layout, development rules, build and test workflow, and commit conventions.

## License

MIT. UMAP comes from [embedding-atlas](https://github.com/apple/embedding-atlas) (MIT); rendering uses [deck.gl](https://deck.gl) (MIT).
