# Open items

As of 2026-12-12, main `08560bc`. Two open-items passes (2026-12-11 and 2026-12-12) closed
everything that was open after the UI plan and the Stream R review. Section 2 records the decisions not to do
something, with the reason, so they aren't re-proposed without a new reason. Section 3 lists what
was closed.

## 1. Open

Nothing.

## 2. Decided: not doing, or later (with the reason)

- **Bundle code-splitting** (`main.js` is 3.6 MB, 986 KB gzipped). 1.6 MB of it is inline worker
  strings (UMAP+WASM ~1.32 MB, clustering ~275 KB), and deck.gl is needed for first paint anyway.
  The viewer bundle is already separate (`vite.viewer.config.mts`). A loader or CSP mistake would
  break the webview in Positron without the harness noticing. Revisit only if memory per retained
  tab becomes a complaint.
- **O5: copying `atlas.anchors` before the UMAP worker transfer** (14 MB at 70k × 50, 200 MB at
  1M). It only matters at 1M+ anchors, and `anchorBudget` caps it. Re-fetching from the anchor
  file needs an async `startUmap`, which the GPU fallback relies on being synchronous.
- **Inline pixel checks in 27 scenarios** (81 `getImageData` calls). They sum brightness, diff
  RGBA or use per-panel grid thresholds that the shared pixel helpers don't cover (R2 #8); moving
  them would add helper surface for no gain.
- **Interop with the colleague's multi-dimensional image viewer.** An "Open in viewer" action on
  the pinned card and on a lasso selection, possibly the reverse. Later: it needs the viewer's API
  and an agreed hand-off format from the colleague. Atlas stays on rows and similarity
  (`docs/archive/roadmap-plan.md` section 15).
- **Open VSX publishing.** Later, per the polish plan; releases attach the VSIXes to a GitHub
  Release.
- **Left out of the product:** edge bundling, topic tree (needs a label hierarchy), hex density
  overview, custom HTML/CSS/JS injection, a hover-text template à la DataMapPlot, image bytes in a
  column, and dimming hidden points instead of removing them (`docs/archive/roadmap-plan.md`
  sections 1 and 12).
- **`docs/archive/**` is exempt from `noExplicitAny`:** those are unmaintained spike scripts.

## 3. Closed

### 2026-12-12

- **Key presses in Positron:**
  - With several Atlas panels, a late blur from one panel cleared `positronAtlas.webviewFocused`
    while another panel had focus, so its shortcuts stopped working. Only the focused panel's blur
    clears the key now; a unit test covers it.
  - The e2e runner waits, before each key press, until the host has set the context keys the
    keybinding needs. A timeout reports whether the webview saw the key, which frame had focus,
    and the host's `[keys]` debug log.
  - The intermittent failure didn't recur in 40 hidden runs with these diagnostics.
  - All six key scenarios pass in the foreground with real focus.
- **Positron e2e on `08560bc`:**
  - The Python suite (all five key scenarios and both restore checks) passes in one chain, and the
    R suite passes.
  - `scenario-session-restart.json` shows "The Python session restarted".
- **Kernel UMAP is the default when there is no WebGPU** (`positronAtlas.cpuEngine` default
  `kernel`). `auto` asks first; `browser` keeps the in-panel CPU UMAP. A browser engine picked in
  the Compute menu is saved with the panel and wins over the setting.
- **A kernel restart says so.** The panel watches its session's runtime state, and the bridge
  notes when the helper vanished from a session it was loaded in. A job lost to a restart is
  reported as a restart, not as released data. The dead `/Unknown job/` message branch is gone.
- **Number fields show "0.1" on every system.** Chromium formats `<input type="number">` with the
  macOS region when the page language matches the system's, so no flag could fix it. The fields
  are now text fields with `inputmode="decimal"` and en-US formatting; the arrow keys still step.
  The docs images were regenerated.
- **Brush:**
  - A slow drag left several undo entries for one stroke; each drag is now one undo step.
  - A drag interrupted by `pointercancel` is kept as one undo step; before, it had none.
- **Flaky scenarios:**
  - `ui-overlays-progress` can no longer finish its run before the Pause step.
  - `3d-camera-animation` uses a 16 ms test frame clock, so it doesn't depend on wall time.
  - Every step that waits on histogram data (a kernel round trip) gets 60 s.
- **Scenarios use public renderer API only:** `getViewState()`, `getGridCanvas()`,
  `depthFadeStrength`, `neighborIndexList`. No `renderer._…` or `renderer['…']` access is left.
- **No explicit `any` in tests or scripts.** `noExplicitAny` is an error everywhere except
  `docs/archive/**`. The 31 left in `src/` each have a `biome-ignore` reason (deck.gl internals).
- **Harness:** `h.sessionRestarted` simulates a restart. The `ui-states-kinds` scenarios use it.
- **R environment:** Homebrew R 4.6.2 replaced CRAN R 4.5.1 as the R that Positron starts. Its
  packages were installed: jsonlite, data.table, tibble, mirai, uwot, palmerpenguins, bit64,
  ggplot2, dplyr, and ggumap from the local checkout. The R e2e suite, the R neighbors scenario,
  the R unit and contract tests and the ggumap vitest integration all pass on it.
- **Last full check:**
  - default harness suite: 153 scenarios, one passed on retry, and that cause is fixed above;
  - MNIST suite: 6 of 6;
  - vitest: 1,473;
  - `npm run check` and `npm run lint` pass.

### 2026-12-11

- **Kernel UMAP for CPU-only machines (A3):**
  - `anchor_umap` runs as a background job with progress and Cancel.
  - Kernel mode skips the browser UMAP and uses `maxAnchors`.
  - R users see the uwot options.
- **The kernel suggestion depends on whether UMAP runs on the CPU,** not on the WebGPU probe.
- **Harness speed:**
  - `scenario-selection.json` went from 5–8 min to ~90 s.
  - `scenario-ui-colors-settle.json` went from ~110 s to ~31 s, with no race.
  - Retry logs are kept.
- **Product fixes:**
  - Pause and Stop work while the neighbor graph is built.
  - `neighborState = null` clears the rings.
  - The lasso uses the right stride on 3D overlays.
  - R compare handles NaN only in the selection, and it is 1.2–1.4× faster.
  - Kernel errors show their message, not "[object Object]".
- **Tests that tested nothing now do:**
  - the annotations pan and zoom checks;
  - the NaN compare golden tests, in both languages;
  - the batch-write kernel read-back in Positron.
- **The datamapplot error path always runs.** The happy path has its own CI job and uv group, and
  dev keeps pandas 3.
- **The polish plan is archived** (`docs/archive/polish-plan.md`). P10 (`onStartupFinished`)
  stays.
- **Positron e2e:** the Python and R suites, the batch scenarios, session restart, and the
  kernel-engine scenarios pass.
