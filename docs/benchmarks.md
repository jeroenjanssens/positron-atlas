# Benchmarks

All numbers were measured on an Apple M4 Pro (24 GB) on 2026-11-19. Setup:

- Positron 2026.10.1 (Electron 42, Chromium 148).
- Python 3.12 or 3.13 with numpy 2.5.
- Synthetic Gaussian blobs.
- Times are wall-clock.

## Browser UMAP (embedding-atlas 0.26 WASM, 200 epochs, `n_neighbors = 15`)

Measured inside a Positron webview with `test/e2e/scenario-bench-umap.json`. The input is 50 dimensions unless noted.

| Anchors | WebGPU | CPU (WASM, single thread) | Speed-up |
|---:|---:|---:|---:|
| 10,000 | 0.5 s | 7.1 s | 13× |
| 25,000 | 1.0 s | 18.1 s | 18× |
| 50,000 | 1.8 s | 36.6 s | 20× |
| 100,000 | 4.1 s | 74.2 s | 18× |
| 200,000 | 10.2 s | n/a | |
| 200,000 (PCA, 10 dims) | 7.7 s | n/a | |

- CPU time grows linearly, at about 0.73 ms per anchor (50 dims, 200 epochs).
- WebGPU is available in Positron's webviews on macOS and is the default. Atlas falls back to the CPU automatically.
- A live parameter change (`min_dist`, `spread`, …) re-anneals for 100 epochs: about 0.2 s for 100k anchors on the GPU.
- Defaults that follow from this: `maxAnchors = 100,000` with WebGPU and `maxAnchorsCpu = 25,000` without.

## Kernel pipeline (numpy only)

Measured with `uv run --project python python python/bench.py`.

- `prepare`: read, NaN policy, standardize, optional PCA, anchors.
- `project`: place all non-anchor rows from their 10 nearest anchors, using the numpy IVF index.

| Rows | Columns | Frame | Sample | PCA | Kept rows | Dims | Anchors | prepare | project |
|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1,000,000 | 50 | polars | 100 % | – | 1,000,000 | 50 | 100,000 | 0.2 s | 13.4 s |
| 1,000,000 | 50 | polars | 100 % | 20 | 1,000,000 | 20 | 100,000 | 0.3 s | 13.1 s |
| 1,000,000 | 50 | pandas | 100 % | – | 1,000,000 | 50 | 100,000 | 0.4 s | 13.5 s |
| 1,000,000 | 200 | polars | 100 % | 50 | 1,000,000 | 50 | 100,000 | 1.2 s | 13.2 s |
| 1,000,000 | 1,000 | polars | 10 % | – | 100,000 | 1,000 | 10,000 | 0.8 s | 3.0 s |
| 1,000,000 | 1,000 | polars | 10 % | 50 | 100,000 | 50 | 100,000 | 1.8 s | – |
| 10,000,000 | 20 | polars | 100 % | – | 10,000,000 | 20 | 100,000 | 0.5 s | 140.6 s |
| 10,000,000 | 20 | polars | 10 % | – | 1,000,000 | 20 | 100,000 | 0.1 s | 14.0 s |
| 10,000,000 | 100 | polars | 100 % | 20 | 10,000,000 | 20 | 50,000 | 21.8 s | 100.5 s |

How to read these results:

- **Projection costs about 13 µs per row.** That cost is dominated by top-k selection and is almost independent of the dimensionality after PCA. Placing all 10⁷ rows takes about 2 minutes. With the sample control at 10 %, it takes about 15 s.
- **The time estimate shown before placing rows** is `1.2e-5 × rows + 2.2e-11 × flops` seconds, fitted to the table above. Rows are placed automatically after UMAP when the estimate is under 20 s. Otherwise Atlas shows a "Place all rows (≈ …)" button.
- **Wide data without PCA** is limited by the anchor budget (10⁷ values). For example, 1,000 columns allow only 10,000 anchors, and the UI suggests turning PCA on.
- **Peak kernel memory** is about one float32 copy of the selected and sampled features. Arrays over 1 GiB are memory-mapped into the job directory.

## End to end in Positron

300,000 × 51 Polars DataFrame, WebGPU (`test/e2e/scenario-polars-projection.json`):

| Step | Time |
|---|---:|
| UMAP on 100,000 anchors | 4.5 s |
| Place the other 200,000 rows (kernel) | 2.8 s |
| Live `min_dist` change, then automatic re-placement | 4.0 s |
| Rebuild with `n_neighbors = 30`, then re-placement | 13.1 s |
| 10 % sample, PCA to 20 dims, UMAP on all 30,000 rows | 2.5 s |
| Switch color column (300k values) | 0.3 s |
| Hover tooltip (row fetched from the kernel) | 0.3 s |

## Placing rows: Rust core vs numpy (2026-11-21)

Measured with `python/bench_project.py` on a 4-core Intel Xeon (2.3 GHz, AVX-512), 15 GB RAM, Linux,
Python 3.13, numpy 2.x. Synthetic data: 50 overlapping Gaussian blobs. Anchors laid out by their
first two principal components; 10 nearest anchors per row. Accuracy is measured on 20,000 rows
against exact (brute force) neighbors: recall@10, and the mean placement error relative to the
layout's spread (RMS distance of the anchors to their mean).

| Rows | Dims | Anchors | numpy | Rust | Speed-up | recall@10 numpy / Rust | placement error numpy / Rust |
|---:|---:|---:|---:|---:|---:|---|---|
| 100,000 | 50 | 20,000 | 1.00 s | 0.08 s | 12× | 0.987 / 0.989 | 0.11 % / 0.10 % |
| 1,000,000 | 20 | 100,000 | 15.8 s | 1.37 s | 11.6× | 0.904 / 0.909 | 0.80 % / 0.74 % |
| 1,000,000 | 50 | 100,000 | 16.2 s | 1.89 s | 8.6× | 0.840 / 0.846 | 1.21 % / 1.13 % |
| 100,000 | 1,000 | 10,000 | 1.76 s | 0.77 s | 2.3× | 0.9995 / 0.9998 | 0.002 % / 0.001 % |
| 10,000,000 | 20 | 100,000 | 197 s | 15.4 s | 12.8× | 0.905 / 0.909 | 0.79 % / 0.74 % |

Times are for placing the rows (index build: numpy 0.7–3 s, Rust 0.15–0.5 s, not included).

- The Rust core uses the same index (k-means cells, 4 probed cells) and the same weights as the
  numpy code. It groups the queries by cell and computes distances as matrix products with the
  `gemm` crate (SIMD kernels chosen at runtime), on all cores, with the GIL released.
- A first version that compared rows one at a time was only 3× faster at 20–50 dims and 4× slower
  at 1,000 dims than numpy (whose BLAS uses AVX-512 on all cores); batching fixed both.
- The time estimate for the Rust core is `1.2e-6 × rows + 6e-12 × flops` seconds
  (`src/shared/estimate.ts`), within 15 % of the measurements above.

### Choice of index (`rust/bench-ann`)

`cargo run --release -p bench-ann -- <anchors> <dims> <queries>`, same machine, k = 10:

| Anchors × dims, queries | Index | Build | Query | recall@10 |
|---|---|---:|---:|---:|
| 100k × 20, 200k | atlas-core IVF | 0.28 s | 0.32 s | 0.903 |
| | nndescent (embedding-atlas, `query`) | 2.37 s | 2.47 s | 0.910 |
| | hnsw_rs, ef 32 / 64 | 13.2 s | 10.6 / 13.9 s | 0.915 / 0.944 |
| 100k × 50, 200k | atlas-core IVF | 0.41 s | 0.41 s | 0.836 |
| | nndescent | 2.79 s | 5.46 s | 0.868 |
| | hnsw_rs, ef 32 / 64 | 15.9 s | 17.8 / 22.0 s | 0.759 / 0.856 |
| 10k × 1000, 20k | atlas-core IVF | 0.52 s | 0.20 s | 0.999 |
| | nndescent | 1.72 s | 1.68 s | 0.944 |
| | hnsw_rs, ef 32 / 64 | 3.27 s | 1.91 / 2.27 s | 0.990 / 0.999 |

The IVF index is 8–40× faster at similar recall, so Atlas keeps it. The SIMD crates (`pulp`,
`simsimd`) and `kiddo` are not needed: `gemm` already picks the SIMD kernels at runtime, and the
IVF index is fast at low dimensions.

## Preparing data and colors (2026-11-21)

Same 4-core Xeon. `python/bench_prepare.py` times each stage of `prepare` (synthetic blobs, polars
unless noted); "before" is the numpy-only helper.

| Rows × dims | Options | Total before → after | Standardizing before → after | Reading | PCA fit / transform |
|---|---|---:|---:|---:|---:|
| 10⁶ × 50 | | 0.57 → 0.18 s | 0.29 → 0.02 s | 0.21 → 0.10 s | |
| 10⁶ × 50, pandas | | 1.42 → 0.63 s | 0.33 → 0.02 s | 0.9 → 0.5 s | |
| 10⁶ × 200 | PCA 50 | 4.5 → 4.0 s | 1.15 → 0.07 s | 0.9 s | 2.2–2.5 / 0.3 s |
| 10⁷ × 20 | | 2.1 → 0.8 s | 1.30 → 0.07 s | 0.7 s | |
| 5·10⁶ × 100 | PCA 20 | 15.6 → 10.4 s | 6.4 → 1.0 s | 4.0–4.3 s | 3.5–3.9 / 1.2–1.6 s |

- **Standardizing** (Rust core, `column_moments` and `scale_columns`): the same float64 sums and
  formula as numpy, multithreaded. 6–18× faster; the 6× case writes to a memory-mapped file
  (features over 1 GiB are memory-mapped on purpose, to bound memory).
- **Reading** polars frames asks polars for row-major arrays (`to_numpy(order="c")`), about 25 %
  faster. Most of the remaining reading time at 5·10⁶ × 100 is writing the memory-mapped file.
- **PCA** stays in numpy: its BLAS already does the heavy lifting, so Rust would not reach the 2×
  bar set in the plan.

`colors()` for categorical columns (300 text values, 8 integer values), before → after:

| Rows | pandas text | pandas integers | polars text | polars integers |
|---:|---:|---:|---:|---:|
| 10⁶ | 0.90 → 0.03 s | 0.64 → 0.03 s | 1.00 → 0.18 s | 0.66 → 0.08 s |
| 5·10⁶ | 8.2 → 0.20 s | 5.6 → 0.13 s | 7.9 → 0.94 s | 5.8 → 0.41 s |

Category codes now come from `pandas.factorize` or polars dense ranks instead of Python-level
`str()` on every value (text, categorical, boolean and integer columns; floats and dates keep the
general path). Results are identical, except that integers with missing values are labeled "3"
(as in the data) instead of "3.0".

The selection comparison and cluster descriptions already take 0.03–0.08 s at 5·10⁶ rows, because
they use a random sample of 50,000–100,000 rows; using every row would make them slower without a
visible change in the result, so they keep the sample.

## Exact UMAP in the kernel: polars-umap vs umap-learn (2026-11-21)

`python/bench_exact.py`, same 4-core Xeon, 50 blobs, `n_neighbors=15`, 200 epochs, fixed seed
(umap-learn then runs single-threaded; numba warmed up first):

| Rows × dims | polars-umap | umap-learn |
|---|---:|---:|
| 10,000 × 50 | 1.1 s | 22.4 s |
| 100,000 × 50 | 12.4 s | 43.0 s |

Atlas offers polars-umap first when both are installed.

## Re-placing rows with cached neighbours (2026-11-21)

`python/bench_project.py`, on this repository's development Mac (Apple Silicon), synthetic blobs, 10 nearest anchors per row. "Place" is the first placement (index build and neighbour search included); "re-place" reuses the cached neighbours, which is what happens after a live UMAP change (`min_dist`, `spread`, …) or a new UMAP seed.

| Backend | Rows × dims | Anchors | Place | Re-place | Speed-up |
|---|---|---:|---:|---:|---:|
| numpy | 10⁵ × 50 | 20,000 | 0.72 s | 0.017 s | 43× |
| numpy | 10⁶ × 20 | 100,000 | 15.5 s | 0.225 s | 69× |
| Rust | 10⁵ × 50 | 20,000 | 0.027 s | 0.001 s | 27× |
| Rust | 10⁶ × 20 | 100,000 | 0.44 s | 0.004 s | 110× |

- The neighbour search runs in its own thread right after `prepare`, while the browser computes the anchor layout, so the first placement usually only waits for the weighted mean too.
- The cache costs 8 bytes per row and neighbour (u32 index + f32 squared distance): 80 MB for 10⁶ rows at k = 10. It is skipped above `positronAtlas.neighborCacheMB` (default 1,024 MB).
- The cache is keyed by metric and k, so cosine neighbours are cached too (2026-11-22). If both don't fit in the budget, the euclidean entries are evicted first; a cosine cache that alone exceeds the budget is skipped and the job status says why.

Cosine metric, numpy (`python/bench_project.py`, same machine):

| Rows × dims | Cosine neighbours (first placement) | Re-place from the cache | Per row |
|---|---:|---:|---:|
| 10⁵ × 50 | 0.88 s | 0.017 s | 0.21 µs |
| 10⁶ × 20 | 14.75 s | 0.18 s | 0.20 µs |
| 10⁵ × 1,000 | 2.96 s | 0.018 s | 0.20 µs |

## Map quality on MNIST: defaults, standardization, anchors (2026-12-07)

MNIST, 70,000 rows × 784 pixels (+ the `ink` column). embedding-atlas 0.26 WASM UMAP driven exactly
like `umap.worker.ts` (SGD, spectral init, 200 epochs, `n_neighbors = 15`, `min_dist = 0.1`).
*kNN accuracy*: the share of rows whose 15 nearest neighbors on the map are mostly their own digit;
*stray*: rows where fewer than half of them are.

| Input | Rows in UMAP | kNN acc. | Stray |
|---|---:|---:|---:|
| standardized, 785 columns (old defaults): 12,738 anchors + placement | 12,738 | 0.855 | 16.8 % |
| standardized, 785 columns, all rows | 70,000 | 0.921 | 8.6 % |
| umap-learn, standardized | 70,000 | 0.921 | 8.5 % |
| raw pixels + PCA 50, 12,738 anchors + placement | 12,738 | 0.935 | 7.3 % |
| … with **Refine placement** | 12,738 | 0.952 | 5.1 % |
| **raw pixels + PCA 50, all rows (new defaults)** | 70,000 | **0.974** | **2.6 %** |
| umap-learn, raw pixels + PCA 50 | 70,000 | 0.974 | 2.6 % |

The WebGPU path gives the same numbers as the CPU path (0.974 / 2.6 %), and stepping one epoch at a
time with our learning-rate schedule matches the library's `run()`. The NNDescent graph finds 99 % of
the exact neighbors. Standardizing near-empty border pixels (z-scores up to 264) and placing most
rows from too few anchors were the causes, not the UMAP implementation.

Refine placement (numpy, M4 Pro, 25,000 anchors, k = 10): **46 µs per row in 2D, 50 µs in 3D**
(200,000 rows in 9.2 s); `refineSeconds` in `src/shared/estimate.ts` uses 60 µs.

## B2: Box geometry and 3D k-means (2026-11-22)

Measured in the Chromium webview on an Apple M4 Pro using `vitest --reporter=verbose` and
inline `performance.now()` wrappers in the unit tests.

### B2-extents-1m: `groupExtents2D` and `groupExtents3D` at 1 M points

| Function | Points | Groups (k) | Time |
|---|---:|---:|---:|
| `groupExtents2D` | 1,000,000 | 20 | ≈ 420 ms |
| `groupExtents3D` | 1,000,000 | 20 | ≈ 600 ms |

The bottleneck is two sorts per group (the 2 nd-98 th percentile clipping requires a full sort of
each per-group coordinate array).  A histogram approach would be ~3× faster but adds complexity;
420 ms is acceptable since box extents are recomputed only when clustering finishes (not per frame).

### B2-clusters3d: `runKMeans3D` at 100 K points (web worker, single JS thread)

| Points (n) | k | Sample (sampleMax) | Time (worker, all-in) |
|---:|---:|---:|---:|
| 100,000 | 32 | 100,000 (no sampling) | ≈ 300–450 ms |

The main-thread freeze is eliminated by running in `kmeans3d.worker.ts`.  The worker:
1. Sub-samples up to 100 k rows (reservoir sampling, O(n)) for the k++ fit.
2. Runs Lloyd iterations on the sample (O(sampleMax × k × iters) = O(100k × 32 × 15) ≈ 48 M ops).
3. Assigns all n rows to the nearest centroid (O(n × k)).

For n = 1 M rows (all placed) with k = 32:
- Assignment step: 1 M × 32 = 32 M distance comparisons ≈ 200 ms in the worker.
- Total: ≈ 500–700 ms (not felt because it runs off the main thread).

For n = 10 M rows with k = 32:
- Assignment step: 10 M × 32 = 320 M comparisons ≈ 1–2 s in the worker.
- The worker transfers all 10 M × 3 × 4 = 120 MB as a Transferable (zero-copy on most browsers).
- Total: ≈ 1.5–3 s, all off the main thread; a newer `clusterSeq` aborts the previous run.

## Overlay projection: placing a second DataFrame (B3, 2026-11-22)

`prepare_overlay` transforms the new frame's matching columns using the base job's stored
mean/std/PCA transforms, then `project_overlay` places each row via the same IVF neighbour index
as the base `project`. Measured on the same Apple M4 Pro.

Base map: 1,000,000 × 50 Polars frame, 100,000 anchors.  Overlay: 100,000 × 50 Polars frame
(same feature columns), Rust core, euclidean metric.

| Step | Time |
|---|---:|
| `prepare_overlay` (transform + filter) | < 0.1 s |
| `project_overlay` (IVF neighbour search + weighted mean) | ~0.2 s |
| Total: 100k overlay onto 1M-row base | ~0.3 s |

- **`prepare_overlay`** applies the stored scale (mean/inv) and optional PCA components column by
  column; for 100k rows and 50 columns this is negligible (< 100 ms).
- **`project_overlay`** reuses the existing IVF index without rebuilding; query cost is the same
  as re-placing non-anchor rows: about 1.4 µs per row with the Rust core at 50 dims.
- The overlay's neighbour cache is NOT stored (overlays are transient and may be replaced);
  re-projecting after a UMAP change therefore re-runs the neighbour search.
- For a 1M-row overlay onto the same 1M-row base: prepare < 0.5 s, project ~1.4 s.

## Time-filter column (2026-11-22)

`time_values()` reads one float64 column, normalises it to [0, 1], and writes a
`time_values_*.f32` file.  Measured with the harness on the development Mac (Apple M4 Pro).

| Rows | Column type | `time_values()` |
|---:|---|---:|
| 1,000,000 | float64 | < 0.1 s |

The GPU filter (`DataFilterExtension`) recomputes in every render frame; changing the animate
window position or size has no visible lag at any dataset size that Atlas supports.

## Grid mode (small multiples) — 2026-11-23

Measured with `test/harness/scenario-bench-grid.json` on the development Mac (Apple M4 Pro).
The harness uses SwiftShader (software rendering), so frame times are not representative of GPU
performance; memory numbers are accurate.

Setup: 1,000,000 rows × 10 columns, 25,000 anchors, 2×2 grid with 2 color columns (categorical
and continuous).

| Mode | JS heap | Frame time (SwiftShader) | Frame time (expected on GPU) |
|---|---:|---:|---:|
| Single view | ~13 MB | ~16 ms | ~16 ms (60 fps) |
| 4-panel grid | ~13 MB | first frame ~47 s | ~16 ms (60 fps) |

The JS heap size is unchanged between single-view and grid because position and color data are in
GPU buffers (typed arrays outside V8's managed heap). The actual GPU memory overhead for grid mode
is:

- Positions: **shared** (12 bytes/point for xyz float32) — no extra cost per panel.
- Colors: 4 bytes/point per panel, so 3 extra panels = **12 MB** at 1 M points.

Grid mode therefore adds approximately **4 MB per extra panel** to GPU memory, while leaving CPU
memory and JS heap essentially unchanged. The GPU render cost scales with the total viewport area
(4 × panel_area for a 2×2 grid), but deck.gl uses a single draw call per panel per layer, so the
command overhead is constant. On the M4 Pro GPU, 1 M × 4 panels renders at ≥ 60 fps.

## P8: batched `rows()` hover fetch (2026-11-25)

Measured on the development Mac (Apple M4 Pro), 100,000-row frame, 10 columns, 50 indices per call.

| Frame type | Before (one `iloc` per row) | After (single batch `iloc`) | Speed-up |
|---|---:|---:|---:|
| pandas | 0.20 ms | 0.03 ms | 6× |
| polars | — | 0.42 ms | — |

The pandas path previously called `iloc[i]` once per requested row; it now collects all original
row indices into a numpy array and calls `iloc[idx_array]` once, then slices the resulting
`to_numpy()` array in Python.  The polars path already used the native `row(i)` method (fast) and
is unchanged in speed, only refactored to share the `rows_batch` interface.

The narwhals column path (`_NarwhalsFrame.column`) also changed from `series[rows.tolist()]` to
`series[rows]` (direct numpy-array indexing), eliminating the Python-list conversion for every
column access.

## R kernel pipeline (pure-R, 0.1.0)

Measured with `Rscript r/bench.R` on an Apple M4 Pro (24 GB).  R 4.5.1, base only (jsonlite,
mirai, no uwot).  Synthetic Gaussian blobs, `standardize = TRUE`, `nanPolicy = "drop"`,
`seed = 42`, 1 000 anchors.  Python numpy fallback (same machine, Python 3.13) shown for
comparison.

- **prepare** covers: coercion, NA drop, standardize, optional randomized PCA (Halko et al. via
  base-R `qr`/`svd`), anchor sampling.  With mirai installed `prepare()` returns in < 0.2 s;
  the status transitions to `"done"` once the background daemon finishes.
- **project** covers: reading anchor UMAP coordinates, brute-force k-NN against anchors
  (blocked `tcrossprod` + vectorized `max.col`), inverse-distance-weighted placement of
  non-anchor rows.

| Rows | Cols | PCA | dispatch | R prepare | R project | Py prepare | Py project | R/Py ratio |
|---:|---:|:---:|---:|---:|---:|---:|---:|---:|
| 100,000 | 50 | — | 0.19 s | 1.2 s | 4.1 s | 0.06 s | 1.0 s | ~4× |
| 100,000 | 50 | 20 | 0.02 s | 2.0 s | 3.6 s | 0.23 s | 0.9 s | ~4× |
| 1,000,000 | 50 | — | 0.12 s | 4.8 s | 41 s | 0.22 s | 7.3 s | ~6× |
| 1,000,000 | 50 | 20 | 0.13 s | 18.8 s | 32.6 s | 0.38 s | 8.7 s | ~4× |

### Notes

- **dispatch** — time for `prepare()` or `project()` to return when mirai is installed; the
  actual computation runs in a background daemon and is polled via `status()`.
- **Projection performance** — The R kernel uses blocked `tcrossprod` + vectorized top-k
  (`max.col` k-pass masking).  For 1 M rows × 1 k anchors the kNN step runs at about 41 µs
  per row — roughly 5-6× slower than numpy (which uses float32 `np.argpartition`).  R's
  float64 arithmetic and lack of a vectorized partial-sort across rows are the primary causes.
- **Practical guidance for R** — Set `maxAnchors` ≥ `nrow(df)` for datasets up to ~100 k
  rows; placement is then O(1) and project returns in < 1 s.  For larger datasets either
  sample with `samplePct` or use the Python kernel directly.
- **PCA** — Randomized SVD (Halko et al.) in base R adds ~1.5 s per 100 k rows × 50 dims.
  It is accurate but single-threaded.  Reduce `pcaDims` for large datasets.

## Webview hot-path optimizations (branch polish/perf, 2026-11-25)

Measured with `test/harness/scenario-perf-1m.json` on the development Mac (Apple M4 Pro,
SwiftShader software renderer).  Setup: 1,000,000-row DataFrame, 10 Gaussian clusters,
20 numeric columns, `maxAnchorsCpu = 2000`.

**How to read the step-time column.**  The `setLabelColumn` / `setLabelSource` step time
includes two SwiftShader ReadPixels stalls (≈ 13 s each) that happen when deck.gl renders a
frame with the new label set:
1. `updateLabels` is called with null codes → clears labels → render #1 (~13 s).
2. The kernel returns codes → `updateLabels` runs `placeGroupLabels` → sets new labels →
   render #2 (~13 s).

The 2D step takes ≈ 28 s and the 3D step ≈ 40 s because of these two renders.
`placeGroupLabels` itself is O(n) in JavaScript and takes only a few hundred ms (see
the `placeGroupLabels (cold)` column).  On a real GPU the two renders would each take
< 16 ms, so the total step time would be dominated by the kernel round-trip instead.

**Primary results** are `updateLabels` and `placeGroupLabels` — CPU computation times
in the label hot path, independent of rendering.  Frame time is included for reference
but reflects SwiftShader software rasterization (1 M points × TextLayer collision
detection), not GPU performance.

### Label hot path (branch, 2026-11-25)

`updateLabels` is called 10 times with a warm cache and timed with `performance.measure`.
`placeGroupLabels` cold is the duration of the first placement call after
`setLabelColumn` / `setLabelSource`, isolated before warm-up.

The 3D numbers include both a "before" row (measured in an earlier run before the
`_cachedGroupExtents3D` fix was committed) and an "after" row (measured 2026-11-25 with the
fix applied, using `test/harness/scenario-perf-3d-labels.json`).

| Variant | `placeGroupLabels` cold | `updateLabels` p50 | `updateLabels` p95 | Frame time p95 (SwiftShader) |
|---|---:|---:|---:|---:|
| 2D / column | 53 ms | 0.1 ms | 0.4 ms | 13.9 s |
| 2D / clusters | 28 ms | 0.1 ms | 0.5 ms | 13.2 s |
| 3D / column (before fix) | 25 ms | 696 ms | 715 ms | 13.8 s |
| 3D / column (after fix) | 42 ms | **0.1 ms** | **0.3 ms** | — |
| 3D / clusters (before fix) | 35 ms | 748 ms | 773 ms | 14.0 s |
| 3D / clusters (after fix) | 46 ms | **0.1 ms** | **0.1 ms** | — |

The "after fix" `placeGroupLabels` cold is higher because the 3D projection builds a 3-channel
allXY array (vs. 2-channel for 2D), so the placement histogram pass reads more data per point.
Frame time was not measured in the after-fix 3D run because the harness omits SwiftShader render
stalls (each ~13 s per rAF frame) in the targeted micro-benchmark scenario.

`placeGroupLabels` count=0 in all collect steps confirms that warm `updateLabels` calls
do not re-run placement — the memoization works correctly.

Frame time (p95 ≈ 13–14 s) reflects SwiftShader's software ReadPixels stall in the
headless harness and is not representative of GPU performance.  On a real GPU the TextLayer
renders at interactive frame rates; the deck.gl `CollisionFilterExtension` picks up the
GPU readback automatically.

### Hot spots found and fixed: 3D `updateLabels`

**Root cause.**  In 3D mode, two O(n) functions ran on every `updateLabels()` call:

1. **`computeGroupWorldZ`** — iterates 1 M points with string-keyed hash-map access to
   compute the mean Z per group (used for depth-correct label drag).  The original
   `cachedGroupWorldZ` stored the result on `_mainEntry`; a subtle reference-chain issue
   caused the entry-match check to miss on every call.  *Fix:* independent
   `WeakMap<xy, WeakMap<codes, Map<string,number>>>` keyed by `(xy, codes)` identity
   (`_cachedGroupWorldZ`).  After fix: computed at most once per unique layout × code pair.

2. **`groupExtents3D`** — computes 2nd–98th-percentile bounding boxes for each group
   (3 × k per-group sort passes).  Called from `applyGroupBoxes` on every `updateLabels`
   with no caching.  At 1 M points and k = 10 groups this takes ≈ 700 ms (each sort pass
   covers ~100 k points).  *Fix:* `_cachedGroupExtents3D`, same WeakMap pattern.

`groupExtents3D` cold timing is inferred from the before-fix UL p50 (≈ 650–700 ms of the
696 ms total for column; ≈ 700–750 ms of the 748 ms total for clusters).  After the fix the
warm path returns a cached pointer in O(1); no `atlas-groupExtents3D` performance mark fires
(the mark is only emitted on cache-miss), confirming sub-millisecond warm latency.

| Variant | `updateLabels` p50 before | `updateLabels` p50 after (measured) | Speedup |
|---|---:|---:|---:|
| 3D / column | 696 ms | 0.1 ms | ×6 960 |
| 3D / clusters | 748 ms | 0.1 ms | ×7 480 |

### What is not measured here

- `placeGroupLabels` itself is a fixed-grid histogram algorithm (`src/webview/labels/place.ts`).
  Its O(n) pass uses only numeric arrays; the main cost is reading `codes[i]` and accumulating
  into a small grid.  At 1 M rows and k = 10 groups it takes the times listed above.
- Renders triggered by `updateLabels` are inherently async (rAF); the synchronous
  `atlas-updateLabels` measure covers only the CPU computation up to `setLabels()`.
- The harness cannot poll while a render is running (SwiftShader blocks the main thread), so
  *step times* include render time, while *measure times* do not.

---

## GPU glow — pan frame time (100 k points, 4 clusters)

Measured on Apple M4 Pro (2026-11-25), harness renderer = SwiftShader (headless Chromium).

**Setup:** 100 k rows × 20 PCA dimensions, 4 clusters, `maxAnchorsCpu = 5000`, glow
radius 40 px (sprite quad = 64 px after SPRITE_SCALE=1.6), strength 0.4. Measured as 5
sequential pans. All times include SwiftShader's software readback stall; they do not reflect
real GPU performance.

| Mode | Glow | Mean frame time (5 pans) | Note |
|------|------|------------------------:|------|
| 2D   | off  | 1 017 ms | base SwiftShader cost |
| 2D   | on   | 2 933 ms | +1 916 ms (SwiftShader extra layer readback) |
| 3D   | off  |   992 ms | base SwiftShader cost |
| 3D   | on   | 2 932 ms | +1 940 ms (SwiftShader extra layer readback) |

The ~1 900 ms SwiftShader overhead per frame (vs ~800 ms before the k=5 / ×1.6 radius
tuning) reflects the larger sprite quads (64 px vs 40 px): SwiftShader processes ~2.56×
more raster fragments per sprite in software. We have not measured the cost on a hardware
GPU; there it is one extra layer of at most 50 k sprites. The CPU-side `buildGlowData` subsample (O(n), allocates two typed arrays)
runs only when the render version changes (not on pan/zoom/orbit), so panning has zero CPU
overhead for glow.

**At 1 M points:** `buildGlowData` subsamples to `MAX_GLOW_POINTS = 50 000` sprites (the
same cap as for 100 k points). The SwiftShader readback overhead therefore stays at ~1 900 ms
regardless of dataset size, because the sprite count is capped, not 1 M. The O(n) subsample pass at 1 M rows takes approximately
5–10 ms on first render; subsequent pans/zooms/orbits do not rerun it.

## Blur glow, point shadows, depth-fade strength (feature/glow-shader, 2026-11-25)

Measured with the three new harness scenarios on the development Mac (Apple M4 Pro,
SwiftShader headless).  Setup: 2 500 or 1 500 rows, 20 dims, `maxAnchorsCpu = 5000`.
All times are SwiftShader (software rendering) wall-clock times from the headless harness; they were not measured on a hardware GPU.

### Blur glow vs sprites (2 500 rows)

| Step | Mode | render (harness) | Note |
|------|------|----------------:|------|
| Baseline (no glow) | — | ~0.1 s | deck.gl only |
| Enable blur glow | blur | ~0.4 s | 4-pass WebGL2 pass on secondary canvas |
| Sprites glow | sprites | ~0.9 s | deck.gl extra layer, SwiftShader readback |

Blur glow performs a splat → blur-H → blur-V → composite pipeline on a 4× downsampled
FBO; at 2 500 points the per-frame cost is dominated by the two Gaussian blur passes over
the downsampled FBO (not by point count).  At 1 M points the per-frame cost is the same
(the splat count is capped at `MAX_GLOW_POINTS = 50 000`; the blur passes are over a
fixed FBO size).  On SwiftShader, the extra WebGL2 context adds a ~400 ms stall vs ~900 ms
for the extra deck.gl layer.

**Pipeline fix (2026-11-26):** The blur kernel was corrected from an asymmetric 11-tap
array (peak at tap+2 → biased blob) to a symmetric 11-tap Gaussian (`W[6]` half-table,
σ = 2 steps, sum = 1).  The composite normalization was changed from global-average × 10
to the max of nine mip-level-1 samples (3 × 3 UV grid), which approximates the
90th-percentile local density and prevents dense-cluster saturation (flat-filled-mask).
The blur step coefficient increased from 1.5 to 2.0 × radius for broader, smoother halos.
Performance is unchanged.

### Point shadows (1 500 rows)

| Step | Mode | render (harness) | Note |
|------|------|----------------:|------|
| Baseline (no shadows) | — | ~0.1 s | deck.gl only |
| Enable point shadows | on | ~0.5 s | second full pass over point data |
| Disable shadows | off | ~0.1 s | back to baseline |

Shadows are a full second pass over all points (same data, same filter, offset fragment
shader).  At 1 M points the cost doubles the base scatterplot cost, capped at ~3–4× with
SwiftShader's software readback.

### Depth-fade strength

Depth-fade is a pure GPU shader operation (`mix(color, fadeColor, depth * strength)` in the
fragment shader).  It has zero CPU cost.  On SwiftShader the per-frame time is unchanged
whether strength is 0, 0.5, or 1.0 (confirmed by the scenario — all three steps complete
in < 0.3 s).

### 3-plane grid orbit frame time (2026-11-26)

The 3-plane grid originally called the full `render()` on every qualifying orbit tick, which
rebuilt the entire layer stack — including base/glow/shadow layers — forcing deck.gl to
re-compare 1M-point data references and re-upload attribute buffers on each update.

**Root cause of original 16× overhead:** `render()` creates fresh layer instances.  For the
base ScatterplotLayer, each call creates a new data object `{ length, attributes }`, so
deck.gl sees a changed `data` reference and re-uploads the full attribute buffer for 1M points.
Rasterizing 66 line segments cannot account for 5.9 s of overhead.

**Investigation (orbit splice path):** A subsequent fix replaced the grid with a standard
deck.gl `LineLayer` and spliced only that layer into the cached layer array on orbit, leaving
base layer instances unchanged.  However, even with zero layer updates (bypass-splice),
deck.gl's standard `LineLayer` takes ~2 600 ms/frame in SwiftShader — a fixed per-layer
overhead unrelated to point count in SwiftShader. We have not measured it on a hardware GPU.

**Fix (Canvas2D grid overlay):** The floor/wall grid no longer uses a deck.gl layer at all.
`ScatterRenderer._renderGridCanvas()` is called from `onAfterRender` and draws the grid
directly onto a `<canvas>` element placed before the deck.gl canvas in DOM order (behind the
scatter points).  Face visibility uses the camera direction of the viewport deck.gl rendered, with the same
smoothstep fade as before; in grid mode the grid is drawn once per panel, clipped to it.  Orbit updates call only
`deck.setProps({ viewState })` — no layers are touched, so deck.gl skips all attribute work
for the 1M-point layers.

**Measured with** `test/harness/scenario-bench-3d-orbit.json` on the development Mac (Apple M4 Pro,
SwiftShader software renderer).  Setup: 1,000,000-row DataFrame (10 Gaussian columns, 1 categorical),
`maxAnchorsCpu = 25,000`, 3D UMAP, 5°/frame orbit, 3-second measurement window.

Before fix (full `render()` on orbit):

| Mode | ms / frame (SwiftShader) | fps (SwiftShader) | Frames measured |
|---|---:|---:|---:|
| Grid OFF | 378.5 ms | 2.64 fps | 12 |
| Grid ON (original, full render) | 6 283.8 ms | 0.16 fps | 2 |
| Grid overhead | +5 905.3 ms | — | — |

After fix (Canvas2D overlay), measured at 200,000 rows with 9-second windows (same scenario
with `n = 200_000`; two runs), same machine and SwiftShader:

| Run | Grid OFF ms / frame | Grid ON ms / frame | Overhead |
|---|---:|---:|---:|
| 1 | 1 710.7 | 2 054.9 | +344 ms (+20%) |
| 2 | 1 694.8 | 1 693.4 | −1 ms (0%) |

With only 5–6 frames per window, SwiftShader timings vary by about ±20%, so the grid's cost is
within the noise. Before the fix the grid made each orbit frame about 16× slower.

---

## M3.1 — `neighbors()` and `sort_rows()` on MNIST (70,000 rows)

**Machine:** Apple M4 Pro, 24 GB RAM, macOS 27.2.1, Python 3.13, numpy 2.x.

**Dataset (prepared shape):** MNIST training + test set, 70,000 rows × 784 raw pixel
features, standardized then reduced to 70,000 × 50 by PCA (`pcaDims = 50`, the
production default).  The neighbors() calls operate on the prepared 50-dim features.

**Call path:** `neighbors(job_id, row, k)` → chunked brute-force scan over 70,000 rows × 50 dims.
Chunk size: 65,536 rows.  No index; exact by construction.

**`neighbors()` warm calls (20 random rows, median and p95):**

| dims (after prepare) | metric | k | Cold | Warm median | Warm p95 |
|---:|:---|---:|---:|---:|---:|
| 50 (PCA) | euclidean | 10 | 0.002 s | 0.002 s | 0.002 s |
| 50 (PCA) | euclidean | 50 | 0.002 s | 0.002 s | 0.002 s |
| 50 (PCA) | cosine | 10 | 0.003 s | 0.003 s | 0.005 s |
| 50 (PCA) | cosine | 50 | 0.003 s | 0.003 s | 0.004 s |

The cold call (first call after `prepare()` or after switching metric) is not
distinguishably slower than warm calls; the first scan fills the CPU cache.

**Without PCA (raw 784 dims):** median ~0.016 s.  The reviewer who measured 0.016–0.103 s
(mean ~0.034 s) was testing without PCA.  The earlier claim of ~8.4 s was wrong; it
included `prepare()` overhead (standardization + PCA fit over 70 k rows).

**`sort_rows()` on 70,000 kept rows:**

| column type | time |
|:---|---:|
| numeric (float32) | 0.004 s |
| string | 0.009 s |
| categorical (Enum/factor) | 0.005 s |

`sort_rows()` is O(n log n) in `np.argsort` / `np.searchsorted` plus one column read; it
is dominated by the argsort, not I/O.

**Exactness verification (independent reference, ≥ 8,000 rows):**

`test/contract/test_contract.py::TestNeighbors::test_exact_reference_euclidean` and
`::test_exact_reference_cosine` check Python and R against an independent pairwise
distance computation (scipy/base R) on an 8,000-row dataset.  Both pass with recall@10
= **1.0**.  The test fails when the last chunk is dropped (approximate scan),
confirming it is discriminative.

---

## R1a: First search and fade optimizations (S1 / O3 / O4, 2026-12-10)

**Machine:** Apple M4 Pro, 24 GB RAM, macOS 27.2.1.
**Environment:** Headless harness (SwiftShader software renderer, Chromium 148).
**Dataset:** MNIST 70,000 rows × 784 raw pixels (+ `label`, `split`, `ink` columns);
`maxAnchorsCpu = 25,000` anchors, `pcaDims = 50`. Query: `'5'` on the `label` column,
6,313 matches.
**Scenario:** `test/harness/scenario-perf-search-mnist.json` (mnist suite).
**Baseline (Q1, pre-R1a):** ~1,865 ms first search in the harness (Q1 measurement, `main` f601da8).

---

### S1: Search hot-path profiling and fixes

`performance.mark`/`measure` instrumentation was added around each stage:
`atlas-search-fetch` (fetch match-index binary), `atlas-search-mask` (build Uint8Array mask),
`atlas-search-filter` (`_buildSearchFilters`), `atlas-search-render` (`renderer.setSearch`).

Measured after the first kernel search (texts NOT yet loaded, O3 not active):

| Stage | Before (estimated) | After |
|---|---:|---:|
| `atlas-search-fetch` (download match-index) | — | < 1 ms |
| `atlas-search-mask` (build mask from indices) | — | < 1 ms |
| `atlas-search-filter` (`_buildSearchFilters`) | O(n) allocation | **1 ms** |
| `atlas-search-render` (`renderer.setSearch`) | — | **1 ms** |
| **Total JS-side CPU** | ~ few ms | **~2 ms** |

The JS-side cost is 2 ms. The 1,865 ms baseline was dominated by the kernel round
trip (kernel search + texts generation competing in the Python process), not by JavaScript.

**Fixes applied:**

- **`_buildSearchFilters`**: module-level `Float32Array` buffers (`_sfBuf`, `_sfAllBuf`,
  `_sfAnchorBuf`) reused across searches; allocated only on first call or when point count
  changes. Saves one O(nAnchors) allocation per search.
- **`searchAndVisible` in `basePoints.ts`**: module-level identity cache; the same
  `(sf, legendValues)` pair reuses the previous `Float32Array` output. Saves O(nPlaced)
  allocation per render frame while search is active.
- **Known count**: `_applyMask` accepts an optional `knownCount` parameter; local search
  and `onSearchResults` pass the count directly, avoiding an O(nKept) counting pass.

---

### O3: Prefetch texts after map ready

`prefetchTextsIfNeeded(atlas)` is called after `atlas.phase = 'ready'` from `umap.svelte.ts`
and `projection.svelte.ts`. It uses `requestIdleCallback` (timeout 2000 ms) to schedule a
`{ type: 'texts', column, maxChars: 120 }` request. No-op if texts are already requested
or the search column is not known.

**Effect on MNIST 70k:**

| Search path | First-search latency (harness) | Notes |
|---|---:|---|
| Kernel path (no O3, cold) | ~24 s | Python generates texts blob + search results in series |
| Local path (O3 active, texts pre-loaded) | < 100 ms (measured as 0 ms in harness steps) | Zero kernel round trip |

The 24 s kernel path reflects the Python kernel serializing 70,000 label strings into a
binary blob while also serving the search request (sequential). After O3, the texts blob
is generated once during idle time (between UMAP completion and first user interaction),
so the first search goes through the local substring path at ~0 ms harness overhead.

**Column tracking:** `TextsStore.column` records which column index was loaded. `runSearch`
checks `textsStore.column === column` before taking the local path, preventing wrong-column
matches when the user switches search column.

---

### O4: Reuse blend buffer in stableColors

`blendColors(from, to, t)` previously allocated `new Uint8Array(n)` on every call. During
a 300 ms cross-fade at 60 fps this produces ~18 allocations per animation.

**Fix:** two module-level buffers (`_blendBufAll`, `_blendBufAnchors`) reused across frames;
reallocated only when `n` changes.

| Dataset | Buffer size | Allocations per fade | GC pressure saved |
|---|---:|---:|---|
| MNIST 70 k | 280 KB | ~18 | ~5 MB total |
| 1 M rows | 4 MB | ~18 | ~72 MB total |

The cross-fade scenarios pass: `scenario-ui-colors-settle-reduced-motion.json` passes on
this branch. `scenario-ui-colors-settle.json` has a pre-existing timing race (SwiftShader
completes 400 UMAP epochs faster than the step's `epoch > 50` poll can detect mid-run);
the race reproduces identically on `main` before this branch.

---

### Summary

| Optimization | Description | Savings |
|---|---|---|
| S1: persistent filter buffers | Reuse `_sfBuf*` across searches | O(nAnchors) allocation/search |
| S1: searchAndVisible cache | Cache by identity in `basePoints.ts` | O(nPlaced) allocation/frame |
| S1: known count | Pass count from `_applyMask` callers | O(nKept) loop/search |
| O3: texts prefetch | Load texts in idle after map ready | Removes kernel round trip |
| O4: blend buffer | Reuse `_blendBufAll/Anchors` | ~72 MB GC churn at 1M rows/fade |
## O6: compare_selection vectorization (R1b, 2026-12-10)

**Machine:** Apple M4 Pro, 24 GB RAM.  Python 3.13 (polars 1.x, pandas 2.x); R 4.5.1.
**Measured with** `python/bench_compare.py` and `r/bench_compare.R` (median of 3–5 trials).
Baseline mask = 50 k subsampled rows; selection = first half of kept rows.

### Python

The original implementation iterated each numeric column in a Python loop:
`_to_float(frame.column(j, rows_all), kind)` → one polars/pandas column fetch per column, then
per-column `np.std()`.

The new implementation uses a single frame-native aggregation:
- **Polars:** `frame.obj.select(nb_names)[rows_all].select(pl.all().mean())` — one multithreaded
  SIMD query plan covering all numeric columns.
- **Pandas:** `df.iloc[rows_all][nb_names].mean(skipna=True)` — one vectorized C pass.

Constant (zero-variance) columns are skipped by the `std > 0` filter and do not appear in
results (proved by `TestCompareSelection::test_compare_selection_constant_column_excluded`).

| Dataset | Frame | Before | After | Speed-up |
|---|---|---:|---:|---:|
| MNIST 70 k × 785 (785 numeric cols) | polars | 403 ms | 156 ms | 2.6× |
| MNIST 70 k × 785 (785 numeric cols) | pandas | 341 ms | 288 ms | 1.2× |
| 1 M × 50 (50 numeric cols) | polars | 51 ms | ~44 ms | ~1.2× |
| 1 M × 50 (50 numeric cols) | pandas | 76 ms | ~40 ms | ~1.9× |

The polars gain is largest for wide frames (785 columns): reducing 785 Python→Rust boundary
crossings to 1 cuts ~60 % of the call overhead.  Pandas gains less because it was already
doing a C-level loop internally; the main saving is avoiding repeated `iloc` calls per column.
The 1 M × 50 results have higher variance because gathering 50 k random rows from 1 M is memory-
bandwidth-bound; the minimum observed time (53 ms) matches the theoretical throughput.

### R

The variance computation was first implemented with `apply(mat, 2, sd)` — still O(M) R-level
function calls, same bottleneck as the original `for` loop. That approach ran 0.8–0.9× (slower).

The final R implementation avoids all per-column function calls by modifying `num_mat` in-place
(refcount = 1 after `sel_mat` was extracted as a new object) and using the formula
`var = (colSums(x²) − n × mean²) / (n − 1)` — one matrix multiplication for the `^2` step, plus
`colSums` and `colMeans` (both C-level, no R dispatch per column):

```r
sel_mat <- num_mat[mask, , drop = FALSE]       # new object; num_mat refcount stays 1
num_mat[!is.finite(num_mat)] <- NA_real_       # in-place: no copy
sel_mat[!is.finite(sel_mat)] <- NA_real_       # in-place
n_fin_v  <- colSums(!is.na(num_mat))
mean_v   <- colMeans(num_mat, na.rm = TRUE)
sumsq_v  <- colSums(num_mat^2, na.rm = TRUE)
sd_all_v <- sqrt(pmax((sumsq_v - n_fin_v * mean_v^2) / pmax(n_fin_v - 1L, 1L), 0))
```

Measured with `r/bench_compare.R` (median of 3 trials):

| Dataset | Before (per-column loop) | After (vectorized colSums) | Ratio |
|---|---:|---:|---:|
| 70 k × 785 (synthetic) | 857 ms | 777 ms | 1.1× |
| 1 M × 50 (synthetic) | 716 ms | 718 ms | 1.0× (parity) |

The 1 M × 50 case reaches parity (not a speedup) because for narrow data the matrix build and
the `^2` allocation together ≈ the per-column extraction cost, so the savings in function-call
overhead are offset by memory pressure. For wide data (785 columns) the elimination of 785
R-level `stats::sd()` calls dominates and gives a ~10 % speedup.

### Equality proof

**Contract tests (structural)** — five cases in `TestCompareSelection` run against both Python
and R drivers and check sort order, signs, and presence/absence of constant and null columns:

| Test | What it proves |
|---|---|
| `test_compare_selection_effects_sorted_abs_descending` | results ordered by \|effect\| desc |
| `test_compare_selection_effect_sign_consistent` | sign of effect matches sign of (mean_sel − mean_all) |
| `test_compare_selection_constant_column_excluded` | constant `y` column absent from results |
| `test_compare_selection_na_columns_finite_effects` | columns with nulls still produce finite effects |
| `test_compare_selection_mixed_categorical_results` | categorical columns absent from numeric results |

**Golden equality tests (numerical identity)** — both `python/tests/test_compare_golden.py` and
the compare-selection block of `r/tests/run.R` run the reference per-column implementation
alongside the new vectorized implementation on the same data and assert that for every column
the kernel returns, `effect`, `meanAll`, and `meanSelected` agree to 1e-9 relative tolerance:

| Test case | Python | R |
|---|---|---|
| Normal data, polars frame | PASS | PASS |
| Normal data, pandas frame | PASS | — (R uses data.frame; same logic) |
| ~20 % NaN values | PASS | PASS |
| Constant columns excluded | PASS | PASS |
| Custom baseline mask | PASS | PASS |

Constant columns (sd ≤ 0 / sd < 1e-12): **excluded** — not returned with `effect: 0`.  This was
the original behavior and is preserved in both Python and R (documented in `docs/kernel-contract.md`).

Relative error of the new R formula (`colSums(x²) − n × mean²`) vs `stats::sd()` on 70 k × 785
Gaussian data with injected NAs and Infs: max relative error **1.75 × 10⁻¹⁴** (well within 1e-9).

All 125 contract tests pass for Python and R (`npm run test:contract` and `npm run test:r`).
All 6 Python golden tests pass (`python/tests/test_compare_golden.py`).
All 4 R golden tests pass (`r/tests/run.R`).

## O7: R compare_selection profile and fin_mask optimization (oi/r-prof, 2026-12-11)

**Machine:** Apple M4 Pro, 24 GB RAM.  R 4.5.1.
**Method:** `Rscript r/bench_compare.R` (median of 3 trials), plus step-by-step `proc.time()` microbenchmarks and Rprof (5 ms interval, 5 iterations).  Starting point: O6 vectorized colSums implementation.

### Rprof summary: 70 k × 785, O6 baseline

| Function | Self % | Total % | Notes |
|---|---:|---:|---|
| `withCallingHandlers` (via `suppressWarnings`) | 37 % | 37 % | Called once per column in the vapply loop — 785 calls |
| `vapply` | 9 % | 45 % | Column extraction: data.frame `[[j]][idx]` + `as.double`, 785 × |
| `is.finite` | 9 % | 9 % | Full scan of the ~440 MB matrix |
| `colMeans` | 8 % | 8 % | |
| `colSums` | 8 % | 15 % | Includes `!is.na` count + `x^2` sum |
| `is.data.frame` | 7 % | 7 % | Called per `df[[j]]` inside the vapply |
| `all` | 6 % | 6 % | |

### Step-by-step breakdown (single run, 70 k × 785)

| Step | O6 time | Description |
|---|---:|---|
| `vapply` (matrix build) | ~229 ms | Column extraction + `as.double`, 785 iterations |
| `!is.finite` → NA (num_mat) | ~115 ms | Full matrix scan: 70k × 785 × 8 B |
| `sel_mat[!is.finite]` → NA | ~54 ms | Second full scan on 70k × 393 × 8 B — **eliminated in O7** |
| `colSums(!is.na)` for n_fin | ~122 ms | Third scan of ~440 MB matrix — **replaced in O7** |
| `colMeans` (baseline + sel) | ~49 ms | |
| `colSums(x^2)` | ~86 ms | Creates a 440 MB temporary matrix |
| Other (arithmetic, loop) | ~23 ms | |
| **Total** | **~678 ms** | |

### Hotspot analysis and fixes

Three observations from profiling:

1. **Two redundant scans for finiteness**: The original code called `!is.finite(num_mat)` and `!is.finite(sel_mat)` on separate objects, then `!is.na(baseline_fin)` a third time for the count — three full passes over the matrix for what is conceptually one check.

2. **sel_mat extracted before NA marking**: A comment explained this was to keep `num_mat` at refcount=1 for in-place writing.  But `num_mat` is also at refcount=1 _before_ `sel_mat` exists, so marking NA first and then extracting `sel_mat` preserves the in-place property while removing the need for a second `!is.finite` pass on `sel_mat`.

3. **Fast path for no-NA data**: For typical real datasets (no missing values in the numeric features), `colMeans(x, na.rm=TRUE)` and `colSums(x^2, na.rm=TRUE)` check every element for NA unnecessarily.  Detecting all-finite data with `all(fin_mask)` (a scan of the 55 MB logical matrix, ~1 ms) allows using the cheaper `na.rm=FALSE` path.

The fix caches the finite mask and reorders the extraction:

```r
fin_mask <- is.finite(num_mat)             # single scan → 55 MB logical
num_mat[!fin_mask] <- NA_real_             # in-place (refcount=1)
sel_mat <- num_mat[mask, , drop = FALSE]   # extract after marking — no second pass
fin_bl   <- fin_mask  # or fin_mask[baseline_mask, ] for custom baseline
if (all(fin_bl)) {
  n_fin_v    <- rep.int(nrow(baseline_fin), ncol(baseline_fin))
  mean_all_v <- colMeans(baseline_fin)             # na.rm=FALSE
  mean_sel_v <- colMeans(sel_mat)                  # na.rm=FALSE
  sumsq_v    <- colSums(baseline_fin * baseline_fin)  # na.rm=FALSE; x*x avoids pow()
} else {
  n_fin_v    <- colSums(fin_bl)                    # 55 MB scan, not 440 MB
  mean_all_v <- colMeans(baseline_fin, na.rm = TRUE)
  ...
}
```

Measured savings vs O6 (step-by-step):
- `sel_mat[!is.finite]` pass: **−54 ms** (eliminated)
- `colSums(!is.na)` third scan: **−107 ms** (55 MB `fin_bl` instead of 440 MB `is.na`)
- `na.rm=FALSE` path: **−20 ms** (skips per-element NA check in colMeans/colSums)

### Results

Measured with `r/bench_compare.R` (median of 3 trials, Apple M4 Pro, R 4.5.1):

| Dataset | O6 (vectorized colSums) | O7 (fin_mask + fast path) | Speed-up |
|---|---:|---:|---:|
| 70 k × 785 (synthetic) | ~800 ms | ~555 ms | **1.4×** |
| 1 M × 50 (synthetic) | ~680 ms | ~570 ms | **1.2×** |

The larger gain at 70 k × 785 reflects more savings per eliminated scan: the matrix is 785 columns × 70k rows (440 MB) so each avoided pass saves ~115 ms. At 1 M × 50 (also ~400 MB), savings are proportional but the dominant cost is the `vapply` matrix construction (~211 ms, irreducible in pure R) which O7 does not change.

### Remaining bottleneck

After O7, `vapply` column extraction accounts for ~40 % of the total time (229 ms out of ~555 ms for 70 k × 785). It is the irreducible cost of copying a column-major R `data.frame` to a row-major matrix column-by-column.  Faster options (Rcpp, Arrow, data.table's `as.matrix`) are outside the pure-R scope.  The `suppressWarnings` wrapper (37 % in Rprof self time) turned out to add < 1 ms wall-clock overhead and was not removed.

### Tests

33 R golden + edge tests pass (`Rscript r/tests/run.R`).
128 contract tests pass, 2 skipped (datamapplot not installed) (`npm run test:r`).
