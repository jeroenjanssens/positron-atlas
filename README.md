# Positron Atlas

Positron Atlas is a [Positron](https://positron.posit.co) extension that lays out the rows of a DataFrame as a 2D or 3D map, so you can see which rows are similar. You can color, label, select, filter, annotate and export the map without leaving the editor.

![Atlas laying out Fashion-MNIST, coloring and labeling the clusters, and lasso-selecting the sneakers](docs/images/hero.gif)

**Full documentation:** [positron-atlas.jeroenjanssens.com](https://positron-atlas.jeroenjanssens.com)

## Install

1. Download the `.vsix` for your platform from [Releases](https://github.com/jeroenjanssens/positron-atlas/releases).
2. In Positron, run **Extensions: Install from VSIX…** and select the downloaded file.
3. Reload the window.

## Quick start

1. Open a DataFrame in the Data Explorer and click **Open in Atlas** (first button in the toolbar).
2. Or run **Atlas: Open DataFrame…** from the Command Palette.
3. No data at hand? **Atlas: Open example…** downloads MNIST, Fashion-MNIST or Forest Cover Type.

![The Open in Atlas button in the Data Explorer toolbar](docs/images/data-explorer.png)

## Requirements

- Positron 2026.10 or later.
- **Python:** Python ≥ 3.10 and `numpy`. Optional: `polars-umap` or `umap-learn` (kernel UMAP), `datamapplot` (DataMapPlot export), `narwhals >= 2.29` (pyarrow, DuckDB, lazy frames).
- **R:** `jsonlite` (≥ 1.8) required. Optional: `mirai` (≥ 2.0, background compute), `uwot` (kernel UMAP), `data.table`, `tibble`.
- Kernel and Positron must share a file system (local, Remote-SSH and Posit Workbench all work).

Release builds for darwin-arm64, darwin-x64, linux-x64, linux-arm64 and win32-x64 include the Rust core. On other platforms, or with `positronAtlas.nativeCore` off, placement uses numpy, which is 8–13× slower.

## Privacy

Atlas collects no telemetry. It uses the network only after you agree:

- **Google Fonts.** Picking a non-bundled font asks once, then downloads it (sends the font name and your IP to Google).
- **Image URLs.** An image column with `http(s)` URLs asks once per origin.
- **Image files outside the workspace.** Atlas asks once before reading them.

## Building from source

```sh
npm install && npm run build
npm run build:native -- --release            # optional: the Rust core
npm run package:target -- darwin-arm64       # or: npm run package (universal, numpy only)
```

[`CONTRIBUTING.md`](CONTRIBUTING.md) covers the code layout, the rules and the test suites.

## License

MIT. UMAP comes from [embedding-atlas](https://github.com/apple/embedding-atlas) (MIT), and rendering uses [deck.gl](https://deck.gl) (MIT).
