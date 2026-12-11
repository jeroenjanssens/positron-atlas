# Kernel Helper Contract

Language-neutral specification for the kernel helper loaded into the user's session.
The host (`KernelBridge`) calls these functions over `positron.runtime.evaluateCode`;
the browser harness calls them over HTTP POST `/call`.  Both pass arguments as a
JSON-serialised argument list; the helper returns a JSON string.

Both the Python helper (`python/positron_atlas_kernel.py`) and the R helper
(`r/positron_atlas_kernel.R`) are tested against this contract.
Run `npm run test:contract` for the Python driver and `npm run test:r` for the R driver.

---

## Transport and encoding

The host calls each function with:

```
module.fn(*json.loads(args_json))
```

where `args_json` is `JSON.stringify(args)`.  Every function returns a **JSON
string** (not a Python/R value); the host parses it.

Arguments are plain JSON types — strings, numbers, booleans, arrays, objects.
Binary data (masks, xy coordinates) is written to files by the host and passed
as absolute filesystem paths.

---

## Error shape

Every function returns `{"ok": true, ...}` on success or:

```json
{"ok": false, "error": "<human-readable message>"}
```

on failure.  Optionally:

| Field | Type | Meaning |
|---|---|---|
| `traceback` | string | Python/R traceback (debug only) |
| `unsupported` | true | Function exists but is not implemented for this language/version |

---

## Async job semantics

Heavy work runs in a background thread.  The pattern is:

1. **`create_job`** — creates a job object and an empty job directory.
2. **`prepare` / `project` / …** — starts an async task; returns `{ok:true, jobId}` immediately.
3. **`status`** — polled by the host (50 ms → 150 ms ramp); returns stage and progress.
4. **Task stages:** `idle` → `<task-name>` → `done` or `error`.  Special: `superseded` when
   polling was cancelled client-side; `cancelled` when the task was explicitly stopped.
5. **`cancel`** — signals the running task to stop.
6. **`cleanup`** — frees the job and its directory reference; cancels any running task.
7. **`cleanup_all`** — frees every job (called by the host on first load, if the function
   exists).

**Task names** (the `task` field of `JobStatus`):

| Task name | Started by |
|---|---|
| `prepare` | `prepare()` |
| `project` | `project()` |
| `exact` | `exact_umap()` |
| `overlay-prepare` | `prepare_overlay()` |
| `overlay-project` | `project_overlay()` |

**Progress fields** in `JobStatus`:

| Field | Type | Description |
|---|---|---|
| `ok` | true | Always true while the job is alive |
| `jobId` | string | Stable identifier |
| `task` | string | Current task name |
| `stage` | string | Current stage (see above) |
| `progress` | number | 0–1 completion estimate |
| `message` | string | Human-readable status text |
| `error` | string\|null | Error message when `stage === "error"` |
| `result` | object | Task result when `stage === "done"` |
| `outputs` | KernelOutput[] | Binary files written so far (streamed) |
| `elapsed` | number | Seconds since the task started |
| `stale` | bool | True when the job has been superseded |

---

## Job-directory files

All files are **little-endian** raw binary.  The host fetches them by filename
relative to the job directory.

| File pattern | dtype | Shape | Written by |
|---|---|---|---|
| `anchors.f32` | float32 | [nAnchors × dims] | `prepare` |
| `anchor_pos.u32` | uint32 | [nAnchors] | `prepare` — kept-row indices of the selected anchors |
| `color_<col>_<uid>.f32` | float32 | [nKept] | `colors` (numeric columns) |
| `color_<col>_<uid>.u16` | uint16 | [nKept] | `colors` (categorical columns — category codes) |
| `sizes_<col>_<uid>.f32` | float32 | [nKept] | `sizes` |
| `histvals_<col>_<uid>.f32` | float32 | [nKept] | `hist_values` |
| `histvals_<col>_<uid>.f32` | float32 | [nKept] | `hist_values_overlay` |
| `texts_<col>_<uid>.utf8` | UTF-8 bytes | variable | `texts` |
| `texts_<col>_<uid>.u32` | uint32 | [nKept + 1] | `texts` — byte offsets |
| `search_<uid>.u32` | uint32 | [nMatches] | `search` |
| `search_<uid>.u32` | uint32 | [nMatches] | `search_overlay` |
| `time_values_<uid>.f32` | float32 | [nKept] | `time_values` |
| `anchor_xy.f32` | float32 | [nAnchors × 2] | `anchor_umap` |
| `xy_<uid>.f32` | float32 | [chunk × 2\|3] | `project` (streamed in chunks) |
| `overlay_xy_<uid>.f32` | float32 | [chunk × 2\|3] | `project_overlay` (streamed) |
| `tracks_xy_<uid>.f32` | float32 | [nPoints × nd] | `tracks` |
| `tracks_starts_<uid>.u32` | uint32 | [nTracks] | `tracks` |
| `tracks_lengths_<uid>.u32` | uint32 | [nTracks] | `tracks` |
| `tracks_time_<uid>.f32` | float32 | [nPoints] | `tracks` |
| `tracks_ids_<uid>.u32` | uint32 | [nPoints] | `tracks` |

The host writes these files into the job directory before passing their paths
to functions that consume them:

| Caller-written file | Consumed by |
|---|---|
| `anchor_xy` float32 [nAnchors × nd] | `project()` as `anchor_xy_path` |
| mask uint8 packed-bits [⌈nKept/8⌉] | `compare_selection`, `selection_frame` |
| codes uint16 [nKept] | `describe_groups`, `write_labels` |

---

## Function reference

### Classification

| Classification | Description |
|---|---|
| **core** | Required to open, place, color, hover, search and label a map |
| **extended** | Overlays, datamapplot export, tracks, write-labels, the Python comm API |

---

### Core functions

---

#### `ping() → {ok, version}`

Health check.  Returns immediately.

| Return field | Type | Description |
|---|---|---|
| `version` | string | Helper version string (e.g. `"0.1.0"`) |

---

#### `capabilities() → {ok, language, version, functions}`

Returns the language, version, and callable function names for this helper.
The contract driver uses this to skip tests for functions not in `capabilities`.

| Return field | Type | Description |
|---|---|---|
| `language` | string | `"python"` or `"r"` |
| `version` | string | Helper version |
| `functions` | string[] | Names of all callable functions |

Unsupported functions called by the host should return
`{ok:false, error:"...", unsupported:true}` rather than raising.

---

#### `describe(name, opts_json) → {ok, version, frameKind, nRows, nCols, columns, deps, native}`

Inspect a variable in the user namespace.

| Argument | Type | Description |
|---|---|---|
| `name` | string | Variable name (or simple expression) |
| `opts_json` | string | JSON object; `maxLazyRows:int` (default 10 000 000) |

| Return field | Type | Description |
|---|---|---|
| `version` | string | Helper version |
| `frameKind` | `"pandas"\|"polars"\|"r.data.frame"\|"r.tibble"\|"r.data.table"` | Frame backend |
| `nRows` | int | Row count |
| `nCols` | int | Column count |
| `columns` | ColumnInfo[] | Per-column metadata (see below) |
| `deps` | object | Optional dependency availability flags |
| `native` | object | Rust core status |
| `wasLazy` | bool? | True when a lazy frame was collected |
| `collectedRows` | int? | Rows collected from a lazy frame |

**ColumnInfo** fields:

| Field | Type | Description |
|---|---|---|
| `index` | int | Column position |
| `name` | string | Column name |
| `dtype` | string | Backend dtype string |
| `kind` | `"numeric"\|"bool"\|"datetime"\|"categorical"\|"other"` | Semantic kind (see mapping below) |
| `null_frac` | number\|null | Fraction of null/NaN values (0–1) |
| `n_unique_est` | int\|null | Estimated unique-value count |

**ColumnInfo.kind language mapping:**

| `kind` | Python (pandas) | Python (polars) | R |
|---|---|---|---|
| `"numeric"` | `int*`, `float*`, `uint*` dtypes | numeric types | `numeric`, `integer`, `double` |
| `"bool"` | `bool` dtype | Boolean | `logical` |
| `"datetime"` | `datetime64`, timezone-aware datetime | Date/Datetime/Duration | `Date`, `POSIXct` |
| `"categorical"` | `CategoricalDtype`, `object`/`string`, R `character` | Categorical, String, Utf8 | `factor`, `character` |
| `"other"` | anything else | anything else | anything else |

Note: pandas `object` and `string` dtypes, and R `character` vectors, map to `"categorical"` because
the kernel treats all string-valued columns as label sets.  Use the `dtype` field for the raw
backend type if finer discrimination is needed.

---

#### `create_job(name, job_dir, opts_json) → {ok, jobId}`

Create a job and bind it to a job directory.

| Argument | Type | Description |
|---|---|---|
| `name` | string | Variable name to open |
| `job_dir` | string | Absolute path to an empty directory the host created |
| `opts_json` | string | JSON object; `maxLazyRows:int` |

| Return field | Type | Description |
|---|---|---|
| `jobId` | string | Stable job identifier used in all subsequent calls |

---

#### `status(job_id) → JobStatus`

Poll a job.  See [Async job semantics](#async-job-semantics) for field definitions.

---

#### `cancel(job_id) → {ok}`

Signal the running task to stop (non-blocking).

---

#### `cleanup(job_id) → {ok}`

Free the job and release its in-memory state.  Any running task is cancelled.

---

#### `cleanup_all() → {ok, cleaned}`

Free all jobs.  Called by the host on first helper load to reclaim jobs from a
previous session.

| Return field | Type | Description |
|---|---|---|
| `cleaned` | int | Number of jobs freed |

---

#### `prepare(job_id, opts_json) → {ok, jobId}`

Start the prepare task asynchronously.  Poll `status` until `stage === "done"`.

**opts_json fields:**

| Field | Type | Default | Description |
|---|---|---|---|
| `features` | int[] | required | Column indices to use as features |
| `samplePct` | number | 100 | Percentage of rows to sample |
| `standardize` | bool \| `"auto"` | true | Z-score each feature column. `"auto"`: unless the columns already share one scale (at least half of the non-constant columns span at least half of the overall value range, and none spans less than 1/1000 of it) |
| `pca` | bool | false | Apply randomized PCA after standardizing |
| `pcaDims` | int | 50 | PCA output dimensionality |
| `nanPolicy` | `"drop"\|"impute"` | `"drop"` | NaN handling |
| `seed` | int | 42 | Random seed |
| `maxAnchors` | int | 100 000 | Maximum anchor count |
| `anchorBudget` | int | 10 000 000 | Anchor budget (limits maxAnchors if memory-constrained) |
| `coordsColumns` | object? | null | Use `{x,y[,z]}` column indices as layout coords (skips UMAP) |

**Task result fields (from `status.result` when `stage === "done"`):**

| Field | Type | Description |
|---|---|---|
| `nRows` | int | Total rows in the frame |
| `nSampled` | int | Rows included in the sample |
| `nKept` | int | Rows kept after NaN dropping |
| `nDropped` | int | Rows dropped due to NaN |
| `dims` | int | Feature dimensionality after optional PCA |
| `inputDims` | int | Number of feature columns before PCA |
| `nAnchors` | int | Number of anchor rows selected |
| `needsProjection` | bool | Whether `project()` is needed (false when all rows are anchors) |
| `explainedVariance` | number[]\|null | PCA explained variance ratios |
| `featuresBytes` | int | Bytes used by the in-memory feature matrix |
| `standardized` | bool | Whether the columns were z-scored (resolves `standardize: "auto"`) |

**Files written to the job directory:**

- `anchors.f32` — float32 feature vectors of the anchors, shape [nAnchors × dims]
- `anchor_pos.u32` — uint32 kept-row indices of the anchors, shape [nAnchors]

---

#### `project(job_id, anchor_xy_path, opts_json) → {ok, jobId}`

Place all kept rows using the anchor xy positions from UMAP.

| Argument | Type | Description |
|---|---|---|
| `job_id` | string | |
| `anchor_xy_path` | string | Path to a float32 file [nAnchors × nd] from the browser UMAP |
| `opts_json` | string | JSON: `metric ("euclidean"\|"cosine")`, `seed`, `native (bool)`, `dims (2\|3)`, `refine ({minDist, spread} \| null)` |

With `refine`, each placed row is refined after the weighted-mean placement: 30 epochs of
UMAP's SGD (learning rate 0.25, decaying linearly to 0) on its edges to its nearest anchors
(membership weights `exp(-(d - ρ)/σ)`) and 5 negative samples per sampled edge, with the
anchors fixed. `a` and `b` are fitted from `minDist` and `spread` as umap-learn's
`find_ab_params` does. The result is deterministic for a given `seed`. The task result then has
`refined: true`.

**Files streamed to the job directory** (chunks appear in `status.outputs`):

- `xy_<uid>.f32` — float32 interleaved x,y[,z] per kept row, shape [chunk × nd]

Chunks are streamed progressively; concatenate them in order to get the full
layout array [nKept × nd].

---

#### `estimate_projection(job_id, native) → {ok, flops, rows, backend}`

Estimate the cost of a full projection.  Called before the user clicks "Project".

| Return field | Type | Description |
|---|---|---|
| `flops` | number | Estimated floating-point operations |
| `rows` | int | Number of rows to place |
| `backend` | `"rust"\|"numpy"` | Which backend would be used |

---

#### `colors(job_id, col, force_categorical, max_categories?) → {ok, file, dtype, meta, length}`

Compute color values for column `col` of the prepared rows.

| Argument | Type | Description |
|---|---|---|
| `col` | int | Column index |
| `force_categorical` | bool | Treat numeric columns as categorical |
| `max_categories` | int? | Cap on category count (default 20, max 65 000) |

| Return field | Type | Description |
|---|---|---|
| `file` | string | Filename in the job directory |
| `dtype` | `"f32"\|"u16"` | f32 for numeric; u16 (category codes) for categorical/bool |
| `meta` | ColorMeta | See below |
| `length` | int | Number of values (equals nKept) |

**ColorMeta** (numeric):

| Field | Type |
|---|---|
| `kind` | `"numeric"` |
| `dtype` | string |
| `isDatetime` | bool |
| `min` / `q02` / `median` / `q98` / `max` | number? |
| `nullCount` | int |

**ColorMeta** (categorical):

| Field | Type |
|---|---|
| `kind` | `"categorical"` |
| `dtype` | string |
| `categories` | string[] |
| `counts` | int[] |
| `otherCount` | int |
| `nullCount` | int |
| `nUnique` | int |

---

#### `sizes(job_id, col) → {ok, file, dtype, meta, length}`

Float32 column values for size-by-column.

| Return field | Type | Description |
|---|---|---|
| `file` | string | Filename in the job directory |
| `dtype` | `"f32"` | Always float32 |
| `meta` | SizeMeta | `{kind:"numeric", min, q01, q99, max, nullCount}` |
| `length` | int | Number of values (equals nKept) |

---

#### `hist_values(job_id, col) → {ok, file, dtype, length}`

Float32 column values for the histogram filter.  Returns the raw (un-normalised)
numeric values so the browser can test per-point membership in a drag range.

| Return field | Type | Description |
|---|---|---|
| `file` | string | Filename |
| `dtype` | `"f32"` | |
| `length` | int | Equals nKept |

---

#### `histogram(job_id, col, n_bins?) → {ok, data}`

Pre-computed histogram bins.

| Argument | Type | Default |
|---|---|---|
| `n_bins` | int | 50 |

**data** fields:

| Field | Type | Description |
|---|---|---|
| `edges` | number[] | n+1 bin edges; monotonically increasing |
| `counts` | int[] | n bin counts |
| `isDatetime` | bool | True when edges are ms-since-epoch |

---

#### `row(job_id, i, image_cols?) → {ok, row, values, image?}`

One row for the hover tooltip.

| Argument | Type | Description |
|---|---|---|
| `i` | int | Prepared-row index (position in the kept-rows array) |
| `image_cols` | int[]\|null | Column indices whose values are pixel arrays |

| Return field | Type | Description |
|---|---|---|
| `row` | int | Original DataFrame row index |
| `values` | [string, string][] | (name, formatted-value) pairs, up to 200 |
| `image` | number[]\|null? | Raw pixel values from image columns |

---

#### `rows(job_id, indices, columns?, image_columns?) → {ok, values, images?}`

Fetch several rows at once (hover cache / image annotations).

| Argument | Type | Description |
|---|---|---|
| `indices` | int[] | Prepared-row indices |
| `columns` | int[]\|null | Column subset; null = all |
| `image_columns` | int[]\|null | Columns with pixel values |

| Return field | Type | Description |
|---|---|---|
| `values` | Record\<string, [string,string][]\> | Keyed by prepared-row index (as string) |
| `images` | Record\<string, number[]\>? | Pixel values keyed by prepared-row index |

---

#### `texts(job_id, column, max_chars) → {ok, utf8File, offsetsFile, count, bytes?}`

Write all text values of a column to two files for tooltip preloading.

| Return field | Type | Description |
|---|---|---|
| `utf8File` | string | Concatenated UTF-8 strings (each truncated to max_chars) |
| `offsetsFile` | string | uint32 start offsets; length = nKept + 1 |
| `count` | int | Number of rows (equals nKept) |
| `bytes` | int? | Total UTF-8 byte size |

Returns `{ok:false, error}` when the column exceeds the 64 MB budget.

---

#### `search(job_id, column, query, limit, opts_json) → {ok, file, count}`

Search a text column for a substring or regex.

| Argument | Type | Description |
|---|---|---|
| `query` | string | Search string |
| `limit` | int | Maximum matches to return |
| `opts_json` | string | `{regex:bool}` |

| Return field | Type | Description |
|---|---|---|
| `file` | string | uint32 file of matching prepared-row indices |
| `count` | int | Number of matches |

Returns `{ok:false, error}` or `{ok:true, count:0}` for no matches.

---

#### `neighbors(job_id, row, k) → {ok, indices, distances, backend}`

Find the k nearest kept rows to `row` in the prepared feature space, using the same metric as the last `project()` call (default: euclidean).

| Argument | Type | Description |
|---|---|---|
| `job_id` | string | Job identifier |
| `row` | int | Prepared-row (kept-row) index of the query point |
| `k` | int | Number of nearest neighbors to return |

| Return field | Type | Description |
|---|---|---|
| `indices` | int[] | Kept-row indices of the k nearest neighbors, sorted ascending by distance |
| `distances` | float[] | Corresponding distances (euclidean distance or 1 − cosine similarity) |
| `backend` | string | `"numpy"` (Python, chunked brute-force) or `"r-base"` (R, blocked tcrossprod) |

Returns `{ok:false, error}` for `row` outside `[0, n_kept)` or if `prepare()` has not completed.  
When `k >= n_kept − 1` all other rows are returned.  
Both Python and R implementations are required; contract tests cover euclidean, cosine, k > n_kept, invalid row, and stability.

---

#### `sort_rows(job_id, indices_path, column, descending) → {ok, file, total}`

Sort kept-row indices by a column's value (nulls last, stable).

| Argument | Type | Description |
|---|---|---|
| `job_id` | string | Job identifier |
| `indices_path` | string | Full path to a uint32 LE file of kept-row indices, or the string `"all"` to sort all kept rows |
| `column` | int | 0-based column index in the original DataFrame |
| `descending` | bool | Sort descending (nulls still last) |

| Return field | Type | Description |
|---|---|---|
| `file` | string | Filename (not full path) of the sorted uint32 LE file, written to the job directory |
| `total` | int | Number of indices in the result file |

Returns `{ok:false, error}` for out-of-range column index or indices exceeding `n_kept`.  
Large index lists are written to a binary file — never returned through JSON.

**Sort rules (identical in Python and R):**

| Column kind | Sort key |
|---|---|
| `numeric` | Numeric value (ascending or descending) |
| `bool` | `false < true` |
| `datetime` | Chronological order (earlier = smaller ascending) |
| `categorical` | Category/level order — the index of the value in the declared categories list (pandas `CategoricalDtype` codes; R factor level codes). NOT alphabetical. |
| `string` / plain text | Unicode code-point order (Python `str` comparison; R `method="radix"`) |
| Nulls (all kinds) | Always last, regardless of direction |
| Stability | Rows with equal sort keys preserve their original relative order |

---

#### `selection_frame(job_id, mask_path, base_name?) → {ok, variable, rows}`

Assign the selected rows (original order) to a new variable in the user namespace.

| Argument | Type | Description |
|---|---|---|
| `mask_path` | string | Packed-bits uint8 file, one bit per kept row (LSB first) |
| `base_name` | string? | Preferred variable name prefix |

| Return field | Type | Description |
|---|---|---|
| `variable` | string | Variable name that was created |
| `rows` | int | Number of rows in the new variable |

---

#### `compare_selection(job_id, mask_path, baseline_path?, ...) → {ok, selected, total, sampled, numeric, categorical}`

Compute standardized mean differences between selected rows and a baseline population.

| Argument | Type | Description |
|---|---|---|
| `mask_path` | string | uint8 packed-bits file for the selection (1 bit per kept row) |
| `baseline_path` | string | Optional. uint8 packed-bits file defining the comparison population. When empty or omitted the baseline is all kept rows. When provided, statistics compare the selection against only the rows set in the baseline mask. |

| Return field | Type | Description |
|---|---|---|
| `selected` | int | Number of selected rows |
| `total` | int | Total rows in the comparison population (all kept rows, or the baseline size when `baseline_path` is given) |
| `sampled` | bool | True when statistics come from a subsample |
| `numeric` | object[] | `{column, isDatetime, meanSelected, meanAll, effect}` per top-N column |
| `categorical` | object[] | `{column, value, shareSelected, shareAll, effect}` per top-N value |

**Constant-column behavior (Python and R):** columns with zero standard deviation across the baseline (i.e., all finite values identical) are **excluded** from the numeric results — they do not appear with `effect: 0`. This has been the behavior since the original per-column loop and is preserved by the vectorized implementation.

---

#### `describe_groups(job_id, codes_path, k, columns) → {ok, names}`

Identify k distinguishing features for each group defined by uint16 codes.

| Argument | Type | Description |
|---|---|---|
| `codes_path` | string | uint16 file, one code per kept row |
| `k` | int | Features to report per group |
| `columns` | int[] | Column indices to compare |

| Return field | Type | Description |
|---|---|---|
| `names` | string[] | Group description strings |

---

#### `add_coordinates(job_id, xy_path, x_name?, y_name?, z_name?) → {ok, variable, columns}`

Add umap_x / umap_y (and optionally umap_z) columns to the original DataFrame.

| Argument | Type | Description |
|---|---|---|
| `xy_path` | string | float32 file [nKept × nd] from the browser UMAP; `""` to use `job.xy` |

| Return field | Type | Description |
|---|---|---|
| `variable` | string | Variable name the columns were added to |
| `columns` | string[] | Names of the added columns |

---

#### `list_frames() → {ok, frames}`

List DataFrame-like variables in the user namespace.

| Return field | Type | Description |
|---|---|---|
| `frames` | object[] | `{name, kind, shape:[rows,cols], lazy:bool}` per frame |

---

#### `time_values(job_id, col) → {ok, file, min, max, length}`

Normalised float32 column values for the animate time-slider.

| Return field | Type | Description |
|---|---|---|
| `file` | string | float32 file, values in [0, 1] |
| `min` | number | Original column minimum |
| `max` | number | Original column maximum |
| `length` | int | Equals nKept |

---

### Extended functions

Extended functions may return `{ok:false, error, unsupported:true}` when the
language or installed packages do not support them.  Callers check
`capabilities().functions` and skip or disable the corresponding UI.

---

#### `anchor_umap(job_id, params_json) → {ok, jobId}`

Run UMAP on the anchor rows only (kernel-anchors compute mode) as a **background job**.

Returns `{ok, jobId}` immediately; the caller polls `status()` for progress.
When `status.stage === "done"`, `status.result` carries the output:

| Result field | Type | Description |
|---|---|---|
| `file` | string | float32 file [nAnchors × nd] |
| `dtype` | `"f32"` | Always float32 |
| `shape` | number[] | `[nAnchors, nd]` |
| `length` | number | `nAnchors × nd` |
| `seconds` | number | Wall time |

Requires `polars-umap` (Python) or `uwot` (R); returns `{ok:false, error, unsupported:true}` when missing.

**R note:** R's `anchor_umap` runs synchronously but sets job state to `done` before returning,
so the host's `waitForJob` poll sees `stage === "done"` on the first call.

**params_json** fields: same as UMAP params plus `dims (2|3)`.

---

#### `exact_umap(job_id, params_json) → {ok, jobId}`

Run exact UMAP on all prepared rows (via `umap-learn` or `polars-umap` for Python; `uwot` for R).

**params_json** adds `engine ("umap-learn"|"polars-umap")` and `dims (2|3)`.

**R note:** R's `exact_umap` runs synchronously and stores the xy file as a `kind="xy"` output
in `job$outputs`, setting `stage = "done"` before returning. The host's `waitForJob` poll therefore
sees `stage === "done"` on the first call and can stream the output file as an `xyChunk`.

---

#### `prepare_overlay(job_id, overlay_name, layer_id) → {ok, jobId}`

Apply the base job's transforms to an overlay variable.

After the task completes (`status.result`):

| Field | Type |
|---|---|
| `layerId` | string |
| `nRows` | int |
| `nKept` | int |
| `dims` | int |

---

#### `project_overlay(job_id, layer_id, anchor_xy_path, opts_json) → {ok, jobId}`

Place overlay rows using the same anchor xy as the base projection.

Streams `overlayXy` chunks to the job directory.

---

#### `remove_overlay(job_id, layer_id) → {ok}`

Remove an overlay layer from the job.

---

#### `overlay_rows(job_id, layer_id, indices, columns?) → {ok, values}`

Fetch row values from an overlay layer for hover/pin cards.

---

#### `overlay_selection_frame(job_id, layer_id, mask_path) → {ok, variable, rows}`

Create a new variable from selected rows of an overlay layer.

---

#### `describe_overlay(job_id, layer_id) → {ok, columns}`

Return column descriptions for an overlay layer's source variable.

---

#### `search_overlay(job_id, layer_id, column, query, limit) → {ok, file, count}`

Search an overlay layer's column; same return shape as `search()`.

---

#### `hist_values_overlay(job_id, layer_id, column) → {ok, file, dtype, length}`

Float32 histogram filter values for an overlay column.

---

#### `export_datamapplot(job_id, output_path, opts_json, xy_path?) → {ok}`

Export an interactive DataMapPlot HTML file.

Requires `datamapplot`; returns `{ok:false, error, unsupported:true}` when missing.

---

#### `write_labels(job_id, codes_path, names, column, keep_others) → {ok, variable, column, rows}`

Write cluster labels back to the original DataFrame as a new column.

| Argument | Type | Description |
|---|---|---|
| `codes_path` | string | uint16 file, one code per kept row; i < names.length → names[i] |
| `names` | string[] | Group names |
| `column` | string | Target column name |
| `keep_others` | bool | Preserve existing values for rows with no assigned name |

---

#### `tracks(job_id, id_col, time_col, nd, xy_path) → {ok, xy_file, starts_file, lengths_file, time_file, id_file, id_colors, n_tracks, n_points}`

Build track paths sorted by ID then time.

| Return field | Type | Description |
|---|---|---|
| `xy_file` | string | float32 interleaved x,y[,z] per point |
| `starts_file` | string | uint32 start index per track |
| `lengths_file` | string | uint32 point count per track |
| `time_file` | string | float32 normalised time [0,1] per point |
| `id_file` | string | uint32 track-id index per point |
| `id_colors` | int[] | RGBA flat array, 4 bytes per track |
| `n_tracks` | int | Number of distinct tracks |
| `n_points` | int | Total points across all tracks |

---

#### Python API (comm-based)

The Python `positron_atlas` package (shipped with the extension, loaded from
`python/positron_atlas_kernel.py`) implements a Positron comm transport that lets
Python cells control the Atlas webview programmatically:

```python
import positron_atlas as atlas
m = atlas.open(df)
m.color_by("cluster")
m.save_png("/tmp/map.png")
```

This transport is Python-only.  R implementations should return
`{ok:false, error:"Python API not available", unsupported:true}` for any
comm-related call.

---

## Conformance test suite

`npm run test:contract` runs the suite against the Python helper.
`npm run test:r` runs the same suite against the R helper; skips cleanly when
`Rscript` or `r/positron_atlas_kernel.R` is absent.

**Runner:** pytest (not vitest).  Reason: the default vitest config
(`vite.config.mts` include `test/**/*.test.ts`) would pick up TypeScript test
files and run them in the main test suite; since this stream cannot edit
`vite.config.mts`, pytest was chosen to avoid interference.

**Fixtures** in `test/contract/fixtures/`:

| File | Rows | Description |
|---|---|---|
| `numeric.csv` | 25 | Five numeric columns only |
| `mixed.csv` | 100 | Five numeric + categorical + bool + text |
| `na.csv` | 30 | Four numeric columns with ~15 % NaN |
| `dates.csv` | 20 | One datetime column + two numeric |
| `clustered.csv` | 5 000 | Ten numeric features + label (four clusters) |

Each driver loads these CSVs into the helper's namespace under the names
`fx_numeric`, `fx_mixed`, `fx_na`, `fx_dates`, `fx_clustered`.

**Shared across languages:** plain CSV.  pandas reads them with `pd.read_csv()`;
R reads them with `read.csv()`.  No parquet or Arrow dependency required.

**Core function coverage:**

| Function | Test class |
|---|---|
| `ping` | `TestBasic.test_ping` |
| `capabilities` | `TestBasic.test_capabilities_shape` |
| `describe` | `TestDescribe.*` (7 cases) |
| `create_job` / `status` / `cleanup` / `cancel` | `TestJobLifecycle.*` (4 cases) |
| `prepare` | `TestPrepare.*` (4 cases) |
| `project` | `TestProject.*` (3 cases) |
| `colors` | `TestColors.*` (3 cases) |
| `sizes` | `TestSizes.*` (2 cases) |
| `hist_values` / `histogram` | `TestHistogram.*` (3 cases) |
| `row` / `rows` | `TestRowAccess.*` (3 cases) |
| `texts` | `TestTexts.*` (1 case) |
| `search` | `TestSearch.*` (3 cases) |
| `compare_selection` | `TestCompareSelection.*` (1 case) |
| `describe_groups` | `TestDescribeGroups.*` (1 case) |
| `estimate_projection` | `TestEstimateProjection.*` (1 case) |
| `time_values` | `TestTimeValues.*` (1 case) |
| `selection_frame` | `TestSelectionFrame.*` (1 case) |
| `add_coordinates` | `TestAddCoordinates.*` (1 case) |
| `list_frames` | `TestBasic.test_list_frames` |

**Extended function coverage (skipped when not in capabilities):**

| Function | Test class |
|---|---|
| `anchor_umap` | `TestAnchorUmap.*` (1 case) |
| `cleanup_all` | `TestCleanupAll.*` (1 case) |
| `exact_umap` | `TestExtended.test_exact_umap` |
| `write_labels` | `TestExtended.test_write_labels` |
