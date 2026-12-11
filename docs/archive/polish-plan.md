# Polish plan (from review-2026-11-25.md)

> **Archived 2026-12-11.** All items are done except two W4-A gaps (see that section).
> The plan is not maintained; the code and `docs/architecture.html` are authoritative.

Goal: a solid, polished 0.1.0 with Python **and R** support, where the code, docs, README and
marketplace page all feel complete. Item IDs (B1, S2, P1, M3 …) refer to
`research/review-2026-11-25.md`.

**Decisions (Jeroen, 2026-11-25)**

- **Spelling:** US English in the README, help texts, UI strings and new comments.
- **Icon:** the docs agent drafts it (SVG source plus 128 and 256 px PNG). It can be replaced later.
- **Planning docs:** moved to `docs/archive/` with a "not maintained" README.
- **Kernel module split:** yes (W2-F).
- **Biome:** a full format pass, in its own commit (W4-A).
- **R support:** in 0.1.0, for `data.frame`, tibble and `data.table` (track R0–R3).
- **Open VSX publishing:** later. The release workflow attaches the VSIXes to a GitHub Release only.

## How the work runs

- **The main agent is the orchestrator only.**
  - It spawns workers, merges branches and runs the gates.
  - It does not write feature code itself.
  - Reviewing is also delegated: after each worker finishes, a separate **review agent** with a
    fresh context (no worker report) checks the branch against this plan's to-do list and
    returns a verdict.
  - The main agent only merges branches that get a PASS.
- **One git worktree per workstream** (`isolation: "worktree"`), on branch `polish/<id>`.
- **File ownership is exclusive within a wave**, so branches merge without conflicts.
  - The one shared spot is the `test:harness` line in `package.json`.
  - Workers only *append* scenarios to the end of that line; the merge keeps both sides.
- **Local `main` is ahead of `origin`**, and worktrees start from origin. **Every brief starts
  with:** `git rebase main`, then check that the main tip (`git rev-parse main`) is in `git log`.
- **Merging is local into `main`.** Nothing is pushed or opened as a PR unless Jeroen asks.

### Rules that go into every brief

1. Author is Jeroen Janssens only. **No `Co-Authored-By` or other trailer** in any commit.
2. Stay inside the files the stream owns. If something outside them needs to change, stop and list
   it in the report instead.
3. Follow CONTRIBUTING.md:
   - Positron theme tokens.
   - The shared controls.
   - Both hosts (`atlasPanel.ts` and `test/harness/host.js`) handle every message the same way.
   - Harness scenarios assert on drawn pixels.
   - `docs/architecture.html` stays in sync with protocol, kernel API, files and dependencies.
4. Python goes through `uv` only, never `pip`. R packages come from the user library; never
   install into the system library without asking.
5. Before reporting, run these gates and paste the tail of each:
   - `npm run check`, `npm test`, `npm run test:py`, `npm run build`;
   - the harness scenarios the stream touches;
   - `npm run test:r` (from R1 onward).
6. The report must contain:
   - a **checklist per to-do item, with evidence** (test name, scenario, command output);
   - for each new test, proof that it **fails without the change**;
   - an honest **"not done / unsure" list**.
7. Small commits, each with a message in the repo's style (`Area: what changed`).

### Merge protocol (main agent, per branch)

1. The review agent returns PASS. If it returns FAIL, the main agent sends the findings back to
   the same worker (SendMessage), and the worker fixes them.
2. `git log --format=%B main..polish/<id> | grep -i co-authored` must be empty. Strip any trailers.
3. `git diff --stat main...polish/<id>` and `--diff-filter=D`: nothing outside the owned files
   changes or is deleted.
4. `git merge --no-ff polish/<id>`, then run the gates on main.
5. The Positron e2e runs at the end of every wave that touched the host, keybindings, comms or a
   kernel helper. It is run by a dedicated **e2e agent**, not the main agent.

---

## Wave 1: seven streams in parallel

### W1-A `polish/kernel`: Python kernel fixes

**Owns:** `python/**`, new `test/harness/scenario-hist-overlay.json`.

- [x] **B1:** `hist_values_overlay` uses `job.path(fname)` instead of `job.job_dir`.
  - Add `@_guard`.
  - Add a pytest that calls it on an overlay layer; it must fail on the current main.
  - Add a harness scenario for the histogram filter on an added layer, which checks that filtered
    points disappear (pixels).
- [x] **B4:** `pl.Utf8` → `pl.String` (lines 236, 2195, 2199). Check that `pl.String` exists in the
  oldest polars that `python/pyproject.toml` allows.
- [x] **B5:** the message for a missing datamapplot does not assume an installer.
- [x] **P8:** `rows()` batches its row access:
  - one `iloc[idx]` call for pandas;
  - numpy indexing on the narwhals path (`:361`);
  - a micro-benchmark in `docs/benchmarks.md`.
- [x] **P9:**
  - Cap `_JOBS` with an LRU (keep the 8 most recent) and free the evicted jobs.
  - Add `cleanup_all()` for the host to call on startup.
  - Test that eviction drops the references.
  - Report the function name and signature (W1-B calls it).
- [x] **Docs:**
  - Docstrings for `dims` (getter and setter).
  - `annotate()` says that image rows show the image.

### W1-B `polish/host`: extension host hardening and friendly errors

**Owns:** `src/extension/**`, `src/viewer/main.ts`, `test/harness/host.js`, `test/harness/server.py`,
new tests for these files. In `package.json`, only `activationEvents`.

- [x] **B2:** the four `.catch(() => null) as any` overlay calls in `atlasPanel.ts` (around lines 1073,
  1104, 1116 and 1136) change:
  - they log to the output channel;
  - they send an error to the webview;
  - their results are typed;
  - `host.js` mirrors the change.
- [x] **S1:** the host checks `prepareOverlay.variable` before passing it on.
  - Allowed: names, attribute access, and `[...]` with a string or integer literal.
  - Anything else is rejected, with a clear message in the webview.
  - Add a vitest table of accepted and rejected inputs.
  - Mirror the check in `host.js`.
  - Keep the check language-neutral; R3 adds the R forms (`df$col`, `env[["x"]]`).
- [x] **B3 + S2 (`images.ts`):**
  - Use a `path.relative` containment check.
  - Paths outside the workspace (absolute, or escaping with `..`) get the same ask/always/never
    permission as http(s).
  - Allow only image file extensions, and check the magic bytes for raster formats.
  - Add tests, including the `/proj-evil` sibling case and `~/.ssh/id_rsa`.
- [x] **S3:** `saveVideo` uses `path.basename(m.filename)`.
- [x] **S5:** `server.py /write-abs` writes only under the job root or a temp dir.
- [x] **S6:** the viewer error uses `textContent`.
- [x] **Friendly empty and error states:**
  - No Python session → a notification with an action that starts one.
  - Unsupported object, or no numeric columns → one message that names the variable and lists
    what is supported.
  - No stack traces from inside `comm`.
  - A Positron e2e scenario for the no-session case.
  - Phrase these messages for "a Python or R session", so R3 does not need to rewrite them.
- [x] Call the kernel's `cleanup_all()` (from W1-A) when the helper first loads, only if the
  function exists.
- [x] **P10:** check whether `onStartupFinished` is needed. Drop it if not, and report the evidence.
  — **Done as "keep"**: restored in commit `6875208`; without it `import positron_atlas` fails in
  a fresh session (`src/extension/extension.ts:174`).
- [x] **M11 (part):** a typed shim for `(p as any).dataExplorer` (`extension.ts:235`).

### W1-C `polish/perf`: webview hot paths

**Owns:**
- `src/webview/atlas/{labels,render,colors,view3d}.ts`
- `src/webview/labels/**` and `src/webview/select/**`
- in `renderer.ts`: `filterPassCount` and `projectAll3D` only
- in `atlas.svelte.ts`: `prepareDirty` and the onViewChange hookup only
- `test/harness/scenario-perf-*.json` and `docs/benchmarks.md`

- [x] **First, measurement:** `scenario-perf-1m.json`.
  - 1M points, labels on (column and clusters), in 2D and 3D.
  - A 2 s synthetic pan.
  - Record p50/p95 frame time and the time spent in `updateLabels` (`performance.mark`).
  - Put the numbers from before the change in `docs/benchmarks.md`.
- [x] **P1:** cache coarse `placeGroupLabels` by (xy identity, codes identity, hash of the options).
  - When only the camera changes, recompute just the zoom-dependent parts.
  - Cache `groupWorldZ` and the group mean color.
  - Throttle with rAF in the `ready` phase.
  - Add a unit test: the same inputs do not rescan, and a changed input does.
- [x] **P2:** store the visible count on the `FilterAttribute` when it is built. `filterPassCount`
  becomes O(sets).
- [x] **P3:** add a `memoByIdentity` helper.
  - Use it for `filterForCodes`, `buildHistFilterValues`, the gathers and `_splitBySymbolCode`.
  - Cache the size min/max when `sizeValues` is set.
- [x] **P4:** `projectAll3D` inlines the matrix and allocates nothing per point. Test that the result
  matches `vp.project` within 1e-4.
- [x] **P5:** the lasso pre-filters through the HitIndex cells.
- [x] **P6:** compute the palette RGB once.
- [x] **P7:** `prepareDirty` without `JSON.stringify`.
- [x] Rerun the perf scenario and add the numbers from after the change. The existing label,
  filter and 3D scenarios still pass.

### W1-D `polish/docs`: docs, wording and the marketplace page

**Owns:**
- `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `PLAN.md`, the moves under `docs/`,
  `examples/README.md` and `media/`;
- the metadata in `package.json` (`icon`, `galleryBanner`, `keywords`, `preview`, `pricing`,
  command titles, `menus.commandPalette`);
- strings only in `src/webview/help.ts` and `src/webview/components/**` (text changes only, no
  logic).

- [x] **Archive** `PLAN.md`, `docs/*-plan.md` and `docs/spikes` into `docs/archive/`, and add a
  `docs/archive/README.md`.
  - Fix every link to them (README:232 → CONTRIBUTING).
  - Do not touch `docs/r-support.md` (owned by R0).
- [x] **CHANGELOG:** Keep a Changelog form, `## [0.1.0] - Unreleased` / `### Added`, grouped by area.
  - Every feature listed in the review, cross-checked against `git log --oneline`.
  - Leave a `#### R` heading with a TODO marker for R3.
- [x] **README restructure** (outline in the review):
  - Quick start, Requirements, Install (Releases first), Using Atlas, Python API table, Settings,
    Shortcuts, Privacy, Troubleshooting/FAQ, Limitations, Contributing, License.
  - Requirements says "a Python session (R support: see below)", with a short R section stub that
    R3 fills in.
  - The developer content moves to CONTRIBUTING.
  - Images use the fixed paths `docs/images/{hero.gif,labels-around.png,3d.png,grid.png,annotations.png,data-explorer.png}`.
    Wave 3 fills these files in; until then the README has commented-out image tags.
  - Check every claim against the code.
- [x] **Wording, US English:**
  - colour→color, centre→center, labelled→labeled, and so on, in the README, help.ts and the UI
    strings.
  - "map", not "plot".
  - For the histogram, "drag a range", not "brush".
  - "layer", not "overlay", in user-visible text.
  - The specific fixes from the review.
  - `test/help.test.ts` passes.
- [x] **Command titles:**
  - Sentence case.
  - Hide the pure navigation commands from the Command Palette (`"when": "false"`). The
    keybindings keep working.
  - `command-coverage.test.ts` passes.
- [x] **Icon and marketplace metadata:**
  - Draft `media/icon.svg` and export it to `media/icon.png` at 128 and 256 px.
    - Use a simple scatter or map motif that reads at 16 px.
    - Check it on light and dark backgrounds, and put a screenshot in the report.
  - Add `icon`, `galleryBanner`, `preview: true`, `pricing: "Free"` and more keywords (including `r`).
  - `test/packaging.test.ts` passes, and the icon is in the VSIX (`unzip -l`).
- [x] `examples/README.md` lists notebook 04.
- [x] **Accessibility:**
  - `aria-label` on every icon-only button (string changes only).
  - The README names the color-vision palette.

### W1-E `polish/ci`: CI, release and guard tests

**Owns:**
- `.github/**`
- the new `test/keybindings-sync.test.ts`
- `src/webview/vscode.ts` and `test/binary.test.ts` (M9)
- the new `scripts/release*.mjs`

- [x] **S4:**
  - `permissions: { contents: read }` in CI.
  - All actions pinned to SHAs, with a `# vX.Y.Z` comment.
  - `.github/dependabot.yml` for github-actions and npm, weekly.
- [x] **`release.yml`:** runs on a `v*` tag.
  - Reuses the build matrix.
  - Checks that the tag matches the versions in `package.json`, the kernel and Cargo (and the R
    helper once it exists: the check skips it while the file is missing).
  - Creates a GitHub Release with the 6 VSIXes, using the CHANGELOG section as the notes.
  - Only that job gets `contents: write`.
  - No marketplace publishing.
- [x] **M7:** a vitest that cross-checks the `bindings.ts` actionIds against the `positronAtlas.nav.*`
  commands and keybindings in `package.json`. It must fail when one is removed.
- [x] **M9:** delete `bytesToBase64` and `float32ToBase64`, and their tests.

### R0 `polish/r-spike`: how R works in Positron (findings, no product code)

**Owns:** the new `docs/r-support.md` and the new `test/e2e/spike-r/**` (throwaway, may be
deleted before merging).

R0 answers each question below **in real Positron with an R session**. The answers are backed by
a script or an e2e run, not by documentation.

1. **`evaluateCode('r', …)`:**
   - What does it return for a character scalar? Is it reliably JSON-safe?
   - Is it silent (no console echo, no history entry)?
   - Does it block the console?
   - What happens to errors and warnings?
2. **Loading the helper:**
   - `sys.source(path, envir = <private env>)` or `source(local = env)`.
   - Store the env as an attribute in a hidden location (`options()` or a `.positron_atlas`
     object in a hidden env), so `ls()` in the user's global env stays clean.
   - Reloading when the version changes.
3. **Resolving variables:**
   - From `globalenv()`, plus expressions (`df$x`, `obj[["x"]]`).
   - The safe subset to allow (input for the S1 R forms).
4. **Data Explorer context for R:**
   - What `dataExplorer.getContext()` returns for an R data frame.
   - How the variable name or expression is given.
5. **Background work:**
   - Can `mirai` daemons (or `callr::r_bg`) run prepare/project while the console stays free?
   - Host polling through `evaluateCode` of `status(job)`.
   - Cancellation.
   - What happens on R restart.
   - Measure the cost of copying a 1M×50 numeric matrix to the daemon: shared temp file vs
     serialization.
6. **Columns:**
   - data.frame, tibble and data.table column kinds: numeric, integer, factor, character,
     logical, Date, POSIXct, list-columns.
   - What `NA` looks like in each.
   - Row names.
7. **Selection frames:** whether `View(x)` opens the Data Explorer from a silent `evaluateCode`
   (the R counterpart of `%view`).
8. **Python API equivalent:**
   - Does ark support comms opened from R code?
   - Write a go/no-go note for an R API (`atlas_open(df)`). It is not built in 0.1.0 unless this
     is trivial.
9. **Dependencies:** the minimum set the R helper needs.
   - Proposal: `jsonlite` required; `uwot` for exact UMAP; `mirai` for background work.
   - Fall back to blocking when `mirai` is missing.

**Output:** `docs/r-support.md`, containing:
- the answer to each question, with evidence;
- the chosen design: loading, the job model, background work, the dependency policy;
- a **capability list**, i.e. which kernel functions R supports in 0.1.0 and which it reports as
  unsupported.

### R1 `polish/kernel-contract`: a language-neutral contract and conformance suite

**Owns:** the new `docs/kernel-contract.md`, the new `test/contract/**`, the new
`npm run test:contract` and `npm run test:r` scripts (append-only in `package.json` `scripts`).

- [x] **`docs/kernel-contract.md`:** every helper function the host calls (grep the
  `bridge.call('…')` names in `src/extension`).
  - Its arguments, its JSON result (fields and types), the job-directory files it writes (name,
    dtype, shape, endianness), and its error shape (`{ok:false,error}`).
  - Which functions are "core" (needed to open, place, color, hover, search and label) and which
    are "extended" (overlays, datamapplot, tracks, write_labels, the comm API).
  - Note the functions W1-A adds (`cleanup_all`, the `hist_values_overlay` fix).
- [x] **`test/contract/`:** a driver that runs a helper in a subprocess behind one interface:
  `call(fn, ...args) -> json`, with the job dir on disk.
  - The Python driver, plus a stub R driver (an `Rscript` long-running process speaking JSON
    lines over stdin and stdout). The stub may be a skeleton until R2.
  - Fixtures: small deterministic frames (numeric, categorical, NA, dates, strings).
  - Cases for each core function. They check shapes, dtypes, invariants and tolerances, not
    implementation-specific values (for example, anchors are a subset of rows, placement is
    within tolerance of the Python output).
  - Mark the extended cases so a helper can declare "unsupported" through `capabilities()`.
- [x] `npm run test:contract` runs against Python. It must pass on main.
- [x] `npm run test:r` runs against R and skips cleanly when `Rscript` is not available.

**Wave 1 exit:**
- All seven branches are merged.
- The full gates pass on main, along with `npm run test:harness` and `npm run test:contract`.
- The e2e agent runs `npm run test:e2e` and reports the results.
- The main agent reads `docs/r-support.md`. If a blocking question is unresolved (for example,
  `evaluateCode` for R is unusable), stop and ask Jeroen before R2 starts.

---

## Wave 2: six streams in parallel

### W2-A `polish/panel-refactor`: M1 + M8, preparing for multiple languages

**Owns:** `src/extension/atlasPanel.ts`, the new `src/extension/panel/**`, `src/shared/protocol.ts`
(types only).

- [x] A typed handler map instead of the `onMessage` switch, where the compiler enforces
  exhaustiveness. Split it into `panel/projection.ts`, `overlays.ts`, `exports.ts` and
  `selection.ts`.
- [x] **M8:** `JobStatus.result` becomes `unknown` plus a union per task.
- [x] Collect every Python-specific line in the panel behind one small `KernelLanguage`
  interface. Python stays the only implementation in this wave; R3 adds R. This covers:
  - the module path;
  - `%view`;
  - the `'python'` literals;
  - the session filtering (`atlasPanel.ts:214, 280, 608`).
- [x] No change in behavior: vitest, the harness and `host-coverage.test.ts` pass, and the e2e
  agent reruns `test:e2e`.

### W2-B `polish/renderer-refactor`: M2 + M5 + M11 (deck.gl)

**Owns:** `src/webview/render/**` and `src/webview/color/**`.

- [x] The `push*Layers` closures move into `render/layers/*.ts` as pure functions. `render()`
  only orchestrates.
- [x] Unit tests for at least the base and labels builders.
- [x] `hexToRgbTriple` becomes an import from `colormaps.ts`; `composite.ts` wraps the shared parser.
- [x] A `DeckParams` type replaces the `parameters: … as any` casts.
- [x] Every harness scenario draws exactly the same pixels as before.
  - Check this with a pixel-diff script in `test/harness/` that compares before and after
    screenshots.

### W2-C `polish/components`: M6

**Owns:**
- `ShapeLayer.svelte`, `AnnotateTab.svelte`, `src/viewer/ViewerApp.svelte`, and the structure of
  `src/webview/help.ts`;
- the new `atlas/shapeInteraction.ts`, `hover/blob.ts` and `components/annotate/*.svelte`.

- [x] The ShapeLayer pointer state machine moves to `shapeInteraction.ts` as pure functions, with
  unit tests.
- [x] AnnotateTab is split into one component per section.
- [x] ViewerApp shares the hover and search helpers through `hover/blob.ts`, and uses the shared
  `hexToRgb`.
- [x] help.ts becomes one module per tab, re-exported from `help.ts`. `help.test.ts` stays green.
- [x] The harness scenarios for shapes, annotations, export-html and the cheat sheet still pass.

### W2-D `polish/tests`: M12

**Owns:** new test files only.

- [x] Unit tests for `undo.ts`, `selection.ts`, `exportHtml.ts` (escaping and validation) and
  `atlas/api.ts`, plus `images.ts` if W1-B did not cover it.
- [x] Show that each new test fails against a deliberately broken copy. Do not commit the broken
  copy.

### W2-F `polish/kernel-layout`: split the Python kernel

**Owns:** `python/**` and the build/packaging scripts for the kernel file.

- [x] Move the source into `python/positron_atlas/` modules: `frames`, `jobs`, `prepare`,
  `place`, `columns`, `search`, `labels`, `overlays`, `export`, `api`, `native`.
- [x] Build step: concatenate the modules into the single shipped `positron_atlas_kernel.py`, with a
  header that says "generated, do not edit" and a test that the committed file is up to date.
  Alternatively, the bootstrap zip-imports the package. Pick one and justify the choice.
- [x] The bootstrap and the kernel namespace isolation stay the same.
- [x] pytest, `test:contract`, `packaging.test.ts` and the harness all pass.

### R2 `polish/r-helper`: the R kernel helper

**Owns:** the new `r/**` (`r/positron_atlas_kernel.R`, `r/tests/`), the R driver in
`test/contract/`, an R job in `.github/workflows/ci.yml` (append-only), and
`scripts/check_versions` (R version line only).

Built to the design in `docs/r-support.md`.

- [x] All **core** contract functions:
  - `ping`, `capabilities`, `describe`, `create_job`, `status`, `cancel`, `cleanup`,
    `cleanup_all`;
  - `prepare` (standardization, randomized PCA, anchor sampling, NaN policy), `project`
    (neighbors → placement), `estimate_projection`;
  - `colors`, `sizes`, `hist_values`, `histogram`;
  - `row`, `rows`, `texts`, `search`, `time_values`;
  - `selection_frame`, `compare_selection`, `describe_groups`, `add_coordinates`, `list_frames`.
- [x] `exact_umap` and `anchor_umap` through `uwot` when it is installed, with a clear
  "unsupported" message when it is not.
- [x] `capabilities()` lists what is supported. Everything else returns the standard
  `{ok:false, error, unsupported:true}`.
- [x] Support data.frame, tibble and data.table, with every column kind from R0 §6.
- [x] Binary files are written little-endian through `writeBin(..., endian = "little")`, with the
  same names, dtypes and shapes as Python.
- [x] Background work follows R0. A blocking fallback, with a progress status, keeps the contract
  working when `mirai` is missing.
- [x] Performance:
  - Vectorized matrix ops (`tcrossprod` in blocks for neighbors).
  - Measure 100k and 1M rows and record the times in `docs/benchmarks.md` next to Python.
- [x] `npm run test:r` passes every core contract case. Add `testthat` tests (or plain `stopifnot`
  scripts, if testthat is not wanted) for the R-only edge cases: factors, POSIXct time zones,
  list-columns, rownames.
- [x] A CI job installs R with `r-lib/actions/setup-r` (SHA-pinned), adds jsonlite, uwot, mirai,
  data.table and tibble, and runs `npm run test:r`.
- [x] The version is set to the same value as package.json; the version check includes it.

**Wave 2 exit:**
- The gates pass on main, along with `test:harness`, `test:contract` and `test:r`.
- The e2e agent runs `test:e2e`.

---

## Wave 3: two streams in parallel

### R3 `polish/r-host`: R in the extension, harness, examples and docs

**Owns:**
- `src/extension/**` and the language parts of `src/webview/atlas/actions.svelte.ts`;
- capability gating in the webview components (hiding controls only);
- `test/harness/{host.js,server.py}` (the R backend) and `test/e2e/**` (R scenarios);
- the new `examples/r/**`;
- the R sections of `README.md`, the `#### R` part of `CHANGELOG.md`, the R parts of
  `docs/architecture.html`, and the `.vscodeignore` line for `r/positron_atlas_kernel.R`.

- [x] Add the R `KernelLanguage` implementation from W2-A:
  - the bootstrap from R0 §2;
  - call formatting: arguments as one JSON string, decoded with `jsonlite::fromJSON` inside the
    helper;
  - `View()` instead of `%view`.
- [x] The session pickers, the "Open DataFrame…" command and the Data Explorer "Open in Atlas"
  button work for R sessions (`extension.ts:126,140,204-319`).
  - When both languages are running, the foreground session wins.
- [x] "Open example…" works in R: the same example set where feasible, built in R or loaded from
  the shared example data.
- [x] **S1 for R:** the host allow-list accepts `df$col`, `x[["name"]]` and `pkg::obj`, and rejects
  everything else. Add vitest cases.
- [x] **Capabilities:** the webview receives `capabilities` once the helper has loaded, and hides
  or disables unsupported controls with a short tooltip ("Not available for R sessions yet").
  - Covered: DataMapPlot export, the Python API, overlays (if not ported).
  - No dead buttons.
- [x] **Harness R backend:**
  - `server.py --lang r` drives the R helper through the R contract driver.
  - Add the R scenarios `scenario-r-small.json`, `scenario-r-tibble.json`,
    `scenario-r-datatable.json` and `scenario-r-factors-dates.json`.
  - They assert on drawn pixels, the legend categories and the hover text.
- [x] **Positron e2e:** add R scenarios: open from the Variables pane and from the Data Explorer,
  the selection frame through `View()`, and the no-session message.
- [x] **Packaging:** ship `r/positron_atlas_kernel.R`. `packaging.test.ts` covers it.
- [x] **Docs:**
  - A README section on R: the requirements (R ≥ 4.1?, the packages), what works, what doesn't
    yet.
  - The CHANGELOG R entry.
  - `docs/architecture.html`: the R lane and the language abstraction.
  - `docs/kernel-contract.md` gets a "Python / R" support column.

### W3-E `polish/images`: README screenshots and GIF

**Owns:** `docs/images/**`, `test/harness/scenario-readme-*.json`, and a `just readme-images`
recipe (`justfile`). It does **not** edit the README; the image paths are fixed by W1-D.

- [x] Harness scenarios for each image path that W1-D fixed: the hero (MNIST with labels and
  legend), labels around the map, 3D, grid, and annotations with shapes. Dark theme, with light
  variants where they help.
- [x] `hero.gif`, or a WebM with a GIF fallback: open → color → labels → lasso.
  - Use playwright frames → `ffmpeg` if it is installed; otherwise report that it isn't.
  - Keep it under 4 MB; keep each PNG under 300 KB.
- [x] `data-explorer.png` comes from the e2e agent (it needs Positron's own UI).
- [x] After the merge, the main agent uncomments the image tags in the README (a one-line change).

**Wave 3 exit:**
- The gates pass, along with `test:harness`, `test:contract`, `test:r`, `test:e2e` and the R e2e.

---

## Wave 4: one stream, then finishing

### W4-A `polish/lint`: M3 + M10 + M13 (runs alone, touches every file)

- [x] Biome lint and format, configured to match the current style (2 spaces, single quotes).
  - The format change goes in **one commit of its own**, listed in `.git-blame-ignore-revs`.
- [x] Fix the lint findings. Each `any` that stays gets a `// biome-ignore` with a reason.
  — **Partial**: 6 `biome-ignore` reasons added; 139 `as any` remain (`noExplicitAny` is "warn" in
  `biome.json:50`, not "error"). Stream F2 covers the rest.
- [x] Python: `ruff format` and `ruff check` over `python/` (through `uv`). R: `air` or
  `styler`, only if Jeroen wants it; otherwise leave R as is.
- [x] tsconfig gets `noUnusedLocals`, `noUnusedParameters` and `noImplicitReturns`.
- [x] Phase and item tags in comments (`// C2:`, `// A12:`, `// item 13:`) become comments about
  intent.
  — **Partial**: one `// A2:` tag remains at `src/webview/components/ExploreTab.svelte:95`.
  Stream F1 removes it.
- [x] `npm run lint` and a lint step in CI.

### W4-B finishing (one agent; the main agent reviews)

- [x] `docs/architecture.html`:
  - the code map (panel/, render/layers/, annotate/, python/positron_atlas/, r/);
  - the language abstraction;
  - section 5, with P1–P4 marked as done;
  - "Checked against commit";
  - light and dark screenshots.
- [x] A final consistency pass of the README, CHANGELOG, CONTRIBUTING and kernel-contract
  against main.
- [x] The full matrix: `check`, `test`, `test:py`, `test:rust`, `test:contract`, `test:r`,
  `test:harness`, `test:harness:mnist`, `test:e2e` (Python and R), `test:e2e:examples`, and
  `npm run package` (universal plus darwin-arm64).
  - Smoke test in a clean profile (`just examples-isolated`) with both a Python and an R session.
- [x] No version bump, tag or push unless Jeroen asks.

---

## Parallelism at a glance

```
Wave 1  ┌ W1-A kernel fixes ─┐
        ├ W1-B host ─────────┤
        ├ W1-C perf ─────────┤
        ├ W1-D docs + icon ──┼─ merge · gates · e2e · read r-support.md (go/no-go)
        ├ W1-E ci/release ───┤
        ├ R0  R spike ───────┤
        └ R1  kernel contract┘
Wave 2  ┌ W2-A panel refactor + KernelLanguage ┐
        ├ W2-B renderer refactor ──────────────┤
        ├ W2-C component splits ───────────────┼─ merge · gates · e2e
        ├ W2-D unit tests ─────────────────────┤
        ├ W2-F Python kernel split ────────────┤
        └ R2  R helper (contract-driven) ──────┘
Wave 3  ┌ R3  R host + harness + e2e + docs ───┐
        └ W3-E README images ──────────────────┴─ merge · gates · e2e (Py + R)
Wave 4    W4-A lint/format ── W4-B architecture + full matrix + package
```

Why the work is ordered like this:
- The refactors come after the fixes, because both touch `atlasPanel.ts`, `renderer.ts` and the
  components.
- The R spike and the contract go first, because they decide the R design.
- The R helper is built against the contract, in parallel with the refactors, because it only
  touches the new `r/`.
- The R host work waits for the `KernelLanguage` seam from W2-A.
- The images come after the UI has settled.
- Formatting comes last, so it conflicts with nothing.

**Agent runs:**
- Wave 1: 7 workers, 7 reviewers and 1 e2e agent.
- Wave 2: 6 workers, 6 reviewers and 1 e2e agent.
- Wave 3: 2 workers, 2 reviewers and 1 e2e agent.
- Wave 4: 2 workers and 1 reviewer.
- That's **about 36 agent runs** in total, plus fix-up rounds.

**Main agent duties, kept small:**
- Spawn each wave.
- Wait for the notifications.
- Spawn the reviewers.
- Do the merge protocol checks.
- Run the gates on main.
- Relay a short status to Jeroen per wave.
- Stop and ask at the R go/no-go after wave 1, and on any FAIL that needs a design decision.
