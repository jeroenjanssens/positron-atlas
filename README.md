# Positron Atlas

Positron Atlas is a [Positron](https://positron.posit.co) extension that lays out the rows of a DataFrame as a 2D or 3D map, so you can see which rows are similar. Rows with similar numeric features end up close together. You can color, label, select, filter, annotate and export the map without leaving the editor.

It works with pandas, polars, pyarrow, DuckDB, lazy frames (through narwhals) and numpy arrays in Python, and with data.frame, tibble, data.table and matrices in R. Maps range from a few hundred rows to ten million.

![Atlas laying out Fashion-MNIST, coloring and labeling the clusters, and lasso-selecting the sneakers](docs/images/hero.gif)

## Quick start

1. Install the `.vsix` for your platform from [Releases](https://github.com/jeroenjanssens/positron-atlas/releases) with **Extensions: Install from VSIX…**, then reload the window.
2. Open a DataFrame in the Data Explorer and click **Open in Atlas**, the first button in its toolbar. Or run **Atlas: Open DataFrame…** from the Command Palette.
3. No data at hand? **Atlas: Open example…** downloads MNIST, Fashion-MNIST or Forest Cover Type into your session and opens it.

![The Open in Atlas button in the Data Explorer toolbar](docs/images/data-explorer.png)

## How it works

A map is built in three steps. The kernel does the data work, and the browser does the layout and drawing.

1. **Prepare (kernel).** Atlas reads the selected numeric columns as float32, samples rows, drops or imputes missing values, standardizes, and optionally reduces with PCA. A random subset of rows becomes the *anchors*.
2. **Lay out (webview).** [UMAP](https://umap-learn.readthedocs.io) runs on the anchors in a web worker, on the GPU (WebGPU) when available. The implementation is the Rust/WASM port from [apple/embedding-atlas](https://github.com/apple/embedding-atlas). The map animates while it converges. A progress chip at the top of the map shows the stage and lets you pause or stop.

| | |
|---|---|
| ![Progress chip showing UMAP stage in dark theme](docs/images/progress-chip.png) | ![Progress chip in light theme](docs/images/progress-chip-light.png) |
| Progress chip, dark theme | Progress chip, light theme |
3. **Place (kernel).** Every other row is placed at the weighted mean of its 10 nearest anchors, then refined with a few epochs of UMAP's optimizer while the anchors stay fixed. A bundled Rust core does the neighbor search and the weighted mean: 10 million rows take about 15 s on 4 cores. Refinement adds about 0.05 ms per row.

Only the anchors, the coordinates and the color codes travel to the webview. The DataFrame stays in your session, and bulk data moves as binary files, never as JSON. For a deeper look, see [`docs/architecture.html`](docs/architecture.html).

### Defaults

The defaults are chosen so that the map is as sharp as one from umap-learn on the same data:

- **PCA** with 50 components is on when more than 100 feature columns are selected. Wide data such as images then fits entirely in the browser UMAP.
- **Standardize columns** is **Auto**. It z-scores the columns unless they already share one scale, such as image pixels, expression matrices or embeddings. Z-scoring pixels would blow up near-empty border pixels, and that noise would dominate the distances. Mixed-unit tables are still standardized. The hint under the setting shows what Auto chose.
- **Refine placement** is on.

![The Data and Result sections with the default settings for MNIST: Auto standardize, PCA with 50 components, and refined placement](docs/images/data-settings.png)

### Anchors and placement

The number of anchors is the smallest of:

- 100,000 with WebGPU, or 25,000 on the CPU (`positronAtlas.maxAnchors`, `positronAtlas.maxAnchorsCpu`);
- 10 million values divided by the number of dimensions (`positronAtlas.anchorBudget`). That is 12,700 for 785 columns and 200,000 for 50 PCA components;
- the number of rows.

The **Anchors** slider changes it per tab. When every row is an anchor, nothing is placed.

A row whose nearest anchors lie in two clusters is placed at the weighted mean, which falls in the gap between them. With far fewer anchors than rows, such rows form a dust of points between the clusters. Refinement then runs 30 epochs of UMAP's SGD on each placed row, as umap-learn's `transform` does, and those rows settle into a cluster. It costs about 0.05 ms per placed row. Turn it off in the **Result** section for the fastest placement of very large frames.

![MNIST with 5,000 anchors: plain placement on the left, refined placement on the right](docs/images/placement.png)

On MNIST (70,000 rows, colored by digit), the share of rows that end up among another digit is:

| Setup | Stray rows |
|---|---:|
| All rows in UMAP, raw pixels + PCA 50 (the default with WebGPU) | 2.6 % |
| Same, with umap-learn | 2.6 % |
| 12,700 anchors, plain placement | 7.3 % |
| 12,700 anchors, refined placement | 5.1 % |
| Pixels standardized, 12,700 anchors, plain placement | 16.8 % |

The measurements are in [`docs/benchmarks.md`](docs/benchmarks.md).

### Other ways to get a layout

- **Kernel UMAP.** With [polars-umap](https://polars-umap.jeroenjanssens.com) or umap-learn installed (uwot in R), **Layout → UMAP → Compute** runs UMAP on all rows in the kernel instead.
- **Precomputed coordinates.** **Layout → From columns** uses existing coordinate columns (`umap_x`/`umap_y`, `tsne_1`/`tsne_2`, `pc1`/`pc2`, …) and skips UMAP.

## Working with a map

The sidebar opens on the **Explore** tab. The four tabs are **Explore** (color, size, filters, time, display, selection and layers), **Annotate** (labels, title, tags, brush and shapes), **Export** and **Layout** (data, UMAP parameters and result). Every setting has an ⓘ that explains what it does. It also says whether a change applies live, rebuilds the layout, or prepares the data again.

A **quick panel** on the top left of the map gives fast access to Color by, the categorical palette and Label by without opening the sidebar. Click **More settings…** to open Explore → Color. The panel collapses to an icon.

![Map settings quick panel with Color by and Label by controls](docs/images/quick-panel.png)

Drag the splitter between the sidebar and the map to resize the sidebar (240–560 px). Double-click the splitter to reset. Press Ctrl/Cmd+F while the sidebar is focused to search settings by name or description; matching controls stay visible and their sections open.

| | |
|---|---|
| ![Settings search with halo query highlighting matching controls, dark theme](docs/images/settings-search.png) | ![Settings search in light theme](docs/images/settings-search-light.png) |
| Settings search, dark theme | Settings search, light theme |

### Color and labels

Color by any column. Numeric and date columns get a continuous colormap. Text, categorical, boolean and low-cardinality integer columns get a categorical palette with a legend. Groups that sit close together on the map get related hues. The colors are assigned when the layout settles, then kept stable across runs; they cross-fade over 300 ms on settle.

Label by a categorical column or by **automatic clusters** of the layout. Labels are sized by group size, and labels that overlap are hidden. You can name clusters by number, by the columns that distinguish them, or by the most common value of a column. Label placement, typography, two levels of detail, outlines and highlights are all configurable.

![Automatic clusters with outlines and names on a Fashion-MNIST map](docs/images/clusters.png)

### Hover, selection and search

Hovering a point shows a card with a title column (auto-detected) and the row's fields. Click to pin the card. When a frame has pixel columns (`px0` … `px783`), or a column of image URLs or file paths, the card shows the row as an image.

On the pinned card, **Show neighbors** highlights the k nearest rows in feature space on the map, lists them in the rows panel with their distances, and adds a **Neighbors of row N ✕** chip to the filter bar.

| | |
|---|---|
| ![Nearest-neighbor rings highlighted on the map with a chip and rows panel listing, dark theme](docs/images/neighbors.png) | ![Show neighbors in light theme](docs/images/neighbors-light.png) |
| Show neighbors, dark theme | Show neighbors, light theme |

Draw a lasso to select rows. A segmented control on the toolbar sets the lasso mode: **Replace** (default), **Add**, **Remove** or **Intersect**. Shift and Alt still work as temporary overrides. The count badge on the toolbar shows **N selected · Clear**.

**Compare with all rows** lists over-represented values and differences in column means. **New DataFrame** puts the selection in a new variable and opens it in the Data Explorer.

**Save** a selection under a name. Saved selections appear in a list; apply, rename, delete or write them as a tag column. Selections saved from an earlier preparation are shown as stale and cannot be applied. **Compare A with B** runs the same statistics between two saved selections.

| | |
|---|---|
| ![Named selections list in the Explore tab, dark theme](docs/images/selections.png) | ![Named selections in light theme](docs/images/selections-light.png) |
| Named selections, dark theme | Named selections, light theme |

A **rows panel** docks below the map. It shows the selected rows paged 100 at a time, with sortable column headers. Click a column header to sort by that column (kernel-side, stable, nulls last). Hover a row to highlight its point; click to fly to it and pin its card. When nothing is selected, the panel shows the nearest rows to the hovered point. The panel is available in 2D only.

![Rows panel showing selected rows with sortable columns docked below the map](docs/images/rows-panel.png)

| | |
|---|---|
| ![Lasso selection with the comparison panel open](docs/images/lasso-compare.png) | ![A pinned hover card showing the row as an image](docs/images/hover-card.png) |
| Lasso selection and comparison | Pinned card with an image |

The search box highlights rows whose title matches. The count shows **n / total** while stepping; press ↓ or ↑ (or Enter and Shift+Enter) to step through matches and fly to each one, or use the zoom button to fit all matches. **Filter labels** hides the map labels that don't match.

![The search box highlighting matching points](docs/images/search.png)

### Filters and time

The legend shows the row count for each category. Click an entry to hide its group, Shift-click to toggle it without affecting others, or double-click (or Alt-click) to show only that group. A ⊕ button appears on hover to zoom to that group's bounds. A filter box appears above the entries when there are more than 15 categories.

Drag a range on the histogram of a numeric or date column to filter by value. All filters combine on the GPU, also at ten million points.

Active filters appear as chips under the toolbar: one chip per hidden legend category, histogram range, search highlight and selection. Click a chip to open its control; click ✕ to remove the filter.

![Filter chip bar showing a legend filter chip and a selection chip active simultaneously](docs/images/filter-chips.png)

In **Explore → Time**, **Animate by** a date or numeric column steps a time window through the data, with controls for position, size and speed. **Connect rows by** an ID column draws a track per ID; set an Order by column, then optionally add a fading tail.

| | |
|---|---|
| ![Legend toggles and a histogram filter, with filtered points faded](docs/images/legend-filter.png) | ![A time animation with tracks connecting the rows of each ID](docs/images/time-tracks.png) |
| Legend and histogram filters | Time animation with tracks |

### Layers

Everything on the map is a layer that you can show, hide, reorder and fade. **Add DataFrame…** places the rows of a second frame with the same feature columns on the existing map, without running UMAP again. Each added frame gets its own color, symbol, hover card and legend. Markers can vary by a categorical column, and groups can have bounding boxes.

![A second DataFrame (df2, orange squares) placed on the Fashion-MNIST map and listed under Overlays](docs/images/layers.png)

**Explore → Compare with layout** saves the current positions. After the layout changes, it draws a vector from each point's saved position to its new one.

### Annotate

- **Labels around the map** with leader lines, a title, subtitle and logo, and point annotations (callouts with a row's title or image).
- **Shapes:** rectangles, ellipses, polygons, freehand outlines, lines, arrows and text, in map coordinates. You can tag the points inside a shape.
- **Brush:** paints class tags onto points (Alt erases, `[` and `]` change the size). The tags are written to a new string column.
- **Undo and redo** (Cmd/Ctrl+Z) cover label moves, annotations, selections, legend toggles, histogram ranges, brush strokes and shape edits.

| | |
|---|---|
| ![Labels around the map with leader lines](docs/images/labels-around.png) | ![A title, a shape and a point annotation](docs/images/annotations.png) |
| Labels around the map | Title, shape and point annotation |

![The brush painting class tags, with shapes drawn over the map](docs/images/shapes-brush.png)

### 3D and small multiples

Switch **Dimensions** to 3D for an orbiting map with depth fade, a data box, cluster boxes, and labels that stay attached while you orbit. In 2D you can rotate the map by right-dragging or with `[` and `]`.

**Grid mode** (Cmd/Ctrl+G) splits the view into four linked panels, each colored by its own column.

| | |
|---|---|
| ![A 3D map with a data box](docs/images/3d.png) | ![Grid mode: four linked panels colored by label, ink, split and clusters](docs/images/grid.png) |
| 3D | Grid mode |

### Export

- **PNG** of the map as shown, including labels, annotations, shapes and title.
- **HTML:** a self-contained interactive viewer with the data embedded. It works offline, in 2D and 3D. MNIST with images is about 2.7 MB.
- **Video (WebM)** of a time animation or a 3D turntable.
- **To the DataFrame:** coordinates (`umap_x`, `umap_y`), cluster names (`atlas_cluster`), tags (`atlas_tag`), brush classes, shape tags and saved selections. All writes are listed in **Export → To the DataFrame**. Atlas asks before modifying a DataFrame.
- **Code:** Python that reproduces the map with umap-learn or polars-umap, a [DataMapPlot](https://github.com/TutteInstitute/datamapplot) plot or script, or R code with ggplot2 and [ggumap](https://github.com/jeroenjanssens/ggumap).

| | |
|---|---|
| ![The Export tab](docs/images/export.png) | ![The standalone HTML viewer](docs/images/html-viewer.png) |
| Export tab | Standalone HTML viewer |

## Python API

A notebook or script can drive an Atlas tab:

```python
import positron_atlas as atlas

m = atlas.open(df)          # opens a tab and returns at once
m.color_by("phase")
m.label_by("cluster")
m.dims = 3
m.annotate(row=42, text="Outlier")

m.selected_rows             # row indices of the current selection
m.selection                 # the selected rows as a DataFrame
m.on_select(lambda rows: print(len(rows)))

req = m.save_png("map.png") # written once the map has loaded
m.save_html("map.html")
req.done, req.error         # check in a later cell

m.close()
```

None of these calls block. Atlas prepares the map in the same kernel that runs your cell, so waiting inside the cell would deadlock. Instead, commands queue and are applied in order once the map has loaded. This means `atlas.open(df); m.color_by("phase"); m.save_png("map.png")` in one cell saves the colored map. Selection changes from the UI arrive between cell executions.

You don't install `positron_atlas`. Atlas provides the module when you first open a map. [`examples/integrations/02-python-api.ipynb`](examples/integrations/02-python-api.ipynb) is a worked example.

## R

R sessions get the same maps, colors, labels, filters, layers, tracks, selections and exports as Python. The R helper needs **jsonlite** (≥ 1.8). Optional packages:

- **mirai** (≥ 1.3) runs prepare and placement in a background worker, so the console stays responsive. Recommended above about 200,000 rows.
- **uwot** for UMAP in the kernel.
- **data.table** and **tibble** for those classes.

```r
install.packages(c("jsonlite", "mirai", "uwot"))
df <- data.frame(matrix(rnorm(10000 * 20), 10000, 20))
df$group <- sample(letters[1:5], 10000, replace = TRUE)
# Open df in the Data Explorer and click Open in Atlas.
```

The Python API and the Python and DataMapPlot exports are only available in Python sessions. R sessions export R code (ggumap) instead.

![Atlas showing an R tibble](docs/images/r-session.png)

## Examples

[`examples/`](examples/) has notebooks with real data, grouped by domain:

- **basics:** MNIST, Fashion-MNIST, Forest Cover Type, HIGGS (11 million rows).
- **text:** 11.8 million Wikipedia titles embedded on the CPU.
- **pharma:** clinical trials, the CDISC pilot study, eICU, NHANES labs, GDSC, PRISM, TCGA breast cancer, FAERS, ChEMBL, UniProt.
- **finance:** bankruptcy prediction, FDIC bank financials, insurance claims, card fraud, FRED-MD.
- **integrations:** polars-umap, the Python API, ggumap.

Each notebook downloads its data once into `~/.cache/positron-atlas/datasets`.

## Requirements

- Positron 2026.10 or later.
- Python: Python ≥ 3.10 with numpy and your DataFrame library. Optional: polars-umap or umap-learn (kernel UMAP), and datamapplot (DataMapPlot export).
- R: see [R](#r).
- The kernel and Positron must share a file system. Local sessions, Remote-SSH and Posit Workbench all do.

Release builds for darwin-arm64, darwin-x64, linux-x64, linux-arm64 and win32-x64 include the Rust core. On other platforms, or with `positronAtlas.nativeCore` off, placement uses numpy, which is 8–13× slower.

## Settings

| Setting | Default | |
|---|---|---|
| `positronAtlas.maxAnchors` | 100000 | Anchors with WebGPU |
| `positronAtlas.maxAnchorsCpu` | 25000 | Anchors when UMAP runs on the CPU |
| `positronAtlas.anchorBudget` | 10000000 | Maximum anchors × dimensions sent to the browser |
| `positronAtlas.useWebGpu` | true | Run UMAP on the GPU when available |
| `positronAtlas.cpuEngine` | kernel | Without WebGPU: `kernel` runs UMAP in the kernel (polars-umap or uwot), `auto` asks first, `browser` keeps the in-panel CPU UMAP |
| `positronAtlas.pcaAutoColumns` | 100 | Apply PCA by default above this many feature columns (0 = never) |
| `positronAtlas.pcaEnabled` | false | Always apply PCA by default |
| `positronAtlas.pcaDims` | 50 | Default PCA components |
| `positronAtlas.defaultSamplePct` | 100 | Default percentage of rows to sample |
| `positronAtlas.nativeCore` | true | Place rows with the Rust core when available |
| `positronAtlas.neighborCacheMB` | 1024 | Memory for cached nearest anchors (makes re-placement after a live change 27–110× faster) |
| `positronAtlas.maxLazyRows` | 10000000 | Rows collected from a lazy frame |
| `positronAtlas.downloadGoogleFonts` | ask | Download Google Fonts for labels and titles: `ask`, `always` or `never` |
| `positronAtlas.navigation.preset` | dataMap | Mouse mapping: `dataMap`, `molecular`, `cad` or `design` |

The navigation settings also include `scrollGesture`, `zoomToCursor`, `invertZoom` and `emulateMiddleButton`.

## Keyboard shortcuts

Press `?` for a cheat sheet of every mouse and keyboard control in the active preset. You can switch the preset from the cheat sheet. All shortcuts can be changed in Positron's Keyboard Shortcuts editor.

| Key | Action |
|---|---|
| `V` | Pan tool |
| `L` | Lasso tool |
| `A` | Annotate tool |
| `B` | Brush tool |
| `S` | Shapes tool |
| `D` | Toggle 2D / 3D |
| `Shift+F` | Toggle full screen |
| `Esc` | Clear selection, then active filters (one press each) |
| `R`, `F` | Fit to view |
| `+`, `-`, arrow keys | Zoom, pan |
| `[`, `]` | Rotate 15° (in Annotate: brush size, shape order) |
| `N` | North up |
| `1`, `2`, `3`, `5` | 3D: top, front, side view; perspective or orthographic |
| `Space` | Play or pause the animation |
| Cmd/Ctrl+G | Grid mode |
| Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z | Undo, redo |

![The controls cheat sheet](docs/images/cheat-sheet.png)

## Privacy

Atlas collects no telemetry. It only uses the network after you agree:

- **Google Fonts.** Picking a font that isn't bundled asks once, then downloads it. The request sends the font name and your IP address to Google.
- **Image URLs.** For an image column with `http(s)` URLs, Atlas asks once per origin before fetching them.
- **Image files outside the workspace.** Atlas asks once before reading them.

## Limitations

- UMAP in the browser supports the Euclidean and cosine metrics.
- 3D has no hull outlines (it draws boxes instead), labels around the map, shapes or DataMapPlot export.
- The rows panel is available in 2D only.
- Cached neighbors are Euclidean. With the cosine metric, rows are searched again on each placement.
- Positron doesn't let extensions add items to the Variables pane, so Atlas opens from the Data Explorer toolbar or the Command Palette.

## Building from source

```sh
npm install && npm run build
npm run build:native -- --release            # optional: the Rust core
npm run package:target -- darwin-arm64       # or: npm run package (universal, numpy only)
```

[`CONTRIBUTING.md`](CONTRIBUTING.md) covers the code layout, the rules and the test suites.

## License

MIT. UMAP comes from [embedding-atlas](https://github.com/apple/embedding-atlas) (MIT), and rendering uses [deck.gl](https://deck.gl) (MIT).
