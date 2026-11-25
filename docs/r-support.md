# R Support — Spike Findings

Branch `polish/r-spike`.  R 4.5.1, mirai 2.7.3, uwot 0.2.5, jsonlite 2.0.0.
Positron version: ark runtime 0.0.2.

Each section states the finding, followed by the evidence command and observed output.

---

## 1. `evaluateCode('r', code, token, sessionId)` — shape, safety, silence, blocking

### Return shape

`positron.runtime.evaluateCode('r', code, undefined, sessionId)` resolves with an object of
exactly **two keys**: `{ output: string, result: T }`.

```
"hello world"   → result = "hello world"      (string)
42L             → result = 42                  (number)
3.14            → result = 3.14               (number)
NULL            → result = null
TRUE            → result = true
c(1,2,3)        → result = [1,2,3]            (array)
list(a=1,b="x") → result = { a:1, b:"x" }    (object)
```

When a function returns a JSON string (via `jsonlite::toJSON`), the string arrives as a
JS string.  `getOption(".positron_atlas_env")$ping()` returning `'{"ok":true,"pong":true}'`
→ `result = '{"ok":true,"pong":true}'`.  This is the calling convention for the helper.

Evidence: `test/e2e/spike-r/helper/extension.js` probes `q1_char` through `q1_named_list`,
second Positron run, resKeys confirmed as `['output', 'result']` for every successful call.

### Bare NA values — evaluateCode throws

`NA`, `NA_integer_`, `NA_character_` as the **top-level** expression cause evaluateCode to
**throw**.  The thrown value is a plain JS object (not a JS Error), with keys
`{code, data, message, name}`.  `String(e)` → `'[object Object]'`; the actual message is
in `e.message`.

This does not affect the helper design: helper functions always return a JSON string (never
a bare R value), so NA is encoded via `jsonlite::toJSON(..., na = "null")` as JSON null
before the string is returned.

Evidence: probes `q1_na_bare`, `q1_na_integer`, `q1_na_char` → error with errorKeys
`['code','data','message','name']`.  Probe `q1_na_as_null` (return NULL explicitly) →
`result = null`, no error.

### JSON safety

Unicode, embedded quotes, embedded newlines, and large strings all round-trip correctly.

```
"hello élève 中文"  → result = "hello élève 中文"
"say \"hello\""     → result = 'say "hello"'
"line1\nline2"      → result = "line1\nline2"
paste(rep("abcdefghij",100000),collapse="")  → 1 MB string, correct
```

`jsonlite::toJSON` probe: 10 MB string serialized in 0.022 s; round-trip correct.

Evidence: probes `q1_unicode`, `q1_quotes`, `q1_newline`, `q1_large`; probe-01-jsonlite.R.

### Silence — no console echo, no history entry

The `output` field is an **empty string** for silent evaluations.  Example: `1 + 1` →
`result = 2`, `output = ""`.

`cat("hello\n")` → `result = null`, `output = "hello\n"`.
`message("info")` → `result = null`, `output = "info\n"`.
`warning("warn")` → `result = "warn msg"`, `output = "Warning: warn msg\n"`.
`stop("err")` → evaluateCode **throws** (same plain-object shape as NA above).

History: `utils::history()` returns NULL (no console history entry added for silent evals).

Evidence: probes `q1_silent_arith`, `q1_cat_output`, `q1_message`, `q1_warning`,
`q1_error`, `q1_history`.

### Blocking behavior

evaluateCode calls are **serialized** by the R kernel.  Sending two concurrent calls via
`Promise.all([evaluateCode(sleep2s), evaluateCode(quick)])` → total elapsed 2007 ms.
The quick call waited for the sleep to complete.  R (ark) has a single execution thread;
calls are queued.

Design consequence: the helper should never block inside a function call.  Long work must
be dispatched to a mirai daemon and the main thread polled separately via short evaluateCode
calls to `status(jobId)`.

Evidence: probe `q1_blocking`, totalElapsedMs = 2007.

---

## 2. Loading the helper into a private environment

### Mechanism

`sys.source(path, envir = new.env(parent = baseenv()))` loads the file into a private
environment without polluting globalenv.  The parent must be `baseenv()` (not `emptyenv()`
— `emptyenv()` lacks the assignment operator and causes "could not find function '<-'").

Storing the env in `options()` with a name starting with `.` keeps it off the user's
`ls()`:

```r
local({
  priv <- new.env(parent = baseenv())
  sys.source("/path/to/positron_atlas_kernel.R", envir = priv)
  options(.positron_atlas_env = priv)
  invisible(NULL)
})
```

After this:
- `ls()` in globalenv returns `""` (clean).
- `getOption(".positron_atlas_env")$ping()` returns the JSON result.
- `getOption(".positron_atlas_env")$HELPER_VERSION` returns the version string.

Evidence: probe-02-loading.R; Positron probe `q2_bootstrap`, `q2_globalenv_clean`,
`q2_ping`, `q2_version`.

### Version-based reload

Compare `getOption(".positron_atlas_env")$HELPER_VERSION` to the expected version.  If they
differ (or the option is NULL), re-run the bootstrap code.  `KernelBridge.ensureLoaded` on
the host already handles this: it calls `bootstrapCode(path, version)` on every new panel
and retargets after a session restart.  The R bootstrap is idempotent.

---

## 3. Resolving variables and expressions

`eval(parse(text = expr), envir = globalenv())` resolves variables and safe expressions
from the user's global environment.

### Safe expression grammar

A regex-based validator gates what may be passed as the `variable` argument:

```
name     := [A-Za-z.][A-Za-z0-9._]*
expr     := name ( "::" name )?
             ( "$" name | [[" quoted_name "]] | [[ integer ]] )*
```

Tested patterns and results:

```
df              → safe=TRUE   resolves to data.frame
my.df           → safe=TRUE
.hidden_var     → safe=TRUE
df$x            → safe=TRUE   resolves to integer vector
df[["y"]]       → safe=TRUE   resolves to numeric vector
base::pi        → safe=TRUE   resolves to 3.14159...
pkg::obj        → safe=TRUE
df$col$nested   → safe=TRUE   (for nested list columns)

system('ls')    → safe=FALSE  blocked
1 + 1           → safe=FALSE
rm(df)          → safe=FALSE
df; system(…)   → safe=FALSE
get('df')       → safe=FALSE
(function()…)() → safe=FALSE
df[1,]          → safe=FALSE  (row indexing not needed)
```

Evidence: probe-05-variables.R — both `is_safe_expr()` and `safe_resolve()` match expected
results.

### Input for W1-B S1 (R forms to allow)

Whitelist additions for R: `df$col`, `pkg::df$col`, `x[["name"]]`, `x[[1]]`, and
combinations thereof.  The pattern above is a strict subset; it already rejects
`df[1,]`, `df[df$x>2,]`, and all function calls.

---

## 4. `dataExplorer.getContext()` for an R data frame

After `View(spike_df)` from a silent evaluateCode, `positron.dataExplorer.getContext()`
returns:

```json
{
  "displayName": "spike_df",
  "source": {
    "sessionId": "r-8955c8ef",
    "languageName": "R"
  },
  "shape": ...,
  "unfilteredShape": ...,
  "rowFilters": ...,
  "sortKeys": ...,
  "cursor": ...
}
```

Top-level keys: `displayName`, `shape`, `unfilteredShape`, `rowFilters`, `sortKeys`,
`cursor`, `source`.  Source keys: **`sessionId`** and **`languageName`** (not `languageId`
as Python has).  The session ID has the form `"r-XXXXXXXX"`.

The active tab label is `"Data: spike_df"`.

Design note: to detect R sessions from the context, check
`source.languageName === 'R'` or look up `positron.runtime.getSession(source.sessionId)`
and read `runtimeMetadata.languageId`.

Evidence: probe `q4_de_context` (second Positron run) — `hasContext: true`,
`displayName: "spike_df"`, `sourceSessionId: "r-8955c8ef"`, `sourceKeys: ["sessionId","languageName"]`.

---

## 5. Background work

### mirai daemons (v2.7.3 API)

mirai v2 changed its API.  Key differences from v1:
- `is_mirai_resolved(m)` → **`unresolved(m)`** (TRUE = still running)
- `m$data` → **`m[]`** to retrieve the result
- `daemons()` with no args errors; use **`status()`** to inspect daemon state
- `stop_mirai(m)` cancels a running task

```r
daemons(2)           # start 2 background daemons
m <- mirai({ Sys.sleep(0.1); list(ok=TRUE, result=1+1) })
unresolved(m)        # → TRUE  (non-blocking)
# ... main R console is free ...
while (unresolved(m)) Sys.sleep(0.05)
m[]                  # → list(ok=TRUE, result=2)
```

Errors propagate as `miraiError` objects: `is_mirai_error(m[])` → TRUE,
`conditionMessage(m[])` → "test error from daemon".

### Console stays usable

`mirai({ Sys.sleep(2); 42 })` does not block the main thread.  `2+2 = 4` runs immediately
while the daemon sleeps.  Confirmed: daemon resolved after 2.1 s, main was responsive.

Evidence: probe-04-background.R, `--- Non-blocking check ---`.

### Transfer cost: 1M × 50 double matrix (400 MB)

| Method                      | Time (s) |
|-----------------------------|----------|
| mirai serialization (RAM)   | 0.965    |
| writeBin to temp file       | 0.261    |
| readBin in daemon           | 0.099    |
| **file total (write+read)** | **0.360**|

**Recommendation: write to a temp file and pass the path to the daemon.**
The file approach is 2.6× faster for large matrices and avoids doubling peak RAM usage.
The Python helper already uses job-directory files; the R helper should do the same.

Evidence: probe-04-background.R, `--- Transfer cost ---`.

### Cancellation

`stop_mirai(m)` interrupts a running daemon task immediately.  After cancellation, `m[]`
returns an error value (not a `miraiError`; `is_mirai_interrupt(m[])` returns FALSE with
`stop_mirai` — the error class is `errorValue try-error`).

For cooperative cancellation, write a flag file and poll it inside the daemon.  The daemon
exits cleanly via `break`.

Evidence: probe-04-background.R, `--- Cancellation ---`.

### Restart behavior

mirai daemons are OS subprocesses.  When the R session restarts (Positron kills the R
process), the daemons are also killed (they communicate via IPC sockets tied to the
session).  On session restart, `KernelBridge` calls `ensureLoaded(force=true)` → the
bootstrap re-runs → `daemons(n)` re-creates the daemons.

### Blocking fallback (without mirai)

If mirai is not installed, the helper runs the heavy work synchronously in the main R
thread.  It returns a fake `status` with `stage='done'` immediately (no polling needed).
The host's `waitForJob` poll loop will see `stage='done'` on the first call and return.
The drawback is that the console is blocked during compute.

---

## 6. Column kinds

Tested on data.frame, tibble, and data.table.

| R class / type    | class            | typeof    | NA detection   | Notes                              |
|-------------------|------------------|-----------|----------------|-------------------------------------|
| numeric           | numeric          | double    | `is.na()`      | Standard IEEE 754 NA               |
| integer           | integer          | integer   | `is.na()`      |                                     |
| character         | character        | character | `is.na()`      | `NA_character_`                    |
| logical           | logical          | logical   | `is.na()`      | `NA` (bare)                        |
| factor            | factor           | integer   | `is.na()`      | Levels separate; `as.integer()` gives codes |
| Date              | Date             | double    | `is.na()`      | Days since 1970-01-01; `as.numeric(as.Date("2024-01-01")) = 19723` |
| POSIXct           | POSIXct/POSIXt   | double    | `is.na()`      | Seconds since epoch; `attr(x,"tzone")` |
| difftime          | difftime         | double    | `is.na()`      | `attr(x,"units")` for unit        |
| list-column       | AsIs             | list      | varies         | Report as unsupported type         |
| integer64 (bit64) | integer64        | double    | `is.na()`*     | *only when assigned via `x[i]<-NA` |

**POSIXct timezone**: when no tz is set, `attr(x,"tzone")=""` (uses system local time).
Numeric representation differs from UTC by the local offset.  The R helper must normalize to
UTC seconds for the binary file and store the timezone string in the description JSON.

**integer64**: stored as `typeof = "double"` (special NaN sentinel for NA).  `is.na()`
works for vector elements assigned via `x[i] <- NA`; `as.double()` converts to regular
doubles with standard NA.  The R helper should convert integer64 to double for binary files.

**Rownames**: default rownames are character vectors `"1"`, `"2"`, …  Custom rownames are
character strings.  They are not part of the data columns and should be ignored unless the
user explicitly includes them.

**tibble**: `class = tbl_df/tbl/data.frame`; inherits `data.frame`; column classes
identical to base data.frame; `is.data.frame(tb) = TRUE`.

**data.table**: `class = data.table/data.frame`; inherits `data.frame`; `.SD` and
key-based access work normally.

Evidence: probe-03-columns.R.

---

## 7. `View(x)` and the Data Explorer

**Yes: `View(x)` from a silent `evaluateCode` opens the Data Explorer.**

After `View(spike_df)`:
- A new tab labeled `"Data: spike_df"` appears and becomes active.
- Calling `View()` a second time opens a second tab with the same name.
- `View()` returns `NULL` invisibly → evaluateCode result is `null`, no echo.

This is the R equivalent of Python's `%view df` magic.  The R bootstrap can use
`View(x)` to open a variable in the Data Explorer when `atlas_open` semantics are needed
from the extension host (see Q8 below).

Evidence: probe `q7_tabs` → `[{label:"Data: spike_df", isActive:true}]` before second
View; `q7_tabs_after_view` → two tabs after.

---

## 8. Comms from R code — go/no-go

**NO-GO for R 0.1.0.**

An R-side comm API (equivalent to Python's `import comm; comm.open(…)` used by the Python
helper's `positron_atlas.open(df)` function) **does not exist** in ark-based R sessions.

Probes:
- No `positron` R package installed or loadable.
- No `ark` R namespace accessible.
- `tools:positron` appears on the R search path (injected by Positron) but contains no
  comm or messaging functions.
- Grepping all loaded namespaces for `comm`, `Comm`, `rpc`, `Rpc` returns only unrelated
  matches from base packages.
- `asNamespace("ark")` and `asNamespace("positron")` both fail.

The search path in a fresh R session is:
```
.GlobalEnv, tools:rstudio, tools:positron, package:stats, package:graphics,
package:grDevices, package:utils, package:datasets, package:methods, Autoloads, package:base
```

No `.PositronEnv` or hidden environment contains comm functions.

**Design note**: the R helper cannot initiate a comm to the extension host.  The host
initiates all communication via `evaluateCode`.  An R equivalent of `atlas_open(df)` is
therefore not possible in 0.1.0 without changes to ark or Positron itself.

Evidence: probes `q8_comm_positron`, `q8_comm_irkernel`, `q8_positron_ns`, `q8_ark_ns`,
`q8_comm_grep`, `q8_search_path`.

---

## 9. Dependencies

Packages available on this machine (user library, R 4.5.1):

| Package    | Version  | Role                                        |
|------------|----------|---------------------------------------------|
| jsonlite   | 2.0.0    | Required — JSON encode/decode               |
| uwot       | 0.2.5    | Exact UMAP (`uwot::umap`)                  |
| mirai      | 2.7.3    | Async background work (v2 API)             |
| callr      | 3.8.0    | Alternative async (new process, more overhead) |
| data.table | 1.17.8   | Input type support                          |
| tibble     | 3.3.1    | Input type support                          |
| bit64      | 4.6.0.1  | integer64 column support                    |

**Minimum required**: `jsonlite`.

**Recommended**: `uwot` (exact UMAP), `mirai` (async).

**Fallback policy**:
- Without `mirai`: fall back to blocking compute in the main R thread.  The host's
  `waitForJob` sees `stage = 'done'` on the first poll (no background job).
- Without `uwot`: skip `exact_umap` / `anchor_umap`; return
  `{ok:false, error:"uwot is not installed", unsupported:true}`.

Base R functions `prcomp` (PCA), `writeBin` (binary file output), and `readBin` are
always available.  `uwot::umap(500×20)` completes in ~0.4 s on this machine.

Evidence: probe-06-deps.R.

---

## Design

### Loading

Bootstrap code (host sends this once per session via `evaluateCode`):

```r
local({
  priv <- new.env(parent = baseenv())
  sys.source("/path/to/positron_atlas_kernel.R", envir = priv)
  options(.positron_atlas_env = priv)
  invisible(NULL)
})
```

Returns `null` (invisible NULL) → host sees no error.  Reload when
`getOption(".positron_atlas_env")$HELPER_VERSION` differs from the expected version.

### Call convention: host → R

Host prepares a single JSON array string of arguments:

```ts
// In kernelBridge.ts (R variant):
function rCallCode(fn: string, args: unknown[]): string {
  const payload = JSON.stringify(args);
  return `(function() {
    local({
      e <- getOption(".positron_atlas_env")
      if (is.null(e)) return('{"ok":false,"error":"__not_loaded__"}')
      args <- jsonlite::fromJSON(${rStr(payload)}, simplifyVector=FALSE)
      do.call(e$${fn}, args)
    })
  })()`;
}
```

Inside the R helper, every exported function accepts the same decoded args:

```r
ping <- function() jsonlite::toJSON(list(ok=TRUE, version=HELPER_VERSION), auto_unbox=TRUE)

describe <- function(name, opts_json="{}") {
  opts <- jsonlite::fromJSON(opts_json, simplifyVector=FALSE)
  df <- get_frame(name)
  # ...
  jsonlite::toJSON(result, auto_unbox=TRUE, na="null")
}
```

**Always return a JSON string.** Never return a bare R value; never return NA.

### Job model

```
create_job(name, job_dir, opts_json)   → {"ok":true,"jobId":"r-job-XXXX"}
  stores list(df=df, job_dir=job_dir) in .jobs[[jobId]]

prepare(job_id, opts_json)             → {"ok":true,"jobId":…,"stage":"running",…}
  dispatches mirai({ do_prepare(.data, .opts) }, .data=job$df, .opts=opts) or runs synchronously

status(job_id)                         → {"ok":true,"jobId":…,"stage":"running"|"done"|"error",…}
  if (unresolved(job$mirai)) return running else finalize and return done

cancel(job_id)                         → {"ok":true}
  stop_mirai(job$mirai) if running

cleanup(job_id)                        → {"ok":true}
  unlink(job$job_dir, recursive=TRUE); .jobs[[job_id]] <- NULL
```

For the **blocking fallback** (no mirai): `prepare` runs synchronously and returns
`stage="done"` immediately.

### Background work

```r
daemons(2)  # on helper load

prepare_async <- function(df, opts, job_dir) {
  mirai({
    # Heavy work: PCA, neighbor index, binary files
    result <- do_prepare(.df, .opts, .job_dir)
    result  # returns a list; daemon serializes it
  }, .df = df, .opts = opts, .job_dir = job_dir)
}
```

Pass large data as a **temp file path**, not in-memory:

```r
# Faster: 400 MB matrix via file (0.36 s) vs in-memory (0.96 s)
mat_path <- file.path(job_dir, "matrix.bin")
writeBin(as.vector(mat), mat_path, endian = "little")
m <- mirai({ readBin(.path, "double", n=.n, endian="little") }, .path=mat_path, .n=nrow*ncol)
```

### Binary file format

Same layout as the Python helper: little-endian binary files.

```r
writeBin(as.single(xy_mat),    file.path(job_dir, "xy.bin"),     endian = "little")  # float32
writeBin(as.integer(codes),    file.path(job_dir, "codes.bin"),  endian = "little")  # int32
writeBin(as.double(scores),    file.path(job_dir, "scores.bin"), endian = "little")  # float64
```

For NA: convert numeric NA → `NaN` before writing (IEEE 754 NaN is preserved).  For integer
columns with NA: convert to float32 with NA → NaN.

### Dependency policy

```r
HAS_UWOT  <- requireNamespace("uwot",  quietly = TRUE)
HAS_MIRAI <- requireNamespace("mirai", quietly = TRUE)

exact_umap <- function(job_id, params_json = "{}") {
  if (!HAS_UWOT) {
    return(jsonlite::toJSON(
      list(ok = FALSE, error = "uwot is not installed (install.packages('uwot'))",
           unsupported = TRUE), auto_unbox = TRUE))
  }
  # ...
}
```

---

## Capability list

Mapping from `bridge.call('name')` sites to R 0.1.0 support.

### Core — implement in R 0.1.0

| Function            | Status         | Notes                                                 |
|---------------------|----------------|-------------------------------------------------------|
| `ping`              | core           | Returns `{ok:true, version}`                          |
| `list_frames`       | core           | `ls()` in globalenv filtered to data frames           |
| `describe`          | core           | Column names, types, row count                        |
| `create_job`        | core           | Store df reference + job dir                          |
| `status`            | core           | Poll mirai; return `{stage,progress,message}`         |
| `cancel`            | core           | `stop_mirai(job$mirai)`                               |
| `cleanup`           | core           | Remove job dir + env entry                            |
| `prepare`           | core           | Standardize, PCA, neighbor index, anchor sample       |
| `project`           | core           | Place from neighbors (base R fallback for Rust)       |
| `estimate_projection` | core         | Approximate FLOP count                                |
| `colors`            | core           | Numeric / categorical color encoding                  |
| `sizes`             | core           | Size encoding from numeric column                     |
| `hist_values`       | core           | Filter thresholds for histogram                       |
| `histogram`         | core           | Bin counts for histogram                              |
| `row`               | core           | Single-row hover data                                 |
| `rows`              | core           | Batch row access                                      |
| `texts`             | core           | Text column for search / hover                        |
| `search`            | core           | Full-text search in a column                          |
| `selection_frame`   | core           | Subset data frame from lasso/brush mask               |
| `compare_selection` | core           | Group comparison statistics                           |
| `describe_groups`   | core           | Cluster naming from top-N terms                       |
| `add_coordinates`   | core           | Append xy columns to frame                            |

### Extended — unsupported in R 0.1.0

| Function              | Status                   | Reason                                                |
|-----------------------|--------------------------|-------------------------------------------------------|
| `exact_umap`          | unsupported if uwot absent | Return `{ok:false,unsupported:true}` when uwot missing |
| `anchor_umap`         | unsupported              | Complex; skip for 0.1.0                               |
| `prepare_overlay`     | unsupported              | Layer feature; not in R 0.1.0                         |
| `project_overlay`     | unsupported              | Layer feature                                         |
| `remove_overlay`      | unsupported              | Layer feature                                         |
| `overlay_rows`        | unsupported              | Layer feature                                         |
| `hist_values_overlay` | unsupported              | Layer feature                                         |
| `describe_overlay`    | unsupported              | Layer feature                                         |
| `search_overlay`      | unsupported              | Layer feature                                         |
| `overlay_selection_frame` | unsupported          | Layer feature                                         |
| `export_datamapplot`  | unsupported              | Python-only package (datamapplot)                     |
| `write_labels`        | unsupported              | Extended; skip for 0.1.0                              |
| `time_values`         | unsupported              | Extended; skip for 0.1.0                              |
| `tracks`              | unsupported              | Extended; skip for 0.1.0                              |
| comm-based API        | NO-GO                    | No R-side comm mechanism; see §8                      |

---

## Risks

1. **evaluateCode error shape**: the thrown value has keys `{code, data, message, name}`
   but is a plain JS object, not a JS Error.  `String(e) = '[object Object]'`.  The host
   must catch R errors with `e.message` (or `JSON.stringify(e)`) rather than `String(e)`.
   The existing Python error path uses `parsed.error` from the JSON string; for R the same
   path works (helper catches errors and returns `{"ok":false,"error":"…"}`).

2. **Serialized execution**: evaluateCode calls are queued by the R kernel.  Status polling
   during a long `prepare` job cannot happen simultaneously.  The R helper must yield quickly
   from each evaluateCode call; the heavy work runs in a mirai daemon.

3. **NA as top-level result**: returning bare NA from evaluateCode throws.  Helpers must
   always return JSON strings.

4. **mirai v2 API**: older code using `is_mirai_resolved(m)` or `m$data` will fail.  The
   R helper targets mirai ≥ 2.0 (`unresolved(m)`, `m[]`).

5. **POSIXct timezone**: local-tz POSIXct has `attr(tzone)=""` and a different numeric
   value from UTC.  Normalize to seconds-since-epoch in UTC before writing binary files.

6. **dataExplorer context — languageName not languageId**: For R sessions, the source
   object returned by `getContext()` has `languageName: "R"` but no `languageId` field
   (Python has `languageId: "python"`).  The host should detect R via
   `positron.runtime.getSession(source.sessionId).runtimeMetadata.languageId`.

7. **No R-side API**: there is no path to implement `atlas_open(df)` from R code without
   changes to ark or Positron.  The 0.1.0 R workflow is host-initiated only (Variables
   pane, Data Explorer toolbar, Command Palette).
